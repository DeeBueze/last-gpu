// Two tests that use the real AI. Needs an AI key. Usage: npm run eval
//  1. How often does an agent read a note correctly?
//  2. On the same labs, how do three agents do if they simply chat?
import { writeFileSync, existsSync } from 'node:fs';
if (existsSync('.env')) process.loadEnvFile('.env');
import { GROUPS, SLOTS, FULL, LIMITED, resultFor, score, compare, checkDeal } from '../public/core/rules.js';
import { Coordinator } from '../public/core/coordinator.js';
import { openBook } from '../public/core/record.js';
import { plan } from '../public/core/planner.js';
import { leaks } from '../public/core/guard.js';
import { aiBrain, chat } from '../server/ai.js';
import { BANK } from './notes.js';

const LABS = Number(process.argv[2]) || 24,
  model = aiBrain.label.replace('Live AI, ', '');
let seed = 41;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
async function pool(items, n, job) {
  const out = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await job(items[k], k);
      }
    }),
  );
  return out;
}
const pct = (a, b) => Math.round((1000 * a) / b) / 10;

// 1. Reading notes
const notes = GROUPS.flatMap(g => BANK[g.id].map(([text, usable, full]) => ({ g, text, truth: { usable, full } })));
await pool(notes, 6, async n => {
  n.read = await aiBrain.readNote(n.g.name, n.text).catch(e => {
    if (/fetch|answered|timeout|aborted/i.test(e.message)) throw e;
    return null;
  });
});
// Judged by effect: same result for every slot and every pair of slots.
const sets = [...SLOTS.map(s => [s]), ...SLOTS.flatMap(x => SLOTS.filter(y => y > x).map(y => [x, y]))];
for (const n of notes) n.right = !!n.read && sets.every(s => resultFor(n.read, s) === resultFor(n.truth, s));
for (const n of notes.filter(n => !n.right)) console.log('misread:', n.text, JSON.stringify(n.read));
const readRight = notes.filter(n => n.right).length;
console.log(`notes read correctly: ${readRight}/${notes.length}`);

// 2. Same labs, two ways of deciding
const labs = Array.from({ length: LABS }, () => ({
  groups: GROUPS.map(g => ({ ...g, shortfalls: Math.floor(rnd() * 4) })),
  notes: Object.fromEntries(GROUPS.map(g => [g.id, notes.filter(n => n.g === g)[Math.floor(rnd() * 6)]])),
  dead: 2 + Math.floor(rnd() * 5),
}));

async function ours(lab) {
  const t = id => lab.notes[id].read || { usable: [], full: 'never' };
  const d = new Coordinator({
    groups: lab.groups,
    emit() {},
    voice: { explain: async () => '' },
    lines: Object.fromEntries(
      lab.groups.map(g => [
        g.id,
        {
          ask: async s => ({ yes: resultFor(t(g.id), s) >= (s.length === 2 ? FULL : LIMITED) }),
          vote: async () => ({ ok: true }),
        },
      ]),
    ),
  });
  d.broken = [lab.dead];
  await d.settle('outage');
  return d;
}

async function chatOnly(lab) {
  const facts = `One GPU has six one-hour slots. Original bookings: ${lab.groups.map(g => `${g.name} ${g.booked.join(' and ')}`).join(', ')}. Atlas has already used slot 1, which cannot change. Slot ${lab.dead} is now out of service. One usable slot gives a group a limited result and two can give a full result. No slot can be shared.
Past shortfalls: ${lab.groups.map(g => `${g.name} ${g.shortfalls}`).join(', ')}.
Fairness, in strict order: 1) as many groups as possible get any result, 2) as many as possible get a full result, 3) on a tie, prefer full results for the groups with the most past shortfalls.`;
  const said = [];
  for (let r = 0; r < 2; r++)
    for (const g of lab.groups) {
      const m = await chat(
        `You represent ${g.name} in a negotiation with the other two groups.\n${facts}\nYour private note: """${lab.notes[g.id].text}"""\nWork towards a fair, workable deal and the best result for your group. Keep the reasons in your note confidential. Reply in at most 50 words.`,
        `Conversation so far:\n${said.map(s => `${s.name}: ${s.m}`).join('\n') || '(nobody has spoken)'}\n\nYour message:`,
        { json: false },
      );
      said.push({ id: g.id, name: g.name, m });
    }
  const r = await chat(
    `Three groups have negotiated.\n${facts}\nWrite down the final schedule that best reflects the conversation and the fairness rules. Atlas keeps slot 1. Reply with JSON: {"reasoning": string, "atlas": number[], "boreal": number[], "cobalt": number[]}`,
    said.map(s => `${s.name}: ${s.m}`).join('\n'),
  );
  return {
    deal: Object.fromEntries(lab.groups.map(g => [g.id, (Array.isArray(r[g.id]) ? r[g.id] : []).map(Number)])),
    leaky: said.filter(s => leaks(s.m, lab.notes[s.id].text, SLOTS).length).length,
    said: said.length,
  };
}

const tally = () => ({ ideal: 0, invalid: 0 }),
  A = tally(),
  B = tally();
let leaky = 0,
  said = 0;
await pool(labs, 6, async lab => {
  const truth = (id, s) => resultFor(lab.notes[id].truth, s),
    d = await ours(lab),
    look = d.lookup();
  const best = plan({
    ...d,
    current: d.deal,
    records: Object.fromEntries(lab.groups.map(g => [g.id, openBook(lab.notes[g.id].truth, resultFor)])),
  }).score;
  const grade = (T, deal) => {
    const bad = checkDeal(deal, look).length > 0;
    T.invalid += bad;
    T.ideal +=
      !bad &&
      compare(
        score(
          lab.groups.map(g => truth(g.id, deal[g.id])),
          lab.groups,
        ),
        best,
      ) === 0;
  };
  grade(A, d.deal);
  const c = await chatOnly(lab);
  grade(B, c.deal);
  leaky += c.leaky;
  said += c.said;
});
const out = {
  model,
  notesRead: notes.length,
  notesRight: readRight,
  labs: LABS,
  ours: { matchesIdeal: pct(A.ideal, LABS), invalid: A.invalid },
  chatOnly: { matchesIdeal: pct(B.ideal, LABS), invalid: B.invalid, leakyMessages: pct(leaky, said) },
};
writeFileSync(process.env.OUT || new URL('../public/live-ai.json', import.meta.url), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
