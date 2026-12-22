// parseJson, and askJson's one re-ask with the problems listed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { askJson, parseJson, ClaudeCodeError } from '../index.js';
import { setup } from '../support/helpers.js';

function answers(f, list) {
  const file = path.join(f.dir, 'answers.json');
  fs.writeFileSync(file, JSON.stringify(list));
  return { bin: f.bin, env: { ...f.env, FAKE_CLAUDE_ANSWERS: file } };
}

test('parseJson reads plain JSON, objects and arrays', () => {
  assert.deepEqual(parseJson('{"a": 1}'), { a: 1 });
  assert.deepEqual(parseJson(' [1, 2, 3]\n'), [1, 2, 3]);
});

test('parseJson removes a code fence', () => {
  assert.deepEqual(parseJson('```json\n{"a": [1, 2]}\n```'), { a: [1, 2] });
  assert.deepEqual(parseJson('```\n{"a": 1}\n```\n'), { a: 1 });
  assert.deepEqual(parseJson('```JSON\n[{"a": 1}]\n```'), [{ a: 1 }]);
});

test('parseJson finds the value inside chat', () => {
  assert.deepEqual(parseJson('Here you go:\n{"a": {"b": "}"}}\nAnything else?'), { a: { b: '}' } });
  assert.deepEqual(parseJson('The list is [1, 2, {"x": 3}] as asked.'), [1, 2, { x: 3 }]);
  assert.deepEqual(parseJson('Sure [see below]: {"a": 1}'), { a: 1 });
  assert.deepEqual(parseJson('Here:\n```json\n{"a": 1}\n```\nDone.'), { a: 1 });
});

test('parseJson throws when there is nothing to read', () => {
  assert.throws(() => parseJson('I cannot answer that.'), /no JSON value/);
  assert.throws(() => parseJson(''), /no JSON value/);
  assert.throws(() => parseJson(null), /no JSON value/);
  assert.throws(() => parseJson('{"a": 1'), /no JSON value/);
});

test('askJson returns the data from one call when it passes', async (t) => {
  const f = setup(t);
  const r = await askJson('Give me a colour as JSON.', { ...answers(f, ['```json\n{"colour": "green"}\n```']), validate: (d) => (d.colour ? [] : ['no colour']) });
  assert.deepEqual(r.data, { colour: 'green' });
  assert.equal(r.calls, 1);
  assert.match(r.text, /green/);
  assert.equal(f.runs().length, 1);
  assert.equal(f.runs()[0].stdin, 'Give me a colour as JSON.');
});

test('askJson needs no validator', async (t) => {
  const f = setup(t);
  const r = await askJson('Anything.', answers(f, ['[1, 2]']));
  assert.deepEqual(r.data, [1, 2]);
});

test('askJson sends a refused answer back once, with the problems and the previous answer', async (t) => {
  const f = setup(t);
  const seen = [];
  const r = await askJson('Give me a number from 1 to 10 as {"n": ...}.', {
    ...answers(f, ['{"n": 42}', '{"n": 7}']),
    validate: (d) => { seen.push(d.n); return d.n >= 1 && d.n <= 10 ? [] : [`n is ${d.n}, outside 1 to 10`, 'second problem']; },
  });
  assert.deepEqual(r.data, { n: 7 });
  assert.equal(r.calls, 2);
  assert.deepEqual(seen, [42, 7]);
  const [first, second] = f.runs();
  assert.equal(first.stdin, 'Give me a number from 1 to 10 as {"n": ...}.');
  assert.ok(second.stdin.startsWith(first.stdin));
  assert.match(second.stdin, /refused by the program that reads it:\n- n is 42, outside 1 to 10\n- second problem\n/);
  assert.match(second.stdin, /Previous answer:\n\{"n": 42\}\n/);
});

test('askJson re-asks when the first answer is not JSON', async (t) => {
  const f = setup(t);
  const r = await askJson('JSON please.', answers(f, ['I would rather chat.', '{"ok": true}']));
  assert.deepEqual(r.data, { ok: true });
  assert.equal(r.calls, 2);
  assert.match(f.runs()[1].stdin, /- not parseable JSON \(no JSON value in the answer\)/);
});

test('askJson gives up after the second failure, with the problems', async (t) => {
  const f = setup(t);
  await assert.rejects(askJson('JSON please.', { ...answers(f, ['{"n": 42}', '{"n": 43}', '{"n": 5}']), validate: (d) => (d.n <= 10 ? [] : [`n is ${d.n}`]) }), (e) => {
    assert.ok(e instanceof ClaudeCodeError);
    assert.equal(e.kind, 'BadAnswer');
    assert.match(e.message, /failed its checks twice: n is 43/);
    assert.deepEqual(e.problems, ['n is 43']);
    assert.equal(e.calls, 2);
    assert.equal(e.text, '{"n": 43}');
    return true;
  });
  assert.equal(f.runs().length, 2, 'never a third call');
});

test('askJson accepts an async validator, and a validator that returns nothing', async (t) => {
  const f = setup(t);
  const a = await askJson('x', { ...answers(f, ['{"n": 1}', '{"n": 2}']), validate: async (d) => (d.n === 2 ? [] : ['want 2']) });
  assert.equal(a.data.n, 2);
  const b = await askJson('x', { ...answers(f, ['{"n": 1}']), validate: () => undefined });
  assert.equal(b.data.n, 1);
});

test('askJson passes its options on to ask, and a CLI failure is not retried', async (t) => {
  const f = setup(t);
  await askJson('x', { ...answers(f, ['{}']), model: 'haiku', system: 'JSON only.' });
  assert.deepEqual(f.runs()[0].argv.slice(1, 3), ['--model', 'haiku']);
  assert.ok(f.runs()[0].argv.includes('JSON only.'));
  const g = setup(t, { FAKE_CLAUDE_MODE: 'exit' });
  await assert.rejects(askJson('x', { bin: g.bin, env: g.env }), (e) => e.kind === 'Failed');
  assert.equal(g.runs().length, 1);
});
