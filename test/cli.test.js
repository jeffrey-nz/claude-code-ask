// The command line: prompt from stdin or a file, the answer on stdout, and --help that runs nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setup, ROOT, SAFE_HELP } from '../support/helpers.js';

const CLI = path.join(ROOT, 'bin', 'claude-code-ask.js');
function run(f, args, { input = '', env = {} } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { input, encoding: 'utf8', env: { ...f.env, CLAUDE_BIN: f.bin, ...env }, timeout: 60000 });
}
function answers(f, list) {
  const file = path.join(f.dir, 'answers.json');
  fs.writeFileSync(file, JSON.stringify(list));
  return { FAKE_CLAUDE_ANSWERS: file };
}

test('--help prints the usage and runs nothing, wherever it is on the line', (t) => {
  const f = setup(t);
  for (const args of [['--help'], ['-h'], ['prompt.txt', '--json', '--help'], ['--model', '--help']]) {
    const r = run(f, args, { input: 'would be a prompt' });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^claude-code-ask: /);
    assert.match(r.stdout, /--timeout <seconds>/);
    assert.equal(r.stderr, '');
  }
  assert.equal(f.records().length, 0, 'the CLI was never started, not even for its help');
});

test('--version prints the package version and runs nothing', (t) => {
  const f = setup(t);
  const r = run(f, ['--version']);
  assert.equal(r.stdout.trim(), JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
  assert.equal(f.records().length, 0);
});

test('a prompt on stdin is answered on stdout', (t) => {
  const f = setup(t, { ANTHROPIC_API_KEY: 'not-a-real-key', FAKE_CLAUDE_HELP: SAFE_HELP });
  const r = run(f, [], { input: 'What is two plus two?\n' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'canned answer\n');
  const [call] = f.runs();
  assert.equal(call.stdin, 'What is two plus two?\n');
  assert.ok(call.argv.includes('--safe-mode'));
  assert.equal(Object.keys(call.env).some((k) => k.toUpperCase() === 'ANTHROPIC_API_KEY'), false);
});

test('a prompt file, with --model and --system', (t) => {
  const f = setup(t);
  const file = path.join(f.dir, 'prompt.txt');
  fs.writeFileSync(file, 'From a file.');
  const r = run(f, [file, '--model', 'sonnet', '--system', 'Be brief.']);
  assert.equal(r.status, 0, r.stderr);
  const [call] = f.runs();
  assert.equal(call.stdin, 'From a file.');
  assert.deepEqual(call.argv.slice(0, 3), ['-p', '--model', 'sonnet']);
  assert.deepEqual(call.argv.slice(-2), ['--system-prompt', 'Be brief.']);
});

test('"-" reads stdin; --keep-api-key and --no-private do what they say', (t) => {
  const f = setup(t, { ANTHROPIC_API_KEY: 'not-a-real-key', FAKE_CLAUDE_HELP: SAFE_HELP });
  const r = run(f, ['-', '--keep-api-key', '--no-private'], { input: 'hello' });
  assert.equal(r.status, 0, r.stderr);
  const [call] = f.runs();
  assert.equal(call.env.ANTHROPIC_API_KEY, 'not-a-real-key');
  assert.ok(!call.argv.includes('--safe-mode'));
  assert.equal(f.helps().length, 0);
});

test('--json prints the parsed answer, re-asking once', (t) => {
  const f = setup(t);
  const r = run(f, ['--json'], { input: 'JSON please.', env: answers(f, ['Not yet.', 'Here: {"ok": true, "n": [1, 2]}']) });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { ok: true, n: [1, 2] });
  assert.equal(r.stdout, `${JSON.stringify({ ok: true, n: [1, 2] }, null, 2)}\n`);
  assert.equal(f.runs().length, 2);
});

test('--json exits 2 when both answers are not JSON', (t) => {
  const f = setup(t);
  const r = run(f, ['--json'], { input: 'JSON please.', env: answers(f, ['No.', 'Still no.']) });
  assert.equal(r.status, 2);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /^FAILED: BadAnswer: /);
});

test('--timeout is in seconds and exits 2 when it passes', (t) => {
  const f = setup(t, { FAKE_CLAUDE_MODE: 'hang' });
  const r = run(f, ['--timeout', '3', '--no-private'], { input: 'hello' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /^FAILED: Timeout: no answer after 3 s/);
});

test('a failing CLI exits 2 with its stderr', (t) => {
  const f = setup(t, { FAKE_CLAUDE_MODE: 'exit' });
  const r = run(f, [], { input: 'hello' });
  assert.equal(r.status, 2);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /^FAILED: Failed: exit 3: fake claude: something went wrong/);
});

test('usage errors exit 1 and start nothing', (t) => {
  const f = setup(t);
  const cases = [
    [['--frobnicate'], /unknown option --frobnicate/],
    [['--model'], /--model needs a value/],
    [['--timeout', 'soon'], /--timeout takes a number of seconds/],
    [['--timeout', '0'], /--timeout takes a number of seconds/],
    [['a.txt', 'b.txt'], /one prompt file at most/],
    [[path.join(f.dir, 'missing.txt')], /cannot read /],
    [[], /the prompt is empty/],
  ];
  for (const [args, why] of cases) {
    const r = run(f, args, { input: '' });
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, why);
    assert.equal(r.stdout, '');
  }
  assert.equal(f.records().length, 0);
});
