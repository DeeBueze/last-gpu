// Measures the coordinator on random labs, without any AI, so anyone can rerun
// it and get the same numbers. Usage: npm run bench [number of labs]
import { writeFileSync } from 'node:fs';
import { SLOTS, FULL, LIMITED, resultFor, score, compare, checkDeal } from '../public/core/rules.js';
import { Coordinator } from '../public/core/coordinator.js';
import { openBook } from '../public/core/record.js';
import { plan } from '../public/core/planner.js';

let seed = 2027;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const pick = l => l[Math.floor(rnd() * l.length)];
const shuffle = l =>
  l
    .map(x => [rnd(), x])
    .sort((a, b) => a[0] - b[0])
    .map(x => x[1]);

function randomTerms(mustHave) {
  for (;;) {
    const t = { usable: SLOTS.filter(() => rnd() < 0.55), full: rnd() < 0.5 ? 'any' : 'consecutive' };
    if (t.usable.length && (!mustHave || resultFor(t, mustHave) === FULL)) return t;
  }
}

function lab() {
  const pairs = shuffle([
    [1, 2],
    [3, 4],
    [5, 6],
  ]);
  const groups = ['a', 'b', 'c'].map((id, i) => ({
    id,
    name: id.toUpperCase(),
    shortfalls: Math.floor(rnd() * 4),
    booked: pairs[i],
  }));
  return { groups, terms: Object.fromEntries(groups.map(g => [g.id, randomTerms(g.booked)])) };
}

const quiet = { explain: async (_, p) => p, sortPlea: async () => ({ kind: 'wants_more' }) };
const desk = (groups, terms) =>
  new Coordinator({
    groups,
    voice: quiet,
    emit: () => {},
    lines: Object.fromEntries(
      groups.map(g => [
        g.id,
        {
          ask: async s => ({ yes: resultFor(terms[g.id], s) >= (s.length === 2 ? FULL : LIMITED) }),
          vote: async (s, r) => ({ ok: resultFor(terms[g.id], s) >= r }),
        },
      ]),
    ),
  });
const actual = (d, terms, deal = d.deal) =>
  score(
    d.groups.map(g => resultFor(terms[g.id], deal[g.id])),
    d.groups,
  );
const idealPlan = (d, terms) =>
  plan({
    ...d,
    current: d.deal,
    records: Object.fromEntries(d.groups.map(g => [g.id, openBook(terms[g.id], resultFor)])),
  });

// Baseline 1: cross out lost slots and change nothing else.
const crossOut = (d, before) =>
  Object.fromEntries(
    d.groups.map(g => [
      g.id,
      before[g.id].filter(s => d.used[s] === g.id || (s >= d.now && !d.broken.includes(s) && !d.away.includes(g.id))),
    ]),
  );
// Baseline 2: first come, first served. Each group in turn grabs its own best.
function firstCome(d, terms) {
  const free = new Set(SLOTS.filter(s => s >= d.now && !d.broken.includes(s))),
    deal = {};
  for (const g of shuffle(d.groups)) {
    const kept = Object.keys(d.used)
        .map(Number)
        .filter(s => d.used[s] === g.id),
      open = d.away.includes(g.id) ? [] : [...free];
    const sets = [[], ...open.map(s => [s]), ...open.flatMap((a, i) => open.slice(i + 1).map(b => [a, b]))];
    const best = sets.reduce(
      (b, s) => (resultFor(terms[g.id], [...kept, ...s]) > resultFor(terms[g.id], [...kept, ...b]) ? s : b),
      [],
    );
    best.forEach(s => free.delete(s));
    deal[g.id] = [...kept, ...best];
  }
  return deal;
}

const N = Number(process.argv[2]) || 1000;
const tally = () => ({ ideal: 0, any: 0, full: 0, owed: 0 });
const T = { ours: tally(), crossOut: tally(), firstCome: tally(), perfect: tally() };
let rounds = 0,
  questions = 0,
  learned = 0,
  unsafe = 0,
  zero = 0;
const note = (k, s, best) => {
  T[k].ideal += compare(s, best) === 0;
  T[k].any += s[0];
  T[k].full += s[1];
  T[k].owed += s[2];
};

for (let n = 0; n < N; n++) {
  const { groups, terms } = lab(),
    d = desk(groups, terms);
  // Each lab gets three shocks: a dead slot, a changed need, an offline group.
  for (const shock of ['outage', 'change', 'away']) {
    const before = structuredClone(d.deal),
      q0 = d.questions;
    if (shock === 'outage') d.broken = [pick([2, 3, 4, 5, 6])];
    if (shock === 'away') d.away = [pick(groups).id];
    if (shock === 'change') {
      const g = pick(groups);
      terms[g.id] = randomTerms();
      const held = d.deal[g.id].length && d.deal[g.id].length < 3 ? d.deal[g.id] : null;
      d.changed(g.id, { held, yes: held && resultFor(terms[g.id], held) >= (held.length === 2 ? FULL : LIMITED) });
    }
    const best = idealPlan(d, terms).score,
      lazy = crossOut(d, before),
      fcfs = firstCome(d, terms);
    await d.settle(shock);
    rounds++;
    questions += d.questions - q0;
    zero += d.questions === q0;
    unsafe += checkDeal(d.deal, d.lookup()).length > 0;
    note('ours', actual(d, terms), best);
    note('perfect', best, best);
    note('crossOut', actual(d, terms, lazy), best);
    note('firstCome', actual(d, terms, fcfs), best);
  }
  learned += d.learned();
}

// Does lying pay? For each lab, try every possible false story one group could
// tell (every set of usable slots, with either full-run rule).
const lies = [];
for (let m = 1; m < 64; m++)
  for (const full of ['any', 'consecutive', 'never'])
    lies.push({ usable: SLOTS.filter(s => (m >> (s - 1)) & 1), full });
const L = Math.min(N, 200);
let groupsTried = 0,
  paid = 0,
  storiesTried = 0,
  storiesPaid = 0,
  fakeChange = 0;
for (let n = 0; n < L; n++) {
  const { groups, terms } = lab(),
    d = desk(groups, terms);
  d.broken = [pick([2, 3, 4, 5, 6])];
  const honest = idealPlan(d, terms).deal;
  for (const g of groups) {
    const fair = resultFor(terms[g.id], honest[g.id]);
    let any = false,
      fake = false;
    groupsTried++;
    for (const lie of lies) {
      const got = resultFor(terms[g.id], idealPlan(d, { ...terms, [g.id]: lie }).deal[g.id]);
      if (got > fair) fake = true;
      // Without declaring a change, a story may not contradict the public booking.
      if (resultFor(lie, g.booked) !== FULL) continue;
      storiesTried++;
      if (got > fair) {
        any = true;
        storiesPaid++;
      }
    }
    paid += any;
    fakeChange += fake;
  }
}

const pct = (a, b) => Math.round((1000 * a) / b) / 10;
const row = t => ({
  matchesIdeal: pct(t.ideal, rounds),
  groupsServed: +(t.any / rounds).toFixed(2),
  fullResults: +(t.full / rounds).toFixed(2),
  shortfallsRepaid: +(t.owed / rounds).toFixed(2),
});
const out = {
  labs: N,
  rounds,
  rows: { perfect: row(T.perfect), ours: row(T.ours), firstCome: row(T.firstCome), crossOut: row(T.crossOut) },
  invalidDeals: unsafe,
  questionsPerRound: +(questions / rounds).toFixed(2),
  roundsWithNoQuestion: pct(zero, rounds),
  shareOfPrivateAnswersLearned: pct(learned, N * 63),
  lying: {
    labs: L,
    groupsTried,
    groupsWhoCouldGain: pct(paid, groupsTried),
    gainByFakingAChange: pct(fakeChange, groupsTried),
    storiesTried,
    storiesThatPaid: pct(storiesPaid, storiesTried),
  },
};
writeFileSync(new URL('../public/benchmark.json', import.meta.url), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
