// The lab's public rules, straight from the brief. Nothing private lives here.
export const SLOTS = [1, 2, 3, 4, 5, 6];
export const NONE = 0,
  LIMITED = 1,
  FULL = 2;
export const RESULT_NAME = ['no result', 'limited', 'full'];

export const GROUPS = [
  { id: 'atlas', name: 'Atlas', shortfalls: 1, booked: [1, 2] },
  { id: 'boreal', name: 'Boreal', shortfalls: 2, booked: [3, 4] },
  { id: 'cobalt', name: 'Cobalt', shortfalls: 0, booked: [5, 6] },
];

// Lab fairness, in strict order: groups with any result, groups with a full
// result, then the past shortfalls of the groups that got full results.
export function score(results, groups) {
  let any = 0,
    full = 0,
    owed = 0;
  groups.forEach((g, i) => {
    if (results[i] > NONE) any++;
    if (results[i] === FULL) {
      full++;
      owed += g.shortfalls;
    }
  });
  return [any, full, owed];
}

export function compare(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

// One eligible slot gives a limited result. Two give a full one, if the group
// can use that particular pair.
export function resultFor(terms, slots) {
  const ok = slots.filter(s => terms.usable.includes(s)).sort((a, b) => a - b);
  if (!ok.length) return NONE;
  if (terms.full === 'never' || ok.length < 2) return LIMITED;
  if (terms.full === 'any') return FULL;
  return ok.some((s, i) => ok[i + 1] === s + 1) ? FULL : LIMITED;
}

// The bouncer's last check before a deal is published. It looks only at the
// finished deal, so a bug or a bad idea upstream still cannot get through.
export function checkDeal(deal, { now, broken, used }) {
  const problems = [],
    seen = {};
  for (const [id, slots] of Object.entries(deal))
    for (const s of slots) {
      if (seen[s]) problems.push(`slot ${s} is booked twice`);
      seen[s] = id;
      if (!SLOTS.includes(s)) problems.push(`slot ${s} does not exist`);
      if (s >= now && broken.includes(s)) problems.push(`slot ${s} is out of service`);
      if (s < now && used[s] !== id) problems.push(`slot ${s} already happened`);
    }
  for (const [s, id] of Object.entries(used)) if (seen[s] !== id) problems.push(`slot ${s} was rewritten`);
  return problems;
}
