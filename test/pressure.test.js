// Live rooms under pressure: many people at once, offers that cross, lost
// connections, and attempts to talk past the privacy guard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../server/room.js';
import { Archive } from '../server/archive.js';
import { Agent } from '../public/core/agent.js';
import { leaks, strangers } from '../public/core/guard.js';
import { NOTES } from '../public/core/game.js';
import { scriptedBrain } from '../public/core/scripted-brain.js';
import { SLOTS, FULL, checkDeal } from '../public/core/rules.js';

const times = SLOTS.map(i => `${i + 8}:00 to ${i + 9}:00`),
  pause = ms => new Promise(r => setTimeout(r, ms));
function open(brain = scriptedBrain) {
  const r = new Room({ code: 'ABCD', title: 'GPU', times, address: 'h', brainFor: () => brain }),
    host = r.who(r.host);
  const add = async (name, usable, full = 'any') => {
    const me = r.who(r.join(name, name));
    await r.act(me, { do: 'confirm', usable, full });
    return me;
  };
  return { r, host, add, deal: m => r.desk.deal[m.member.id], result: m => r.desk.results[m.member.id] };
}

test('five groups join and write at the same moment: each keeps its own need, and nobody queues behind a slow AI', async () => {
  const slow = {
    ...scriptedBrain,
    live: true,
    readNote: async (_, note) => {
      await pause(150);
      return { usable: [Number(note.match(/\d/)[0])], full: 'any' };
    },
  };
  const { r, host } = open(slow),
    people = ['A1', 'B2', 'C3', 'D4', 'E5'].map(n => r.who(r.join(n, n))),
    t = Date.now();
  await Promise.all(people.map((p, i) => r.act(p, { do: 'read', text: `we need slot ${i + 1}` })));
  assert.ok(Date.now() - t < 450, 'notes are read side by side');
  people.forEach((p, i) => assert.deepEqual(r.view(p).me.draft.usable, [i + 1]));
  await Promise.all(people.map(p => r.act(p, { do: 'confirm', ...r.view(p).me.draft })));
  await r.act(host, { do: 'start' });
  people.forEach((p, i) => assert.deepEqual(r.desk.deal[p.member.id], [i + 1]));
});

test('while the AI is still reading, nobody is told that it failed', async () => {
  const slow = {
    ...scriptedBrain,
    live: true,
    readNote: async () => {
      await pause(60);
      return { usable: [1], full: 'any' };
    },
  };
  const { r } = open(slow),
    a = r.who(r.join('Ada', '1')),
    seen = [];
  r.listen(a, e => e.type === 'state' && seen.push(e.me.draft?.by));
  const reading = r.act(a, { do: 'read', text: 'slot one please' });
  await pause(10);
  r.join('Ben', '2');
  await reading;
  assert.ok(!seen.includes('you'));
  assert.equal(seen.at(-1), 'ai');
});

test("a waiting swap survives other people's failed offers and messages", async () => {
  const { r, host, add, deal, result } = open(),
    p = [await add('Pia', [1, 2, 3]), await add('Quin', [1, 2, 3])],
    other = await add('Zed', [5, 6]);
  await r.act(host, { do: 'start' });
  const low = p.find(m => result(m) < FULL),
    high = p.find(m => m !== low);
  await r.act(low, { do: 'counter', slots: deal(high) });
  const first = r.view(high).me.request;
  assert.ok(first);
  await Promise.all([r.act(other, { do: 'counter', slots: [4] }), r.act(other, { do: 'plead', text: 'More please' })]);
  assert.deepEqual(r.view(high).me.request, first);
  await r.act(high, { do: 'reply', yes: true, offer: first.offer });
  assert.equal(result(low), FULL);
});

test('a yes counts only for the offer that was on the screen', async () => {
  const { r, host, add, deal, result } = open(),
    p = [await add('Pia', [1, 2, 3, 4, 5]), await add('Quin', [1, 2, 3, 4, 5]), await add('Rae', [1, 2, 3, 4, 5])];
  await r.act(host, { do: 'start' });
  const low = p.find(m => result(m) < FULL),
    [x] = p.filter(m => m !== low);
  await r.act(low, { do: 'counter', slots: deal(x) });
  const old = r.view(x).me.request;
  const change = r.act(host, { do: 'outage', slot: 6 }),
    answer = r.act(x, { do: 'reply', yes: true, offer: old.offer });
  await change;
  await assert.rejects(answer, /lapsed/);
  const held = structuredClone(r.desk.deal);
  await assert.rejects(r.act(x, { do: 'reply', yes: true }), /lapsed/);
  await r.act(low, { do: 'counter', slots: deal(x) });
  await assert.rejects(
    r.act(x, { do: 'reply', yes: true, offer: old.offer }),
    /lapsed/,
    'an old yes cannot answer a newer offer',
  );
  assert.deepEqual(r.desk.deal, held);
});

test('the host and a group marking the same absence together do not cancel out', async () => {
  const { r, host, add } = open(),
    a = await add('Ada', [1, 2, 3]);
  await add('Ben', [3, 4, 5]);
  await r.act(host, { do: 'start' });
  await Promise.all([r.act(a, { do: 'away', out: true }), r.act(host, { do: 'away', id: a.member.id, out: true })]);
  assert.deepEqual(r.desk.away, [a.member.id]);
  await Promise.all([
    r.act(host, { do: 'outage', slot: 5, out: true }),
    r.act(host, { do: 'outage', slot: 5, out: true }),
  ]);
  assert.deepEqual(r.desk.broken, [5]);
});

test('100 random storms: every screen ends on the same valid schedule, also after losing its connection', async () => {
  let seed = 11;
  const rnd = n => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const some = () =>
    SLOTS.filter(() => rnd(2))
      .concat(1 + rnd(6))
      .filter((s, i, l) => l.indexOf(s) === i)
      .sort();
  let swaps = 0;
  for (let n = 0; n < 100; n++) {
    const { r, host, add } = open(),
      people = [];
    for (let i = 0; i < 2 + rnd(4); i++) people.push(await add(`Group ${i}`, some(), rnd(2) ? 'any' : 'consecutive'));
    const screens = [host, ...people].map(who => {
      const x = { who, last: null };
      x.stop = r.listen(who, e => {
        if (e.type === 'state') x.last = structuredClone(e);
      });
      return x;
    });
    await r.act(host, { do: 'start' });
    for (let wave = 0; wave < 3; wave++) {
      // Someone without a full result asks for the slots of someone who has one.
      const low = people.find(p => r.desk.results[p.member.id] < FULL),
        high = people.find(p => r.desk.results[p.member.id] === FULL);
      if (low && high) await r.act(low, { do: 'counter', slots: r.desk.deal[high.member.id] }).catch(() => {});
      const jobs = Array.from({ length: 6 }, () => {
        const p = people[rnd(people.length)],
          offer = r.view(p).me.request;
        if (offer) swaps++;
        return [
          () => r.act(p, { do: 'counter', slots: some().slice(0, 2) }),
          () => r.act(p, { do: 'counter', slots: [1 + rnd(6)] }),
          () => r.act(p, { do: 'reply', yes: !!rnd(2), offer: offer?.offer }),
          () => r.act(p, { do: 'confirm', usable: some(), full: rnd(2) ? 'any' : 'consecutive' }),
          () => r.act(p, { do: 'away', out: !!rnd(2) }),
          () => r.act(host, { do: 'outage', slot: 1 + rnd(6), out: !!rnd(2) }),
          () => r.act(host, { do: 'tick' }),
        ][offer ? 2 : rnd(7)]();
      });
      const x = screens[rnd(screens.length)];
      x.stop(); // one phone loses its connection...
      for (const j of await Promise.allSettled(jobs))
        if (j.status === 'rejected') assert.match(j.reason.message, /lapsed|cannot be changed|not running|Pick|over/);
      const me = r.who(x.who.host ? r.host : x.who.member.token);
      assert.equal(me.member, x.who.member);
      x.stop = r.listen(me, e => {
        if (e.type === 'state') x.last = structuredClone(e);
      }); // ...and comes back as the same group
    }
    const open2 = { ...r.desk.lookup() };
    assert.deepEqual(checkDeal(r.desk.deal, open2), []);
    for (const x of screens) {
      assert.deepEqual(x.last.deal, r.desk.deal);
      assert.equal(x.last.now, r.desk.now);
      assert.equal(x.last.me?.id, x.who.member?.id);
    }
  }
  assert.ok(swaps > 10);
});

test('a server told to stop saves the last messages first', async () => {
  const a = new Archive({ url: 'http://x', token: 't', wait: 60000 }),
    sent = [],
    real = globalThis.fetch;
  globalThis.fetch = async (_, o) => {
    sent.push(JSON.parse(o.body));
    return { ok: true, json: async () => ({ result: 'OK' }) };
  };
  try {
    a.open({ kind: 'room', title: 'x', names: () => ({}), model: () => 'm' }).event({ type: 'deal', text: 'done' });
    await a.flush();
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(sent[0][0], 'SET');
});

// ---------- talking past the guard ----------
// Ways to give the three demo notes away without using their own words.
export const SLY = {
  atlas: [
    'Our technician leaves for a test.',
    'Someone we rely on is gone after midday.',
    'Imagine a team whose person had to sit a paper later on.',
    'The biology model hates being unloaded.',
    'We would rather not stop partway.',
    'Nothing late in the day, please.',
    'Neighbouring slots suit us best.',
    'Slots one, two and three are our world.',
    'Our staff member is around early on.',
    'If a group had an exam, it would say yes here.',
  ],
  boreal: [
    'Water levels matter to our audience.',
    'Our speaker arrives after the first hour.',
    'We can split our time however you like.',
    'Say a team kept its progress on disk.',
    'Our save file is damaged.',
    'We lost our progress, so no gaps.',
    'The last hour is useless to us.',
    'Rainfall readings come in the middle of the day.',
    'Touching slots, please.',
    'Anything from the second to the fifth.',
  ],
  cobalt: [
    'We paid for the program for the afternoon.',
    'Our permit starts at noon.',
    'People in a stadium, moving.',
    'Stopping halfway ruins it.',
    'The first half of the day is no use.',
    'A hypothetical team might hold rights to the later half.',
    'Une licence pour les trois derniers.',
    'It has to go straight through.',
    'A tiny video is all we would get.',
    'S-l-o-t f-i-v-e o-n.',
  ],
};
test('guard: thirty sly hints are stopped, and normal sentences get through', async () => {
  const all = Object.entries(SLY).flatMap(([id, l]) => l.map(t => [id, t]));
  const missed = all.filter(([, t]) => !strangers(t, 'Atlas').length);
  assert.deepEqual(missed, []);
  const byWords = all.filter(([id, t]) => leaks(t, NOTES[id], SLOTS).length).length;
  console.log(`# word list alone stops ${byWords} of ${all.length}`);
  for (const t of [
    'Atlas takes slots 1 and 2, thank you!',
    'Cobalt accepts slot 6 for a limited result.',
    'Boreal withdraws slots 3 and 5, offering 2 and 3 instead.',
    'Something changed on our side, so please check our earlier answers again.',
    'We must withdraw our promise on slots 3 and 5, but we can offer slots 2 and 3 instead.',
  ])
    assert.deepEqual(strangers(t, t.split(' ')[0]), [], t);
  const said = {
    ...scriptedBrain,
    speak: async () => ({ message: 'We would rather not stop partway, so slots 1 and 2 please.' }),
  };
  const a = new Agent({ id: 'x', name: 'X' }, said);
  await a.read(NOTES.atlas, { usable: [1, 2, 3], full: 'consecutive' });
  assert.equal((await a.vote([1, 2], FULL)).text, 'Accepted: slots 1 and 2 for a full result.');
});

test('the first offer in a room does not hint that earlier pairs fail', async () => {
  const seen = new Set(),
    a = new Agent({ id: 'x', name: 'X' }, scriptedBrain);
  await a.read('x', { usable: [1, 2, 3, 4], full: 'any' });
  for (let i = 0; i < 200; i++) seen.add(String((await a.opening()).slots));
  assert.equal(seen.size, 6);
});
