// Every test gets its own temp folder holding a fake `claude` program: a shell script, or a
// .cmd file on Windows, that runs support/fake-claude.js. Nothing here reaches the real CLI.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const WIN = process.platform === 'win32';
export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FAKE = path.join(ROOT, 'support', 'fake-claude.js');

/** Write a runnable fake into `dir` under the name the lookup expects on PATH, and return its path. */
export function installFake(dir, name = WIN ? 'claude.cmd' : 'claude') {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  if (WIN) fs.writeFileSync(file, `@echo off\r\n"${process.execPath}" "${FAKE}" %*\r\n`);
  else fs.writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
  return file;
}

/** A temp folder, a fake in it, a record file, and an environment that points at them. */
export function setup(t, extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-code-ask-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const bin = installFake(path.join(dir, 'bin'));
  const recordFile = path.join(dir, 'record.jsonl');
  const env = { ...process.env, FAKE_CLAUDE_RECORD: recordFile, ...extraEnv };
  for (const k of Object.keys(env)) if (/^(ANTHROPIC_API_KEY|CLAUDE_BIN|CLAUDE_CODE_ASK_MODEL)$/i.test(k) && !(k in extraEnv)) delete env[k];
  const records = () => {
    try { return fs.readFileSync(recordFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
  };
  return { dir, bin, env, recordFile, records, runs: () => records().filter((r) => !r.help), helps: () => records().filter((r) => r.help) };
}

export const SAFE_HELP = '  --safe-mode    Start with all customizations disabled';

export function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

export async function waitUntil(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return fn();
}
