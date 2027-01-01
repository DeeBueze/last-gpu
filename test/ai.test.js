import test from 'node:test';
import assert from 'node:assert/strict';
import { aiBrain, chat, problems } from '../server/ai.js';

for (const k of ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'MISTRAL_API_KEY']) delete process.env[k];
const reply = (status, content) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });

test('no key: not live, and the reason says so', () => {
  assert.equal(aiBrain.live, false);
  assert.match(problems(), /no AI key/);
});

test('a key without credit hands over to the next service', async () => {
  process.env.OPENAI_API_KEY = ' "one" ';
  process.env.GEMINI_API_KEY = 'two';
  const calls = [];
  globalThis.fetch = async (url, o) => {
    calls.push([new URL(url).host, o.headers.authorization, JSON.parse(o.body)]);
    return calls.length === 1 ? reply(402, '') : reply(200, 'Here: {"ok": true}');
  };
  assert.match(aiBrain.label, /gpt/);
  assert.deepEqual(await chat('s', 'u'), { ok: true });
  assert.equal(calls[0][1], 'Bearer one');
  assert.equal(calls[1][0], 'generativelanguage.googleapis.com');
  assert.match(aiBrain.label, /gemini/);
  await chat('s', 'u');
  assert.equal(calls.length, 3, 'the failed service is left alone');
});

test('a model that rejects the extra settings is asked again without them', async () => {
  const bodies = [];
  globalThis.fetch = async (_, o) => {
    bodies.push(JSON.parse(o.body));
    return bodies.length === 1 ? reply(400, '') : reply(200, '{"ok": 1}');
  };
  assert.deepEqual(await chat('s', 'u'), { ok: 1 });
  assert.deepEqual(Object.keys(bodies[1]), ['model', 'messages']);
});

test('a busy Gemini model hands over to another, and is not written off', async () => {
  delete process.env.OPENAI_API_KEY;
  const used = [];
  globalThis.fetch = async (_, o) => {
    used.push(JSON.parse(o.body).model);
    return used.length === 1 ? reply(503, '') : reply(200, '{"ok": 1}');
  };
  assert.deepEqual(await chat('s', 'u'), { ok: 1 });
  assert.equal(new Set(used).size, 2);
  assert.ok(aiBrain.live);
});

test('if every model is busy at once, it waits a moment and tries again', async () => {
  let n = 0;
  globalThis.fetch = async () => (++n <= 3 ? reply(503, '') : reply(200, '{"ok": 1}'));
  assert.deepEqual(await chat('s', 'u'), { ok: 1 });
  assert.equal(n, 4);
});

test('an announcement does not keep the room waiting for a slow AI', async () => {
  const began = Date.now();
  globalThis.fetch = (_, o) => new Promise((_, no) => o.signal.addEventListener('abort', () => no(o.signal.reason)));
  // Keeps the process awake while the made-up request hangs.
  const awake = setInterval(() => {}, 100);
  await assert.rejects(aiBrain.explain({ why: 'x', before: {}, after: [], away: [], broken: [] }, 'plain'));
  clearInterval(awake);
  assert.ok(Date.now() - began < 7000);
  assert.ok(aiBrain.live, 'a slow sentence does not switch the AI off');
});

test('when every service fails, the label is honest and pleas are still sorted', async () => {
  globalThis.fetch = async () => reply(429, '');
  await assert.rejects(chat('s', 'u'));
  assert.equal(
    (await aiBrain.sortPlea({ group: 'Atlas', text: 'We deserve more', slots: [1], result: 'limited' })).kind,
    'wants_more',
  );
  assert.equal(aiBrain.live, false);
  assert.match(aiBrain.label, /no AI/);
  assert.match(problems(), /Gemini: answered 429/);
});
