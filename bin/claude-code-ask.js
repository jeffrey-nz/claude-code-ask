#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = `claude-code-ask: ask Claude one question through the Claude Code CLI you are signed in to.

  claude-code-ask [file] [options]      the prompt is the file, or stdin when there is no file (or it is "-")

  echo "Name three prime numbers" | claude-code-ask
  claude-code-ask prompt.txt --model sonnet --timeout 120
  claude-code-ask prompt.txt --json > answer.json

Options:
  --json               read the answer as JSON and print it indented; an answer that is not
                       JSON is sent back once, and a second failure exits 2
  --model <name>       a model alias or full name (CLAUDE_CODE_ASK_MODEL; default: the CLI's own)
  --system <text>      a system prompt
  --timeout <seconds>  stop waiting, and stop the CLI, after this long (default 1800)
  --keep-api-key       leave ANTHROPIC_API_KEY in the CLI's environment (it is removed by default)
  --no-private         load your own CLAUDE.md, hooks and other customisations into the request
  -h, --help           this text, and nothing else
  --version

The CLI is found from CLAUDE_BIN, then PATH, then the Claude Code extension for VS Code.
Exit codes: 0 answered, 1 usage error, 2 the CLI failed, timed out or gave an unusable answer.`;

const argv = process.argv.slice(2);

// Asking what a command does must never run it: help is answered before anything is read or imported.
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(USAGE);
  process.exit(0);
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
if (argv.includes('--version')) {
  console.log(JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8')).version);
  process.exit(0);
}

function usage(why) {
  console.error(`FAILED: ${why}\nRun claude-code-ask --help for the usage.`);
  process.exit(1);
}

const opts = {};
let json = false;
let file = null;
const VALUE = { '--model': 'model', '--system': 'system', '--timeout': 'timeout' };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--json') json = true;
  else if (a === '--keep-api-key') opts.keepApiKey = true;
  else if (a === '--no-private') opts.private = false;
  else if (VALUE[a]) {
    if (i + 1 >= argv.length) usage(`${a} needs a value`);
    opts[VALUE[a]] = argv[++i];
  } else if (a !== '-' && a.startsWith('-')) usage(`unknown option ${a}`);
  else if (file !== null) usage('one prompt file at most');
  else file = a;
}
if (opts.timeout !== undefined) {
  const seconds = Number(opts.timeout);
  if (!Number.isFinite(seconds) || seconds <= 0) usage('--timeout takes a number of seconds above 0');
  opts.timeout = seconds * 1000;
}

let prompt;
if (file === null || file === '-') {
  if (process.stdin.isTTY) usage('no prompt: name a file, or pipe the prompt in');
  prompt = fs.readFileSync(0, 'utf8');
} else {
  try { prompt = fs.readFileSync(file, 'utf8'); } catch (e) { usage(`cannot read ${file}: ${e.message}`); }
}
if (!prompt.trim()) usage('the prompt is empty');

const { ask, askJson } = await import('../index.js');
try {
  if (json) console.log(JSON.stringify((await askJson(prompt, opts)).data, null, 2));
  else console.log((await ask(prompt, opts)).text);
} catch (e) {
  console.error(`FAILED: ${e.message}`);
  process.exit(2);
}
