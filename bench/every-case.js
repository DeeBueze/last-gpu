// Tries EVERY case of a stated kind, not a random sample, and checks that the
// coordinator, which sees only yes/no answers, reaches the same fairness score
// as a planner that can see every private need.
// Usage: npm run every-case
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { cpus } from 'node:os';
import { writeFileSync } from 'node:fs';
import { GROUPS, SLOTS, FULL, LIMITED, resultFor, score, checkDeal } from '../public/core/rules.js';
import { Coordinator } from '../public/core/coordinator.js';
import { KEYS, openBook } from '../public/core/record.js';
import { plan } from '../public/core/planner.js';

// Every possible private need: which slots work (63 choices) and what a full
// result takes (3). Needs that answer all 21 questions the same are one need.
const table = t => KEYS.map(k => resultFor(t, k)).join('');
const needs = [
  ...new Map(
    Array.from({ length: 63 }, (_, i) => SLOTS.filter(s => ((i + 1) >> (s - 1)) & 1))
      .flatMap(usable => ['any', 'consecutive', 'never'].map(full => ({ usable, full })))
      .map(t => [table(t), t]),
  ).values(),
];
const fits = booked => needs.filter(t => resultFor(t, booked) === FULL);

const quiet = { explain: async (_, p) => p, sortPlea: async () => ({ kind: 'wants_more' }) };
function desk(groups, terms, fresh) {
  return new Coordinator({
    groups,
    voice: quiet,
    emit() {},
    fresh,
    lines: Object.fromEntries(
      groups.map(g => [
        g.id,
        {
          opening: async () => {
            const t = terms[g.id],
              p = KEYS.find(k => k.length === 2 && resultFor(t, k) === FULL);
            return { slots: p || [t.usable[0]] };
          },
          ask: async s => ({ yes: resultFor(terms[g.id], s) >= (s.length === 2 ? FULL : LIMITED) }),
          vote: async (s, r) => ({ ok: resultFor(terms[g.id], s) >= r }),
        },
      ]),
    ),
  });
}
const books = new Map(needs.map(t => [table(t), openBook(t, resultFor)]));
function check(d, terms, out) {
  const ideal = plan({
    ...d,
    current: d.deal,
    records: Object.fromEntries(d.groups.map(g => [g.id, books.get(table(terms[g.id]))])),
  }).score;
  const got = score(
    d.groups.map(g => resultFor(terms[g.id], d.deal[g.id])),
    d.groups,
  );
  out.cases++;
  if (String(ideal) !== String(got)) out.worse++;
  if (checkDeal(d.deal, d.lookup()).length) out.invalid++;
  if (d.questions > out.mostQuestions) out.mostQuestions = d.questions;
}

const PARTS = {
  // The brief's lab: its bookings, its shortfalls, slot 1 already used.
  async outages(first, out) {
    const [A, B, C] = GROUPS.map(g => fits(g.booked));
    if (!A[first]) return;
    for (const b of B)
      for (const c of C)
        for (let m = 1; m < 32; m++) {
          const terms = { atlas: A[first], boreal: b, cobalt: c },
            d = desk(GROUPS, terms);
          d.broken = [2, 3, 4, 5, 6].filter((_, i) => (m >> i) & 1);
          await d.settle('x');
          check(d, terms, out);
        }
  },
  // The brief's own needs and its outage, then any two changes of need, one
  // after the other, by any groups, to anything at all.
  async changes(first, out) {
    const brief = {
      atlas: { usable: [1, 2, 3], full: 'consecutive' },
      boreal: { usable: [2, 3, 4, 5], full: 'any' },
      cobalt: { usable: [4, 5, 6], full: 'consecutive' },
    };
    for (const g of GROUPS)
      for (const h of GROUPS)
        for (const t of needs) {
          const terms = { ...brief },
            d = desk(GROUPS, terms);
          d.broken = [4];
          await d.settle('x');
          terms[g.id] = needs[first];
          d.changed(g.id, {});
          await d.settle('y');
          check(d, terms, out);
          terms[h.id] = t;
          d.changed(h.id, {});
          await d.settle('z');
          check(d, terms, out);
        }
  },
  // A new live room: an empty calendar, no past shortfalls, and every possible
  // set of three needs, taken in one order.
  async rooms(first, out) {
    const groups = ['a', 'b', 'c'].map(id => ({ id, name: id, shortfalls: 0, booked: [] }));
    for (let j = first; j < needs.length; j++)
      for (let k = j; k < needs.length; k++) {
        const terms = { a: needs[first], b: needs[j], c: needs[k] },
          d = desk(groups, terms, true);
        await d.open();
        await d.settle('x');
        check(d, terms, out);
      }
  },
};

if (!isMainThread) {
  parentPort.on('message', async ({ part, first }) => {
    const out = { cases: 0, worse: 0, invalid: 0, mostQuestions: 0 };
    await PARTS[part](first, out);
    parentPort.postMessage({ part, out });
  });
} else if (process.argv[1].endsWith('every-case.js')) {
  const began = Date.now(),
    total = { needs: needs.length },
    jobs = Object.keys(PARTS).flatMap(part => needs.map((_, first) => ({ part, first })));
  await Promise.all(
    cpus().map(
      () =>
        new Promise((done, fail) => {
          const w = new Worker(new URL(import.meta.url)),
            next = () => {
              const j = jobs.shift();
              if (j) w.postMessage(j);
              else {
                w.terminate();
                done();
              }
            };
          w.on('error', fail);
          w.on('message', ({ part, out }) => {
            const t = (total[part] ||= { cases: 0, worse: 0, invalid: 0, mostQuestions: 0 });
            for (const k of ['cases', 'worse', 'invalid']) t[k] += out[k];
            t.mostQuestions = Math.max(t.mostQuestions, out.mostQuestions);
            next();
          });
          next();
        }),
    ),
  );
  console.log(JSON.stringify(total, null, 1), `\n${Math.round((Date.now() - began) / 1000)} seconds`);
  writeFileSync(new URL('../public/every-case.json', import.meta.url), JSON.stringify(total, null, 1));
}
export { needs, fits, desk, check, PARTS };
