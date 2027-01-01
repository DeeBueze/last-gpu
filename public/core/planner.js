// Layer 1: the planner. Ordinary code, no AI. It tries every possible way to
// share the open slots and ranks them by the lab's fairness rules.
//
// It is hopeful on purpose: where a group's answer is unknown, it assumes the
// best. So when the top schedule no longer depends on any unknown answer, no
// other schedule can beat it, and we can stop asking questions.
import { SLOTS, FULL, score, compare } from './rules.js';

function choices(open, kept, record, locked) {
  const sets = locked ? [[]] : [[], ...open.map(s => [s]), ...open.flatMap((a, i) => open.slice(i + 1).map(b => [a, b]))];
  return sets
    .map(extra => ({ extra, slots: [...kept, ...extra].sort((a, b) => a - b) }))
    .map(c => ({ ...c, ...record.outlook(c.slots) }))
    // Never hand out a slot that cannot improve the result.
    .filter(c => c.extra.every(s => record.outlook(c.slots.filter(x => x !== s)).hi < c.hi));
}

// situation: { groups, records, current, now, broken, used, away }
// insist: a group that must get a full run, used to explain why it did not.
export function plan({ groups, records, current, now, broken, used, away }, insist) {
  const open = SLOTS.filter(s => s >= now && !broken.includes(s));
  const options = groups.map(g => {
    const kept = Object.keys(used).map(Number).filter(s => used[s] === g.id);
    const mine = (current[g.id] || []).filter(s => s >= now);
    return choices(open, kept, records[g.id], away.includes(g.id)).map(c => ({
      ...c,
      moved: c.extra.filter(s => !mine.includes(s)).length + mine.filter(s => !c.extra.includes(s)).length,
      // How far the new slots sit from the old ones: a small, familiar change first.
      drift: c.extra.reduce((d, s) => d + (mine.length ? Math.min(...mine.map(m => Math.abs(m - s))) : 0), 0),
    }));
  });

  let best = null;
  const walk = (i, taken, picks) => {
    if (i === groups.length) {
      const rank = [
        ...score(picks.map(p => p.hi), groups),               // the lab's three rules
        -picks.filter(p => p.lo < p.hi).length,               // then ask as little as possible
        -picks.reduce((n, p) => n + p.moved, 0),              // then disturb as little as possible
        -picks.reduce((n, p) => n + p.drift, 0),
      ];
      if (!best || compare(rank, best.rank) > 0) best = { rank, picks };
      return;
    }
    for (const c of options[i]) if (!c.extra.some(s => taken.includes(s))) walk(i + 1, [...taken, ...c.extra], [...picks, c]);
  };
  if (insist) {
    const i = groups.findIndex(g => g.id === insist);
    options[i] = options[i].filter(c => c.hi === FULL);
  }
  walk(0, [], []);
  if (!best) return null;

  const deal = {}, results = {}, questions = [];
  groups.forEach((g, i) => {
    const p = best.picks[i];
    deal[g.id] = p.slots; results[g.id] = p.hi;
    if (p.ask) questions.push({ id: g.id, slots: p.ask });
  });
  return { deal, results, questions, score: best.rank.slice(0, 3) };
}
