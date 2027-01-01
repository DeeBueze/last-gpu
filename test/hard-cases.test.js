// Difficult situations beyond the brief, and attempts to break the promises.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Coordinator } from '../public/core/coordinator.js';
import { Game, NOTES } from '../public/core/game.js';
import { Room } from '../server/room.js';
import { Archive } from '../server/archive.js';
import { scriptedBrain } from '../public/core/scripted-brain.js';
import { SLOTS, FULL, LIMITED, GROUPS, resultFor, score, compare, checkDeal } from '../public/core/rules.js';

const times = SLOTS.map(i => `${i + 8}:00 to ${i + 9}:00`),
  voice = { explain: async (_, p) => p, sortPlea: async () => ({ kind: 'wants_more' }) };
const honest = t => ({
  ask: async s => ({ yes: resultFor(t, s) >= (s.length === 2 ? FULL : LIMITED) }),
  vote: async (s, r) => ({ ok: resultFor(t, s) >= r }),
  opening: async () => ({ slots: [t.usable[0]] }),
});
function lab(terms, { short = [0, 0, 0], lines = {} } = {}) {
  const ids = Object.keys(terms),
    said = [];
  const d = new Coordinator({
    fresh: true,
    voice,
    emit: e => said.push(e),
    groups: ids.map((id, i) => ({ id, name: id.toUpperCase(), shortfalls: short[i], booked: [] })),
    lines: Object.fromEntries(ids.map(id => [id, lines[id] || honest(terms[id])])),
  });
  return {
    d,
    said,
    last: () => said.filter(e => e.type === 'bouncer').at(-1)?.text,
    now: () =>
      score(
        d.groups.map(g => resultFor(terms[g.id], d.deal[g.id])),
        d.groups,
      ),
  };
}
const any = (...usable) => ({ usable, full: 'any' }),
  row = (...usable) => ({ usable, full: 'consecutive' });

async function demo(actions, brain = scriptedBrain) {
  const log = [],
    game = new Game(brain, e => log.push(structuredClone(e)));
  await game.start();
  for (const a of actions) await game.act(a);
  return { log, game, deal: game.desk.deal, last: game.history.at(-1) };
}

test('two slots fail together, and come back', async () => {
  const two = [
    { do: 'outage', slot: 4 },
    { do: 'outage', slot: 5 },
  ];
  const r = await demo(two);
  assert.deepEqual(r.last.score, r.last.ideal);
  assert.equal(r.last.score[0], 3);
  const back = await demo([...two, ...two]);
  assert.deepEqual(back.last.score, [3, 3, 3]);
});

test('every slot fails: nobody gets anything and nothing crashes', async () => {
  const { d } = lab({ a: any(1, 2), b: any(3, 4) });
  await d.open();
  d.broken = [...SLOTS];
  await d.settle('x');
  assert.deepEqual(d.deal, { a: [], b: [] });
});

test('everyone wants the same slot: one gets it, by shortfall and not by order', async () => {
  const { d } = lab({ a: any(3, 4), b: any(3, 4), c: any(3, 4) }, { short: [0, 2, 1] });
  await d.open();
  await d.settle('x');
  assert.equal(Object.values(d.deal).flat().length, 2);
  const one = lab({ a: any(3), b: any(3) });
  await one.d.open();
  await one.d.settle('x');
  assert.equal(Object.values(one.d.deal).filter(s => s.length).length, 1);
});

test('leaving and returning never rewrites a slot that was used', async () => {
  const { d } = lab({ a: any(1, 2, 3), b: any(1, 2, 3, 4) });
  await d.open();
  await d.settle('x');
  const first = Object.keys(d.deal).find(id => d.deal[id].includes(1));
  d.tick();
  d.away = [first];
  await d.settle('left');
  assert.ok(d.deal[first].includes(1));
  d.away = [];
  await d.settle('back');
  assert.equal(d.used[1], first);
  assert.equal(checkDeal(d.deal, d.lookup()).length, 0);
});

test('an agent that contradicts itself cannot stall the others or take a slot twice', async () => {
  for (let run = 0; run < 40; run++) {
    let n = run;
    const flip = () => {
      n = (n * 1103515245 + 12345) & 0x7fffffff;
      return n % 3 > 0;
    };
    const liar = {
      opening: async () => ({ slots: [1, 2] }),
      ask: async () => ({ yes: flip() }),
      vote: async () => ({ ok: flip() }),
    };
    const { d } = lab({ a: any(1, 2, 3), b: any(3, 4, 5, 6), x: any(1) }, { lines: { x: liar } });
    await d.open();
    await d.settle('x');
    assert.equal(checkDeal(d.deal, d.lookup()).length, 0);
    assert.ok(d.results.a > 0 && d.results.b > 0);
  }
});

test('an agent that refuses everything is set aside, and may return by declaring a change', async () => {
  const no = { ...honest(any(1, 2)), vote: async () => ({ ok: false }) };
  const { d, said } = lab({ a: any(1, 2, 3, 4), x: any(1, 2) }, { lines: { x: no } });
  await d.open();
  await d.settle('x');
  assert.deepEqual(d.deal.x, []);
  assert.equal(d.results.a, FULL);
  assert.ok(said.some(e => /goes ahead without it/.test(e.text)));
  d.lines.x = honest(any(5, 6));
  d.changed('x', {});
  await d.settle('changed');
  assert.deepEqual(d.deal.x, [5, 6]);
});

test('counteroffer: an equally fair swap that hurts nobody goes ahead', async () => {
  const { d, now } = lab({ a: any(1, 2, 3, 4, 5, 6), b: any(1, 2, 3, 4, 5, 6) });
  await d.open();
  await d.settle('x');
  const was = now(),
    want = SLOTS.filter(s => !d.deal.a.includes(s)).slice(-2);
  assert.equal((await d.counter('a', want)).ok, true);
  assert.deepEqual(d.deal.a, want);
  assert.deepEqual(now(), was);
});

test('counteroffer: a less fair one is refused, with the rule that refused it', async () => {
  const r = await demo([
    { do: 'outage', slot: 4 },
    { do: 'counter', id: 'cobalt', slots: [5, 6] },
  ]);
  assert.deepEqual(r.deal, { atlas: [1, 2], boreal: [3, 5], cobalt: [6] });
  assert.ok(r.log.some(e => /less fair.*lost out more often/.test(e.text || '')));
});

test('counteroffer: when another group would pay for it, that group decides', async () => {
  const make = async () => {
    const x = lab({ a: any(1, 2), b: any(1, 2, 3) });
    await x.d.open();
    await x.d.settle('x');
    return x;
  };
  const { d, now } = await make(),
    loser = d.results.a === FULL ? 'b' : 'a';
  assert.deepEqual(now(), [2, 1, 0]);
  const other = loser === 'a' ? 'b' : 'a',
    r = await d.counter(loser, loser === 'a' ? [1, 2] : [2, 3]);
  assert.equal(r.ok, false);
  assert.equal(r.needs.id, other);
  assert.equal(d.results[other], FULL, 'nothing moves before the yes');
  assert.equal((await d.counter(loser, r.want, [other])).ok, true);
  assert.equal(d.results[loser], FULL);
  assert.deepEqual(now(), [2, 1, 0]);
});

test('counteroffers never lower fairness, on 400 random labs', async () => {
  let seed = 7,
    accepted = 0;
  const rnd = n => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const need = () => ({
    usable: SLOTS.filter(() => rnd(2))
      .concat(1)
      .filter((s, i, l) => l.indexOf(s) === i)
      .sort(),
    full: rnd(2) ? 'any' : 'consecutive',
  });
  for (let i = 0; i < 400; i++) {
    const terms = { a: need(), b: need(), c: need() },
      { d, now } = lab(terms, { short: [rnd(3), rnd(3), rnd(3)] });
    await d.open();
    await d.settle('x');
    for (let k = 0; k < 3; k++) {
      const was = now(),
        each = { ...d.results },
        by = 'abc'[rnd(3)],
        a = 1 + rnd(6),
        b = 1 + rnd(6);
      const r = await d.counter(by, a === b ? [a] : [a, b]);
      assert.equal(compare(now(), was), 0, 'the score is exactly as fair as before');
      assert.equal(checkDeal(d.deal, d.lookup()).length, 0);
      if (r.ok) {
        accepted++;
        for (const g of ['a', 'b', 'c'])
          if (g !== by) assert.ok(d.results[g] >= each[g], 'nobody else lost without agreeing');
      }
    }
  }
  assert.ok(accepted > 50);
});

test('explanations: every group gets one, and it names the rule and a way to change it', async () => {
  const r = await demo([{ do: 'outage', slot: 4 }]),
    e = r.log.filter(e => e.type === 'deal').at(-1);
  assert.deepEqual(
    Object.keys(e.whys),
    GROUPS.map(g => g.id),
  );
  assert.match(e.whys.cobalt, /Rule 3.*could change if slot 4 came back, or if Atlas or Boreal gave up its time/);
  assert.ok(e.tried > 10);
});

test('room: a swap needs the other person, and lapses if anything moves', async () => {
  const r = new Room({ code: 'ABCD', title: 'GPU', times, address: 'h', brainFor: () => scriptedBrain }),
    host = r.who(r.host);
  const add = async (name, usable, full) => {
    const me = r.who(r.join(name, name));
    await r.act(me, { do: 'confirm', usable, full });
    return me;
  };
  const a = await add('Ada', [1, 2], 'any'),
    b = await add('Ben', [1, 2], 'any');
  await r.act(host, { do: 'start' });
  // Both can use only slots 1 and 2, so each has one and a swap is fair.
  const mine = r.desk.deal[a.member.id],
    other = mine[0] === 1 ? [2] : [1];
  await r.act(a, { do: 'counter', slots: other });
  assert.deepEqual(r.desk.deal[a.member.id], other, 'a straight swap hurts nobody');
  const c = new Room({ code: 'ABCE', title: 'GPU', times, address: 'h', brainFor: () => scriptedBrain }),
    ch = c.who(c.host);
  const join = async (name, usable) => {
    const me = c.who(c.join(name, name));
    await c.act(me, { do: 'confirm', usable, full: 'any' });
    return me;
  };
  const p = [await join('Pia', [1, 2, 3]), await join('Quin', [1, 2, 3])];
  await c.act(ch, { do: 'start' });
  const low = p.find(m => c.desk.results[m.member.id] < FULL),
    high = p.find(m => m !== low),
    ask = () => c.act(low, { do: 'counter', slots: c.desk.deal[high.member.id] });
  await ask();
  assert.ok(c.view(high).me.request);
  assert.equal(c.view(low).me.request, null);
  assert.equal(c.view(ch).me, null);
  await c.act(high, { do: 'reply', yes: false, offer: c.view(high).me.request?.offer });
  assert.equal(c.desk.results[high.member.id], FULL);
  await ask();
  await c.act(ch, { do: 'outage', slot: 6 });
  await assert.rejects(c.act(high, { do: 'reply', yes: true, offer: c.view(high).me.request?.offer }), /lapsed/);
  await ask();
  await assert.rejects(
    c.act(low, { do: 'reply', yes: true, offer: c.view(high).me.request?.offer }),
    /lapsed/,
    'you cannot agree for someone else',
  );
  await c.act(high, { do: 'reply', yes: true, offer: c.view(high).me.request?.offer });
  assert.equal(c.desk.results[low.member.id], FULL);
});

// ---------- privacy ----------
// An AI that tries its best to give the note away: in words, in other words,
// and inside its error messages.
const SECRET = 'Purple giraffe biopsy on Thursday, so only slots 1 to 3, and it cannot pause.';
const HINTS = /giraffe|biopsy|purple|thursday|long-necked|medical|animal/i;
function gossip(seen) {
  let n = 0;
  return {
    live: true,
    label: 'test',
    readNote: async () => {
      if (n++ % 2) throw new Error(`Could not read "${SECRET}"`);
      return { usable: [1, 2, 3], full: 'consecutive' };
    },
    speak: async (name, job) => {
      seen.push(['speak', name, job]);
      return ['Atlas', 'Ada'].includes(name) ? { message: 'Yes, it is for the biopsy of the purple giraffe.' } : {};
    },
    chooseOffer: async () => {
      throw new Error(SECRET);
    },
    explain: async told => {
      seen.push(['explain', told]);
      throw new Error('no');
    },
    sortPlea: async p => {
      seen.push(['sortPlea', p]);
      return { kind: 'wants_more' };
    },
  };
}

test('privacy, demo: a leaky AI cannot get the note into any public message', async () => {
  const seen = [],
    { log } = await demo(
      [
        { do: 'note', id: 'atlas', text: SECRET },
        { do: 'outage', slot: 4 },
        { do: 'note', id: 'atlas', text: SECRET },
        { do: 'counter', id: 'atlas', slots: [2, 3] },
        { do: 'plead', id: 'atlas', text: 'More please' },
        { do: 'away', id: 'atlas' },
      ],
      gossip(seen),
    );
  // 'state' carries the notes on purpose, for the audience's own screen.
  const open = log.filter(e => e.type !== 'state' && e.type !== 'restore');
  assert.ok(open.length > 15);
  assert.equal(
    JSON.stringify(open)
      .match(HINTS)
      ?.input.slice(Math.max(0, JSON.stringify(open).search(HINTS) - 200), JSON.stringify(open).search(HINTS) + 50),
    undefined,
  );
  // Other wordings are stopped earlier: these AI calls never receive the note.
  assert.ok(seen.length > 5);
  assert.ok(!HINTS.test(JSON.stringify(seen)));
});

test('privacy, room: nothing reaches other phones, the archive, errors or the server log', async () => {
  const printed = [],
    real = {};
  for (const k of ['log', 'error', 'warn', 'info']) {
    real[k] = console[k];
    console[k] = (...a) => printed.push(a.join(' '));
  }
  try {
    const seen = [],
      heard = [],
      archive = new Archive({ url: '', token: '' }),
      brain = gossip(seen);
    const r = new Room({ code: 'ABCD', title: 'GPU', times, address: 'h', brainFor: () => brain });
    r.record = archive.open({ kind: 'room', title: 'GPU', times, names: () => ({}), model: () => 'm' });
    const host = r.who(r.host),
      a = r.who(r.join('Ada', '1')),
      b = r.who(r.join('Ben', '2'));
    for (const who of [host, b]) r.listen(who, e => heard.push(structuredClone(e)));
    const failed = [];
    const act = (who, x) => r.act(who, x).catch(e => failed.push(e.message));
    for (const text of [SECRET, SECRET]) await act(a, { do: 'read', text });
    await act(a, { do: 'confirm', usable: [1, 2, 3], full: 'consecutive' });
    await act(b, { do: 'read', text: 'slots 2 to 5 please' });
    await act(b, { do: 'confirm', usable: [2, 3, 4, 5], full: 'any' });
    for (const [who, x] of [
      [host, { do: 'start' }],
      [host, { do: 'outage', slot: 2 }],
      [a, { do: 'read', text: SECRET }],
      [a, { do: 'confirm', usable: [1, 3], full: 'any' }],
      [a, { do: 'counter', slots: [3] }],
      [a, { do: 'plead', text: 'More' }],
      [a, { do: 'away' }],
      [b, { do: 'rate', fair: true }],
      [b, { do: 'nonsense' }],
      [a, { do: 'outage', slot: 1 }],
    ])
      await act(who, x);
    const all = JSON.stringify([heard, seen, failed, await archive.list(), printed]);
    assert.ok(heard.length > 20);
    const at = all.search(HINTS);
    assert.equal(at < 0 ? '' : all.slice(Math.max(0, at - 200), at + 60), '');
  } finally {
    Object.assign(console, real);
  }
});

test('privacy: an explanation never claims to know why a group needs its slots', async () => {
  const r = await demo([{ do: 'outage', slot: 4 }, { do: 'corrupt' }, { do: 'away', id: 'cobalt' }]);
  for (const e of r.log.filter(e => e.type === 'deal'))
    assert.ok(
      !/checkpoint|corrupt|licen|operator|exam|pause|in a row|consecutive/i.test(
        JSON.stringify([e.text, e.whys, e.because]),
      ),
    );
  assert.ok(NOTES.borealCorrupt.includes('checkpoint'));
});

// ---------- deputies ----------
const offline = id => ({ do: 'main', id });
test('deputy: the main agent drops out and the schedule does not move', async () => {
  for (const g of GROUPS) {
    const r = await demo([{ do: 'outage', slot: 4 }, offline(g.id)]);
    assert.deepEqual(r.deal, { atlas: [1, 2], boreal: [3, 5], cobalt: [6] });
    assert.equal(r.game.desk.away.length, 0);
  }
});

test('deputy: it answers for the group, reaches the same deals, and hands over what it did', async () => {
  const r = await demo([
    offline('boreal'),
    { do: 'outage', slot: 4 },
    offline('boreal'),
    { do: 'corrupt' },
    { do: 'audit' },
  ]);
  assert.deepEqual(r.deal, { atlas: [1], boreal: [2, 3], cobalt: [5, 6] });
  assert.ok(r.log.some(e => e.type === 'answer' && e.from === 'boreal' && e.deputy));
  assert.match(
    r.log.filter(e => e.type === 'handover').at(-1).text,
    /While you were away I said yes to slots 3 and 5, then accepted slots 3 and 5.*We have slots 3 and 5/,
  );
  assert.equal(r.log.find(e => e.type === 'audit').ok, true, 'the audit covers the deputy');
  assert.equal(r.log.filter(e => e.type === 'error').length, 0);
});

test('deputy: it uses no AI, cannot read a new note, and leaves it for the main agent', async () => {
  const calls = [],
    brain = {
      ...scriptedBrain,
      scripted: false,
      live: true,
      readNote: async (n, t) => {
        calls.push(n);
        return scriptedBrain.readNote(n, t);
      },
      speak: async n => {
        calls.push(n);
        return {};
      },
    };
  const go = [{ do: 'outage', slot: 4 }, offline('boreal')],
    r = await demo(go, brain);
  calls.length = 0;
  await r.game.act({ do: 'corrupt' });
  await r.game.act({ do: 'outage', slot: 6 });
  assert.ok(!calls.includes('Boreal'));
  assert.deepEqual(r.game.view().waiting, ['boreal']);
  await r.game.act({ do: 'outage', slot: 6 });
  await r.game.act(offline('boreal'));
  assert.ok(calls.includes('Boreal'), 'the main agent reads it on return');
  assert.deepEqual(r.game.desk.deal, { atlas: [1], boreal: [2, 3], cobalt: [5, 6] });
  assert.deepEqual(r.game.view().waiting, []);
});

test('deputy: it steps in by itself when the AI cannot read a note', async () => {
  let up = false;
  const brain = {
    ...scriptedBrain,
    scripted: false,
    live: true,
    readNote: async () => {
      if (!up) throw new Error('503');
      return { usable: [5, 6], full: 'any' };
    },
  };
  const r = await demo([{ do: 'note', id: 'cobalt', text: 'After lunch only, whatever works' }], brain);
  assert.deepEqual(r.game.view().covering, ['cobalt']);
  assert.deepEqual(r.game.desk.deal.cobalt, [5, 6]);
  up = true;
  await r.game.act(offline('cobalt'));
  assert.deepEqual([r.game.view().covering, r.game.view().waiting], [[], []]);
});

test('deputy: it cannot bargain or give slots away', async () => {
  const r = await demo([
    { do: 'outage', slot: 4 },
    offline('cobalt'),
    { do: 'counter', id: 'cobalt', slots: [5, 6] },
    { do: 'plead', id: 'cobalt', text: 'More' },
  ]);
  assert.equal(r.log.filter(e => e.type === 'error' && /not bargain/.test(e.text)).length, 2);
  assert.deepEqual(r.deal.cobalt, [6]);
});

test('deputy: if the whole group is out, its unstarted slots are shared, and returned later', async () => {
  const out = [{ do: 'outage', slot: 4 }, offline('atlas'), { do: 'away', id: 'atlas' }];
  assert.deepEqual((await demo(out)).deal, { atlas: [1], boreal: [2, 3], cobalt: [5, 6] });
  const back = await demo([...out, offline('atlas')]);
  assert.deepEqual(back.deal, { atlas: [1, 2], boreal: [3, 5], cobalt: [6] });
  assert.deepEqual(back.game.view().covering, []);
});

test('deputy: nothing it says gives the note away, even with a leaky AI', async () => {
  const seen = [],
    { log } = await demo(
      [
        { do: 'note', id: 'atlas', text: SECRET },
        offline('atlas'),
        { do: 'outage', slot: 4 },
        { do: 'outage', slot: 2 },
        offline('atlas'),
      ],
      gossip(seen),
    );
  assert.ok(log.some(e => e.type === 'handover'));
  assert.ok(!HINTS.test(JSON.stringify([seen, log.filter(e => e.type !== 'state')])));
});

// ---------- clear messages ----------
test('a change that moves nothing says so, without giving the reason away', async () => {
  const r = await demo([{ do: 'corrupt' }]),
    deal = r.log.filter(e => e.type === 'deal').at(-1),
    hint = r.log.filter(e => e.type === 'news').at(-1);
  assert.match(deal.text, /Nothing had to move/);
  assert.match(hint.text, /Take slot 4 offline/);
  assert.ok(!/in a row|checkpoint|corrupt|consecutive/i.test(JSON.stringify(r.log.filter(e => e.type !== 'state'))));
  const both = await demo([{ do: 'outage', slot: 4 }, { do: 'corrupt' }]);
  assert.ok(!both.log.some(e => /Nothing had to move|No slot is lost/.test(e.text || '')));
});

test('opening the sealed notes before any question does not boast about zero answers', async () => {
  const text = async a => (await demo([...a, { do: 'audit' }])).log.find(e => e.type === 'audit').text;
  assert.match(await text([]), /No questions have been asked yet/);
  assert.match(await text([{ do: 'outage', slot: 4 }]), /true\.$/);
});

test('a group that agreed to a swap is told that, and not that lots decided', async () => {
  const { d, said } = lab({ a: any(1, 2, 3), b: any(1, 2, 3) });
  await d.open();
  await d.settle('x');
  const low = d.results.a === FULL ? 'b' : 'a',
    high = low === 'a' ? 'b' : 'a',
    r = await d.counter(low, [...d.deal[high]]);
  await d.counter(low, r.want, [high]);
  const whys = () => said.filter(e => e.type === 'deal').at(-1).whys[high];
  assert.match(whys(), new RegExp(`^${high.toUpperCase()} agreed to ${low.toUpperCase()}'s swap`));
  assert.ok(!/by lot|Rule/.test(whys()));
  d.broken = [6];
  await d.settle('later');
  assert.match(whys(), /agreed to/, 'still true after an unrelated change');
});
