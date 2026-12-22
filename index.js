// Ask Claude from a script, through the Claude Code CLI you are already signed in to.
// One headless `claude -p` per question: no tools, session not saved, the prompt on stdin.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const WIN = process.platform === 'win32';
const DEFAULT_TIMEOUT = 30 * 60 * 1000;
const MAX_TIMER = 2 ** 31 - 1;

/** Every failure of the CLI itself. `kind` says which: NotFound, Failed, Timeout, Unsupported, BadAnswer. */
export class ClaudeCodeError extends Error {
  constructor(kind, why, extra = {}) {
    super(`${kind}: ${why}`);
    this.name = 'ClaudeCodeError';
    this.kind = kind;
    Object.assign(this, extra);
  }
}

/** Environment names are case-insensitive on Windows, but a copied `{ ...process.env }` is a plain object. */
function envKeys(env, name) {
  if (!WIN) return name in env ? [name] : [];
  const lower = name.toLowerCase();
  return Object.keys(env).filter((k) => k.toLowerCase() === lower);
}
function envGet(env, name) {
  const k = envKeys(env, name)[0];
  return k === undefined ? undefined : env[k];
}

function isProgram(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (!WIN) fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch { return false; }
}

/**
 * Where the CLI is: `bin`, else CLAUDE_BIN, else the first `claude` on PATH, else the newest copy
 * bundled in the Claude Code extension for VS Code, else plain "claude" (which then fails as NotFound).
 */
export function claudeBin({ bin, env = process.env, home } = {}) {
  if (bin) return bin;
  const named = envGet(env, 'CLAUDE_BIN');
  if (named) return named;
  const names = WIN ? ['claude.exe', 'claude.cmd'] : ['claude'];
  for (const raw of String(envGet(env, 'PATH') || '').split(path.delimiter)) {
    const dir = raw.replace(/^"(.*)"$/, '$1');
    if (!dir) continue;
    for (const name of names) {
      const file = path.join(dir, name);
      if (isProgram(file)) return file;
    }
  }
  const root = path.join(home || os.homedir(), '.vscode', 'extensions');
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch { /* no VS Code here */ }
  const bundled = dirs.filter((d) => d.startsWith('anthropic.claude-code-'))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .map((d) => path.join(root, d, 'resources', 'native-binary', WIN ? 'claude.exe' : 'claude'))
    .find(isProgram);
  return bundled || 'claude';
}

// A .cmd or .bat file cannot be started without cmd.exe, and cmd.exe has its own quoting.
// The two-level escaping is the usual one for a batch file that forwards its arguments with %*.
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
function cmdArg(value) {
  let a = String(value);
  a = a.replace(/(?=(\\+?)?)\1"/g, '$1$1\\"').replace(/(?=(\\+?)?)\1$/, '$1$1');
  return `"${a}"`.replace(CMD_META, '^$1').replace(CMD_META, '^$1');
}
function plan(bin, args, env) {
  if (!WIN || !/\.(cmd|bat)$/i.test(bin)) return { file: bin, args, options: {} };
  if (args.some((a) => /[\r\n]/.test(a))) {
    throw new ClaudeCodeError('Unsupported', `${bin} is a batch file, and a batch file cannot be given an argument with a line break in it (the system prompt has one). Point CLAUDE_BIN at claude.exe, or put the text in the prompt.`);
  }
  const line = [bin.replace(CMD_META, '^$1'), ...args.map(cmdArg)].join(' ');
  return { file: envGet(env, 'ComSpec') || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], options: { windowsVerbatimArguments: true } };
}

function childEnv({ env = process.env, keepApiKey = false } = {}) {
  const out = { ...env };
  if (!keepApiKey) for (const k of envKeys(out, 'ANTHROPIC_API_KEY')) delete out[k];
  return out;
}

const PRIVATE = new Map();
/**
 * ["--safe-mode"] when this CLI's --help lists it, else []. With it, your own CLAUDE.md, hooks, skills,
 * plugins and MCP servers are not loaded into the request. A CLI that does not know the flag would
 * refuse to start, so the help text is read first; the answer is kept per binary.
 */
export function privateArgs(bin = claudeBin(), { env = process.env } = {}) {
  if (PRIVATE.has(bin)) return PRIVATE.get(bin);
  let help = '';
  try {
    const p = plan(bin, ['--help'], env);
    help = spawnSync(p.file, p.args, { ...p.options, env: childEnv({ env }), encoding: 'utf8', timeout: 30000, windowsHide: true }).stdout || '';
  } catch { /* no help, no flag */ }
  const flags = /(^|\s)--safe-mode(\s|$)/m.test(help) ? ['--safe-mode'] : [];
  PRIVATE.set(bin, flags);
  return flags;
}

function killTree(child) {
  if (WIN && child.pid) {
    // A batch file runs under cmd.exe, and ending cmd.exe alone leaves the CLI running.
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000, windowsHide: true }); } catch { /* fall through */ }
  }
  try { child.kill('SIGTERM'); } catch { /* already gone */ }
  if (!WIN) setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* already gone */ } }, 2000).unref();
}

const tail = (s, n = 300) => String(s || '').trim().slice(-n);

/**
 * One question, one answer. Resolves { text, model, usage, stop, raw }; rejects with ClaudeCodeError.
 * Options: model, system, timeout (ms), bin, cwd, env, keepApiKey, private, home.
 */
export function ask(prompt, opts = {}) {
  return new Promise((resolve, reject) => {
    if (typeof prompt !== 'string' || !prompt.trim()) throw new TypeError('ask(): the prompt must be a non-empty string');
    const env = childEnv(opts);
    const bin = claudeBin({ bin: opts.bin, env, home: opts.home });
    const model = opts.model || envGet(env, 'CLAUDE_CODE_ASK_MODEL') || null;
    const args = ['-p'];
    if (model) args.push('--model', model);
    args.push('--output-format', 'json', '--tools', '', '--no-session-persistence');
    if (opts.private !== false) args.push(...privateArgs(bin, { env }));
    if (opts.system) args.push('--system-prompt', String(opts.system));
    const p = plan(bin, args, env);
    const timeout = opts.timeout === undefined ? DEFAULT_TIMEOUT : Number(opts.timeout);

    const child = spawn(p.file, p.args, { ...p.options, env, cwd: opts.cwd || os.tmpdir(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    let done = false;
    let timer = null;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn(value);
    };
    if (timeout > 0 && Number.isFinite(timeout)) {
      timer = setTimeout(() => {
        killTree(child);
        for (const s of [child.stdin, child.stdout, child.stderr]) s.destroy();
        finish(reject, new ClaudeCodeError('Timeout', `no answer after ${Math.round(timeout / 1000)} s; the CLI was stopped`));
      }, Math.min(timeout, MAX_TIMER));
    }
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    child.stdin.on('error', () => { /* the CLI went away before reading; "close" reports why */ });
    child.on('error', (e) => {
      const missing = e.code === 'ENOENT';
      finish(reject, new ClaudeCodeError(missing ? 'NotFound' : 'Failed', missing
        ? `the Claude Code CLI was not found (tried "${bin}"). Install Claude Code, or set CLAUDE_BIN to the path of the claude program.`
        : `${bin}: ${e.message}`));
    });
    child.on('close', (code, signal) => {
      const how = code === null ? `signal ${signal}` : `exit ${code}`;
      let r = null;
      try { r = JSON.parse(out); } catch {
        try { r = JSON.parse(out.trim().split('\n').pop()); } catch { /* not JSON at all */ }
      }
      if (!r || typeof r !== 'object' || Array.isArray(r)) {
        return finish(reject, new ClaudeCodeError('Failed', `${how}: ${tail(err) || tail(out) || 'no output'}`, { exitCode: code, stderr: err }));
      }
      if (r.is_error || code !== 0) {
        const why = [tail(r.result || r.subtype || ''), tail(err)].filter(Boolean).join(' | ') || 'no reason given';
        return finish(reject, new ClaudeCodeError('Failed', `${how}: ${why}`, { exitCode: code, stderr: err, raw: r }));
      }
      return finish(resolve, { text: typeof r.result === 'string' ? r.result : '', model, usage: r.usage || null, stop: r.subtype || 'success', raw: r });
    });
    child.stdin.end(prompt);
  });
}

/** The same function under the name that says which route it is. */
export const askClaudeCode = ask;

/** The JSON value in an answer: code fences and any chat around it removed. Throws when there is none. */
export function parseJson(text) {
  const s = String(text || '').replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  try { return JSON.parse(s); } catch { /* fall through to the outermost brackets */ }
  const spans = [['{', '}'], ['[', ']']]
    .map(([open, close]) => [s.indexOf(open), s.lastIndexOf(close)])
    .filter(([a, b]) => a >= 0 && b > a)
    .sort((x, y) => x[0] - y[0]);
  for (const [a, b] of spans) {
    try { return JSON.parse(s.slice(a, b + 1)); } catch { /* try the other kind */ }
  }
  throw new Error('no JSON value in the answer');
}

/**
 * Ask for JSON and check it by program. `validate(data)` returns a list of problems (empty means
 * accepted). A refused answer is sent back ONCE with its problems listed; if the second answer
 * fails too this rejects (kind BadAnswer, with .problems, .calls and .text), so the caller can
 * stop instead of acting on a bad answer. Resolves { data, text, calls, model }.
 */
export async function askJson(prompt, { validate = () => [], ...opts } = {}) {
  let problems = [];
  let text = '';
  let calls = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const p = attempt === 0 ? prompt
      : `${prompt}\n\nYour previous answer was refused by the program that reads it:\n- ${problems.join('\n- ')}\n\nPrevious answer:\n${text.slice(0, 20000)}\n\nAnswer again with ONE corrected JSON value and nothing else.`;
    const r = await ask(p, opts);
    calls += 1;
    text = r.text;
    let data;
    try { data = parseJson(text); } catch (e) { problems = [`not parseable JSON (${e.message})`]; continue; }
    const found = await validate(data);
    problems = Array.isArray(found) ? found.map(String) : found ? [String(found)] : [];
    if (!problems.length) return { data, text, calls, model: r.model };
  }
  throw new ClaudeCodeError('BadAnswer', `the answer failed its checks twice: ${problems.join('; ')}`, { problems, calls, text });
}
