import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Budget } from '../server/budget.js';
import { addressOf } from '../server/address.js';

test('limits: per visitor, per day, and both reset with time', () => {
  let t = 0;
  const b = new Budget({ perVisitor: 2, perDay: 3, clock: () => t });
  assert.deepEqual([b.spend('a'), b.spend('a'), b.spend('a')], [true, true, false]);
  assert.deepEqual([b.spend('b'), b.spend('b')], [true, false]);
  t = 25 * 3600e3;
  assert.equal(b.spend('a'), true);
});

test('past the limit, the stand-in answers and the label says so', async () => {
  const brain = { live: true, label: 'Live AI', speak: async () => ({ message: 'from AI' }) };
  const w = new Budget({ perVisitor: 1 }).wrap(brain, 'a');
  assert.equal(w.label, 'Live AI');
  assert.deepEqual(await w.speak(), { message: 'from AI' });
  assert.equal(w.live, false);
  assert.match(w.label, /limit/);
  assert.deepEqual(await w.speak(), {});
});

test('server: plays a round, survives a dropped connection, hides its own files', async () => {
  const p = spawn(process.execPath, ['server/server.js'], {
    env: { ...process.env, OPENAI_API_KEY: '', GEMINI_API_KEY: '', MISTRAL_API_KEY: '', PORT: '3199' },
  });
  try {
    await once(p.stdout, 'data');
    const at = 'http://localhost:3199',
      sid = 'test-visitor-1';
    const listen = async until => {
      const stop = new AbortController(),
        res = await fetch(`${at}/api/events?sid=${sid}`, { signal: stop.signal });
      const seen = [];
      let text = '';
      for await (const c of res.body) {
        text += new TextDecoder().decode(c);
        const parts = text.split('\n\n');
        text = parts.pop();
        seen.push(...parts.filter(x => x.startsWith('data: ')).map(x => JSON.parse(x.slice(6))));
        if (seen.some(until)) break;
      }
      stop.abort();
      return seen;
    };
    assert.match((await (await fetch(`${at}/api/health`)).json()).reason, /no AI key/);
    await listen(e => e.type === 'state');
    const acted = await fetch(`${at}/api/act?sid=${sid}`, { method: 'POST', body: '{"do":"outage","slot":4}' });
    assert.equal(acted.status, 202);
    const back = (await listen(e => e.type === 'restore')).find(e => e.type === 'restore');
    assert.deepEqual(back.events.findLast(e => e.type === 'deal').deal, { atlas: [1, 2], boreal: [3, 5], cobalt: [6] });
    for (const path of ['/../.env', '/..%2f.env', '/%2e%2e/server/server.js', '/%E0%A4%A'])
      assert.notEqual((await fetch(at + path)).status, 200, path);
    assert.equal((await fetch(`${at}/api/act?sid=nobody-here`, { method: 'POST', body: '{}' })).status, 404);
  } finally {
    p.kill();
  }
});

test('limits cannot be dodged with made-up addresses', async () => {
  const req = (headers, remoteAddress = '10.0.0.1') => ({ headers, socket: { remoteAddress } }),
    was = process.env.RENDER;
  try {
    process.env.RENDER = 'true';
    const real = { 'cf-connecting-ip': '198.51.100.7' };
    assert.equal(
      addressOf(req({ ...real, 'x-forwarded-for': '1.1.1.1, 198.51.100.7' })),
      addressOf(req({ ...real, 'x-forwarded-for': '2.2.2.2, 198.51.100.7' })),
    );
    assert.equal(addressOf(req({ 'x-forwarded-for': '1.1.1.1, 9.9.9.9' })), '9.9.9.9');
    assert.equal(
      addressOf(req({ 'cf-connecting-ip': '2001:db8:1:2:aaaa::1' })),
      addressOf(req({ 'cf-connecting-ip': '2001:0db8:1:2::ffff' })),
    );
    assert.notEqual(
      addressOf(req({ 'cf-connecting-ip': '2001:db8:1:2::1' })),
      addressOf(req({ 'cf-connecting-ip': '2001:db8:1:3::1' })),
    );
    delete process.env.RENDER;
    assert.equal(addressOf(req({ 'cf-connecting-ip': '1.1.1.1', 'x-forwarded-for': '2.2.2.2' })), '10.0.0.1');
  } finally {
    if (was === undefined) delete process.env.RENDER;
    else process.env.RENDER = was;
  }
});

test('study page: wrong passwords are blocked even when the visitor fakes its address', async () => {
  const p = spawn(process.execPath, ['server/server.js'], {
    env: {
      ...process.env,
      OPENAI_API_KEY: '',
      GEMINI_API_KEY: '',
      MISTRAL_API_KEY: '',
      RENDER: 'true',
      HISTORY_PASSWORD: 'a-long-password',
      PORT: '3198',
    },
  });
  try {
    await once(p.stdout, 'data');
    const codes = [];
    for (let i = 0; i < 12; i++)
      codes.push(
        (
          await fetch('http://localhost:3198/api/history', {
            method: 'POST',
            headers: { 'x-forwarded-for': `203.0.113.${i}, 198.51.100.7`, 'cf-connecting-ip': '198.51.100.7' },
            body: '{"password":"nope-nope"}',
          })
        ).status,
      );
    assert.deepEqual(codes, [...Array(8).fill(403), ...Array(4).fill(429)]);
  } finally {
    p.kill();
  }
});
