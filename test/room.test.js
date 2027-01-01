import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Room } from '../server/room.js';
import { Archive } from '../server/archive.js';
import { scriptedBrain } from '../public/core/scripted-brain.js';

const times = [1, 2, 3, 4, 5, 6].map(i => `${i + 8}:00`);
function room(archive = new Archive({ url: '', token: '' })) {
  const r = new Room({ code: 'ABCD', title: 'GPU', times, address: 'h', brainFor: () => scriptedBrain });
  r.record = archive.open({
    kind: 'room',
    title: 'GPU',
    names: () => Object.fromEntries(r.members.map(m => [m.id, m.name])),
    model: () => 'test',
  });
  const host = r.who(r.host),
    add = async (name, usable, full, note = 'zebra secret reason for slots 1 to 6') => {
      const me = r.who(r.join(name, name));
      await r.act(me, { do: 'read', text: note });
      await r.act(me, { do: 'confirm', usable, full });
      return me;
    };
  return { r, host, add, archive, slots: n => r.desk.deal[r.members.find(m => m.name === n).id] };
}

test('room: three people get a fair, valid deal and can change their minds', async () => {
  const { r, host, add, slots } = room();
  const a = await add('Ada', [1, 2, 3], 'consecutive');
  await add('Ben', [2, 3, 4, 5], 'any');
  await add('Cy', [4, 5, 6], 'consecutive');
  await r.act(host, { do: 'start' });
  assert.equal(Object.values(r.desk.results).filter(x => x === 2).length, 3, 'all three fit in full');
  await r.act(host, { do: 'outage', slot: 4 });
  assert.ok(!Object.values(r.desk.deal).flat().includes(4));
  await r.act(a, { do: 'read', text: 'slots 1 to 1 only' });
  await r.act(a, { do: 'confirm', usable: [1], full: 'any' });
  assert.deepEqual(slots('Ada'), [1]);
  await r.act(a, { do: 'away' });
  assert.deepEqual(slots('Ada'), []);
});

test("room: nobody sees or saves another person's private note", async () => {
  const { r, host, add, archive } = room(),
    heard = [];
  const a = await add('Ada', [1, 2], 'any'),
    b = await add('Ben', [1, 2], 'any', 'plain note about slots 1 to 2');
  r.listen(b, e => heard.push(structuredClone(e)));
  r.listen(host, e => heard.push(structuredClone(e)));
  await r.act(host, { do: 'start' });
  await r.act(a, { do: 'plead', text: 'We want more' });
  assert.ok(heard.length > 5);
  assert.ok(!JSON.stringify(heard).includes('zebra'));
  const saved = JSON.stringify(await archive.list());
  assert.ok(saved.includes('We want more') && !saved.includes('zebra') && !saved.includes(r.host));
});

test('room: only the host runs the room, and only you speak for your group', async () => {
  const { r, host, add } = room(),
    a = await add('Ada', [1], 'any');
  await assert.rejects(r.act(a, { do: 'start' }), /Only the person/);
  await assert.rejects(r.act(host, { do: 'start' }), /two groups/);
  await assert.rejects(r.act(host, { do: 'read', text: 'hello there' }), /Only the group/);
  assert.throws(() => r.join('ada', 'x'), /already/);
  assert.equal(r.who('wrong'), null);
});

test('room: falling short counts in your favour next round', async () => {
  const { r, host, add } = room();
  await add('Ada', [1, 2], 'any');
  await add('Ben', [1, 2], 'any');
  await r.act(host, { do: 'start' });
  for (let i = 0; i < 6; i++) await r.act(host, { do: 'tick' });
  assert.equal(r.phase, 'done');
  assert.deepEqual(
    r.members.map(m => m.shortfalls),
    [1, 1],
  );
  await r.act(host, { do: 'next' });
  assert.equal(r.phase, 'lobby');
  await assert.rejects(r.act(host, { do: 'start' }), /Still waiting/);
});

test('room: everyone pressing at once is handled one at a time', async () => {
  const { r, host, add } = room();
  const p = [
    await add('A1', [1, 2, 3], 'any'),
    await add('B2', [2, 3, 4], 'any'),
    await add('C3', [3, 4, 5, 6], 'any'),
  ];
  await r.act(host, { do: 'start' });
  await Promise.all([
    ...p.map(m => r.act(m, { do: 'away' })),
    r.act(host, { do: 'outage', slot: 3 }),
    ...p.map(m => r.act(m, { do: 'away' })),
  ]);
  const all = Object.values(r.desk.deal).flat();
  assert.equal(new Set(all).size, all.length);
  assert.ok(!all.includes(3));
  assert.ok(all.length >= 4);
});

test('archive: lasting storage gets the session and gives it back', async () => {
  const db = new Map(),
    order = [];
  const fake = createServer(async (q, s) => {
    let b = '';
    for await (const c of q) b += c;
    if (q.headers.authorization !== 'Bearer t') {
      s.writeHead(401);
      return s.end('{}');
    }
    const [c, k, ...v] = JSON.parse(b);
    const result = {
      SET: () => {
        db.set(k, v[0]);
        return 'OK';
      },
      ZADD: () => order.push(v[1]),
      ZREVRANGE: () => [...new Set(order)],
      MGET: () => [k, ...v].map(x => db.get(x) ?? null),
      DEL: () => +db.delete(k),
      ZREM: () => {
        order.length = 0;
        return 1;
      },
    }[c]();
    s.end(JSON.stringify({ result }));
  }).listen(0);
  await once(fake, 'listening');
  const url = `http://localhost:${fake.address().port}`,
    a = new Archive({ url, token: 't', wait: 5 });
  const n = a.open({ kind: 'demo', title: 'x', names: () => ({}), model: () => 'm' });
  n.event({ type: 'private', text: 'secret' });
  n.event({ type: 'deal', from: 'negotiator', text: 'done' });
  await new Promise(r => setTimeout(r, 80));
  const later = new Archive({ url, token: 't' }),
    [s] = await later.list();
  assert.equal(s.events.length, 1);
  assert.equal(s.counts.deals, 1);
  await later.remove(s.id);
  assert.equal((await later.list()).length, 0);
  const bad = new Archive({ url, token: 'wrong' });
  await bad.list();
  assert.match(bad.problem, /401/);
  fake.close();
  fake.closeAllConnections();
});
