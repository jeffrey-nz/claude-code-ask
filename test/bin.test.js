// Where the CLI is looked for: an explicit path, CLAUDE_BIN, PATH, then the copy inside the VS Code extension.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ask, claudeBin } from '../index.js';
import { setup, installFake, WIN } from '../support/helpers.js';

const EXT_NAME = WIN ? 'claude.exe' : 'claude';

/** An environment with exactly this PATH (Windows keeps it under "Path", so every spelling is replaced). */
function withPath(env, ...dirs) {
  const out = { ...env };
  for (const k of Object.keys(out)) if (k.toUpperCase() === 'PATH') delete out[k];
  out.PATH = dirs.join(path.delimiter);
  return out;
}

/** A fake home with one extension folder per version, each holding a bundled binary. */
function fakeHome(dir, versions) {
  const home = path.join(dir, 'home');
  const files = {};
  for (const v of versions) {
    files[v] = installFake(path.join(home, '.vscode', 'extensions', `anthropic.claude-code-${v}`, 'resources', 'native-binary'), EXT_NAME);
  }
  fs.mkdirSync(path.join(home, '.vscode', 'extensions', 'someone.other-extension-9.9.9'), { recursive: true });
  return { home, files };
}

function world(t) {
  const f = setup(t);
  const onPath = installFake(path.join(f.dir, 'on-path'));
  const named = installFake(path.join(f.dir, 'named'));
  const empty = path.join(f.dir, 'empty');
  fs.mkdirSync(empty);
  const { home, files } = fakeHome(f.dir, ['2.1.9-linux-x64', '2.1.10-linux-x64', '2.0.99-linux-x64']);
  return { ...f, onPath, named, empty, home, files };
}

test('CLAUDE_BIN wins over PATH and the extension', (t) => {
  const w = world(t);
  const env = { ...withPath(w.env, w.empty, path.dirname(w.onPath)), CLAUDE_BIN: w.named };
  assert.equal(claudeBin({ env, home: w.home }), w.named);
});

test('an explicit bin wins over CLAUDE_BIN', (t) => {
  const w = world(t);
  assert.equal(claudeBin({ bin: w.onPath, env: { ...w.env, CLAUDE_BIN: w.named }, home: w.home }), w.onPath);
});

test('PATH comes next: the first folder that holds the program, before the extension', (t) => {
  const w = world(t);
  const second = installFake(path.join(w.dir, 'later-on-path'));
  const env = withPath(w.env, w.empty, path.join(w.dir, 'does-not-exist'), '', path.dirname(w.onPath), path.dirname(second));
  assert.equal(claudeBin({ env, home: w.home }), w.onPath);
});

test('a folder named claude on PATH is not the program', (t) => {
  const w = world(t);
  fs.mkdirSync(path.join(w.empty, WIN ? 'claude.exe' : 'claude'));
  assert.equal(claudeBin({ env: withPath(w.env, w.empty, path.dirname(w.onPath)), home: w.home }), w.onPath);
});

test('the extension is the last resort, and the newest version is taken (2.1.10 after 2.1.9)', (t) => {
  const w = world(t);
  assert.equal(claudeBin({ env: withPath(w.env, w.empty), home: w.home }), w.files['2.1.10-linux-x64']);
});

test('an extension folder without the binary is passed over', (t) => {
  const w = world(t);
  fs.rmSync(w.files['2.1.10-linux-x64']);
  assert.equal(claudeBin({ env: withPath(w.env, w.empty), home: w.home }), w.files['2.1.9-linux-x64']);
});

test('nothing anywhere: plain "claude", and ask() rejects as NotFound', async (t) => {
  const w = world(t);
  const env = withPath(w.env, w.empty);
  assert.equal(claudeBin({ env, home: w.empty }), 'claude');
  await assert.rejects(ask('hello', { env, home: w.empty, private: false }), (e) => e.kind === 'NotFound');
  assert.equal(w.records().length, 0);
});

test('ask() uses the same order: CLAUDE_BIN, then PATH', async (t) => {
  const w = world(t);
  const env = withPath(w.env, w.empty, path.dirname(w.onPath));
  const a = await ask('by path', { env, home: w.home });
  assert.equal(a.text, 'canned answer');
  const b = await ask('by name', { env: { ...env, CLAUDE_BIN: w.named }, home: w.home });
  assert.equal(b.text, 'canned answer');
  assert.deepEqual(w.runs().map((r) => r.stdin), ['by path', 'by name']);
});

test('ask() runs the extension copy when that is all there is', { skip: WIN && 'a script cannot stand in for claude.exe; the lookup is covered above' }, async (t) => {
  const w = world(t);
  const r = await ask('from the extension', { env: withPath(w.env, w.empty), home: w.home });
  assert.equal(r.text, 'canned answer');
  assert.equal(w.runs()[0].stdin, 'from the extension');
});

test('on Windows claude.exe is taken before claude.cmd in the same folder', { skip: !WIN && 'Windows only' }, (t) => {
  const w = world(t);
  const dir = path.dirname(w.onPath);
  fs.writeFileSync(path.join(dir, 'claude.exe'), '');
  assert.equal(claudeBin({ env: withPath(w.env, dir), home: w.empty }), path.join(dir, 'claude.exe'));
});

test('on other systems a claude file that is not executable is passed over', { skip: WIN && 'no executable bit on Windows' }, (t) => {
  const w = world(t);
  fs.writeFileSync(path.join(w.empty, 'claude'), 'not a program', { mode: 0o644 });
  assert.equal(claudeBin({ env: withPath(w.env, w.empty, path.dirname(w.onPath)), home: w.home }), w.onPath);
});
