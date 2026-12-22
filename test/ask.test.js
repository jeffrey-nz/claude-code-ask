// What ask() hands to the CLI, and what it makes of what comes back. The CLI here is the fake in support/.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ask, askClaudeCode, privateArgs, ClaudeCodeError } from '../index.js';
import { setup, installFake, alive, waitUntil, SAFE_HELP, WIN } from '../support/helpers.js';

test('the prompt arrives on stdin and is nowhere in the arguments', async (t) => {
  const f = setup(t);
  const prompt = 'What is the capital of nowhere-in-particular?';
  const r = await ask(prompt, { bin: f.bin, env: f.env });
  assert.equal(r.text, 'canned answer');
  assert.equal(r.stop, 'success');
  assert.deepEqual(r.usage, { input_tokens: 3, output_tokens: 2 });
  assert.equal(r.raw.type, 'result');
  const [run] = f.runs();
  assert.equal(run.stdin, prompt);
  assert.ok(!run.argv.join(' ').includes('nowhere-in-particular'));
});

test('print mode, JSON output, no tools and no saved session are always asked for', async (t) => {
  const f = setup(t);
  await ask('hello', { bin: f.bin, env: f.env });
  const { argv } = f.runs()[0];
  assert.deepEqual(argv, ['-p', '--output-format', 'json', '--tools', '', '--no-session-persistence']);
  assert.equal(argv[argv.indexOf('--tools') + 1], '', 'the empty tool list survives as an argument of its own');
});

test('ANTHROPIC_API_KEY is removed from the CLI environment, and the rest passes through', async (t) => {
  const f = setup(t, { ANTHROPIC_API_KEY: 'not-a-real-key', SOME_OTHER_SETTING: 'kept' });
  await ask('hello', { bin: f.bin, env: f.env });
  const { env } = f.runs()[0];
  assert.equal(Object.keys(env).some((k) => k.toUpperCase() === 'ANTHROPIC_API_KEY'), false);
  assert.equal(env.SOME_OTHER_SETTING, 'kept');
  assert.equal(f.env.ANTHROPIC_API_KEY, 'not-a-real-key', 'the caller\'s own object is not changed');
  for (const h of f.helps()) assert.ok(!JSON.stringify(h).includes('not-a-real-key'));
});

test('keepApiKey leaves the key in place', async (t) => {
  const f = setup(t, { ANTHROPIC_API_KEY: 'not-a-real-key' });
  await ask('hello', { bin: f.bin, env: f.env, keepApiKey: true });
  assert.equal(f.runs()[0].env.ANTHROPIC_API_KEY, 'not-a-real-key');
});

test('process.env is the default environment, and the key is removed from it too', async (t) => {
  const f = setup(t);
  const before = { ...process.env };
  t.after(() => {
    for (const k of ['ANTHROPIC_API_KEY', 'FAKE_CLAUDE_RECORD', 'CLAUDE_BIN']) {
      if (k in before) process.env[k] = before[k]; else delete process.env[k];
    }
  });
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'not-a-real-key', FAKE_CLAUDE_RECORD: f.recordFile, CLAUDE_BIN: f.bin });
  await ask('hello');
  const { env } = f.runs()[0];
  assert.equal(Object.keys(env).some((k) => k.toUpperCase() === 'ANTHROPIC_API_KEY'), false);
  assert.equal(process.env.ANTHROPIC_API_KEY, 'not-a-real-key');
});

test('the private flag is passed when --help lists it', async (t) => {
  const f = setup(t, { FAKE_CLAUDE_HELP: SAFE_HELP });
  await ask('hello', { bin: f.bin, env: f.env });
  assert.ok(f.runs()[0].argv.includes('--safe-mode'));
  assert.deepEqual(privateArgs(f.bin, { env: f.env }), ['--safe-mode']);
});

test('the private flag is left out when --help does not list it', async (t) => {
  const f = setup(t, { FAKE_CLAUDE_HELP: '  --safe-mode-extras    a different flag\n  --unsafe-mode' });
  await ask('hello', { bin: f.bin, env: f.env });
  assert.ok(!f.runs()[0].argv.includes('--safe-mode'));
  assert.deepEqual(privateArgs(f.bin, { env: f.env }), []);
});

test('--help is read once per binary, and private: false neither reads it nor passes the flag', async (t) => {
  const f = setup(t, { FAKE_CLAUDE_HELP: SAFE_HELP });
  await ask('one', { bin: f.bin, env: f.env, private: false });
  assert.equal(f.helps().length, 0);
  assert.ok(!f.runs()[0].argv.includes('--safe-mode'));
  await ask('two', { bin: f.bin, env: f.env });
  await ask('three', { bin: f.bin, env: f.env });
  assert.equal(f.helps().length, 1);
  assert.deepEqual(f.helps()[0].argv, ['--help']);
  assert.equal(f.runs().length, 3);
});

test('model and system become arguments; CLAUDE_CODE_ASK_MODEL is the fallback model', async (t) => {
  const f = setup(t, { CLAUDE_CODE_ASK_MODEL: 'from-env' });
  const a = await ask('hello', { bin: f.bin, env: f.env, model: 'sonnet', system: 'Answer in one word.' });
  assert.equal(a.model, 'sonnet');
  const b = await ask('hello', { bin: f.bin, env: f.env });
  assert.equal(b.model, 'from-env');
  const [first, second] = f.runs();
  assert.deepEqual(first.argv, ['-p', '--model', 'sonnet', '--output-format', 'json', '--tools', '', '--no-session-persistence', '--system-prompt', 'Answer in one word.']);
  assert.deepEqual(second.argv.slice(0, 3), ['-p', '--model', 'from-env']);
});

test('a system prompt full of shell characters arrives unchanged', async (t) => {
  const f = setup(t);
  const system = 'Say "hi" & <bye> | 100% ^caret^ %PATH% !bang! (paren) `tick` \\"slash\\" $HOME; a,b *?';
  await ask('hello', { bin: f.bin, env: f.env, system });
  const { argv } = f.runs()[0];
  assert.equal(argv[argv.indexOf('--system-prompt') + 1], system);
});

test('a system prompt with line breaks: passed whole, or refused for a batch file on Windows', async (t) => {
  const f = setup(t);
  const system = 'Line one.\nLine two.';
  if (WIN) {
    await assert.rejects(ask('hello', { bin: f.bin, env: f.env, system }), (e) => e instanceof ClaudeCodeError && e.kind === 'Unsupported' && /line break/.test(e.message));
    assert.equal(f.runs().length, 0);
  } else {
    await ask('hello', { bin: f.bin, env: f.env, system });
    const { argv } = f.runs()[0];
    assert.equal(argv[argv.indexOf('--system-prompt') + 1], system);
  }
});

test('the CLI runs in the temp folder unless cwd says otherwise', async (t) => {
  const f = setup(t);
  await ask('hello', { bin: f.bin, env: f.env });
  await ask('hello', { bin: f.bin, env: f.env, cwd: f.dir });
  const [a, b] = f.runs();
  assert.equal(fs.realpathSync(a.cwd), fs.realpathSync(os.tmpdir()));
  assert.equal(fs.realpathSync(b.cwd), fs.realpathSync(f.dir));
});

test('a 100 KB prompt goes through whole', async (t) => {
  const f = setup(t);
  const prompt = `${'The quick brown fox jumps over the lazy dog. '.repeat(2300)}\nLast line: "quotes", %percent%, ünïcödé.`;
  assert.ok(Buffer.byteLength(prompt) > 100 * 1024);
  const r = await ask(prompt, { bin: f.bin, env: f.env });
  assert.equal(r.text, 'canned answer');
  const run = f.runs()[0];
  assert.equal(run.stdin, prompt);
  assert.ok(run.argv.join(' ').length < 200);
});

test('a timeout stops the CLI and rejects', async (t) => {
  const f = setup(t, { FAKE_CLAUDE_MODE: 'hang' });
  const started = Date.now();
  await assert.rejects(ask('hello', { bin: f.bin, env: f.env, private: false, timeout: 4000 }), (e) => {
    assert.ok(e instanceof ClaudeCodeError);
    assert.equal(e.kind, 'Timeout');
    assert.match(e.message, /no answer after 4 s/);
    return true;
  });
  assert.ok(Date.now() - started < 30000);
  const [run] = f.runs();
  assert.ok(run && run.pid, 'the fake started');
  assert.ok(await waitUntil(() => !alive(run.pid)), 'the CLI process is gone');
});

test('a non-zero exit rejects with stderr in the message', async (t) => {
  const f = setup(t, { FAKE_CLAUDE_MODE: 'exit' });
  await assert.rejects(ask('hello', { bin: f.bin, env: f.env }), (e) => {
    assert.ok(e instanceof ClaudeCodeError);
    assert.equal(e.kind, 'Failed');
    assert.equal(e.exitCode, 3);
    assert.match(e.message, /exit 3: fake claude: something went wrong on the way/);
    assert.match(e.stderr, /something went wrong/);
    return true;
  });
});

test('an error the CLI reports as JSON rejects with its words', async (t) => {
  const f = setup(t, { FAKE_CLAUDE_MODE: 'error-json' });
  await assert.rejects(ask('hello', { bin: f.bin, env: f.env }), (e) => e.kind === 'Failed' && /exit 1: Not logged in/.test(e.message) && e.raw.is_error === true);
});

test('output that is not JSON rejects, even with exit 0', async (t) => {
  const f = setup(t, { FAKE_CLAUDE_MODE: 'garbage' });
  await assert.rejects(ask('hello', { bin: f.bin, env: f.env }), (e) => e.kind === 'Failed' && /exit 0: this is not the JSON/.test(e.message));
});

test('a CLI that is not there rejects as NotFound and says what to do', async (t) => {
  const f = setup(t);
  const missing = path.join(f.dir, 'nowhere', WIN ? 'claude.exe' : 'claude');
  await assert.rejects(ask('hello', { bin: missing, env: f.env, private: false }), (e) => e.kind === 'NotFound' && /CLAUDE_BIN/.test(e.message));
});

test('an empty prompt is refused before anything runs', async (t) => {
  const f = setup(t);
  await assert.rejects(ask('  \n', { bin: f.bin, env: f.env }), TypeError);
  await assert.rejects(ask(undefined, { bin: f.bin, env: f.env }), TypeError);
  assert.equal(f.records().length, 0);
});

test('askClaudeCode is ask', () => {
  assert.equal(askClaudeCode, ask);
});

test('a binary whose folder has a space in its name runs', async (t) => {
  const f = setup(t);
  const bin = installFake(path.join(f.dir, 'my programs (x86)'));
  const r = await ask('hello', { bin, env: f.env });
  assert.equal(r.text, 'canned answer');
});
