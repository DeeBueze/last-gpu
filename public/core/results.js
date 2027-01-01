// Turns a conversation into plain results: who got what, what changed, and why.
// Everything here is worked out from the deals themselves, never from AI wording.
import { RESULT_NAME } from './rules.js';

const and = a => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
const same = (a, b) => String(a) === String(b);
export const slotWords = a => (a.length ? `slot${a.length > 1 ? 's' : ''} ${and(a)}` : 'no slot');

// Slots 1 and 2 at 09:00 to 10:00 and 10:00 to 11:00 read as "09:00 to 11:00".
export function clock(slots, times) {
  if (!times?.length || !slots.length) return '';
  const parts = [];
  for (const s of slots) {
    const [from, to] = String(times[s - 1] || '').split(' to ');
    if (!to) return '';
    if (parts.at(-1)?.next === s) Object.assign(parts.at(-1), { to, next: s + 1 });
    else parts.push({ from, to, next: s + 1 });
  }
  return and(parts.map(p => `${p.from} to ${p.to}`));
}
const where = (slots, times) =>
  slots.length ? (times?.length ? `${clock(slots, times)} (${slotWords(slots)})` : slotWords(slots)) : 'no slot';

export const OUTCOME = ['Nothing this round', 'Limited result: one slot', 'Full result: both slots it needed'];

// Sessions saved before the reason had its own field keep it inside the text.
function reasonIn(text, names) {
  const at = [' No full run is possible for ', ' A full run for ', ...names.map(n => ` ${n} was level with `)]
    .map(p => text.indexOf(p))
    .filter(i => i >= 0);
  return at.length ? text.slice(Math.min(...at)).trim() : '';
}

export function steps(events, names, times) {
  const out = [],
    nameOf = id => names[id] || 'A group that left';
  let round = 1,
    cause = '',
    votes = {},
    last = null;
  for (const e of events) {
    const text = e.text || '',
      start = e.type === 'news' && text.match(/^Round (\d+) starts/);
    if (start) {
      round = +start[1];
      last = null;
      cause = 'The round started.';
    } else if (e.type === 'news' && !/now locked\.$|passed unused\.$|^Round \d+ is over/.test(text)) cause = text;
    else if (e.type === 'withdraw') cause = `${nameOf(e.from)} said its needs had changed.`;
    else if (e.type === 'counter') cause = `${nameOf(e.from)} made a counteroffer: "${text}"`;
    else if (e.type === 'sorted' && / proposes .* instead\./.test(text))
      cause = text.match(/^.* proposes .* instead\./)[0];
    else if (e.type === 'propose') votes = {};
    else if (e.type === 'vote') votes[e.from] = /\bfull\b/.test(text) ? 2 : /\blimited\b/.test(text) ? 1 : 0;
    if (e.type !== 'deal' || !e.deal) continue;
    const rows = Object.entries(e.deal)
      .map(([id, slots]) => ({
        id,
        name: nameOf(id),
        slots,
        clock: clock(slots, times),
        result: slots.length ? (e.results?.[id] ?? votes[id] ?? 0) : 0,
      }))
      .sort((a, b) => (a.slots[0] ?? 9) - (b.slots[0] ?? 9));
    for (const r of rows) r.why = e.whys?.[r.id] || '';
    const changes = last
      ? rows
          .filter(r => !same(r.slots, last[r.id] || []))
          .map(r => {
            const was = last[r.id] || [];
            return !r.slots.length
              ? `${r.name} no longer has ${where(was, times)}.`
              : !was.length
                ? `${r.name} now has ${where(r.slots, times)}.`
                : `${r.name} went from ${where(was, times)} to ${where(r.slots, times)}.`;
          })
      : [];
    if (last && !changes.length) changes.push('Nobody had to move.');
    out.push({
      round,
      cause,
      rows,
      changes,
      tried: e.tried,
      why: (e.because ?? reasonIn(text, Object.values(names))).trim(),
    });
    last = e.deal;
  }
  return out;
}

// The same thing as text, for copying into a message or a document.
export const asText = list =>
  list
    .map(s =>
      [
        `Round ${s.round}. ${s.cause}`,
        ...s.rows.map(
          r =>
            `- ${r.name}: ${r.slots.length ? `${r.clock ? `${r.clock}, ` : ''}${slotWords(r.slots)}. ` : ''}${OUTCOME[r.result]}.`,
        ),
        ...s.changes,
        s.why && `Why: ${s.why}`,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n');

// ---------- checking the AI's announcement ----------
const WORD = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const DEMO = ['Atlas', 'Boreal', 'Cobalt'];
const find = (text, name) =>
  [
    ...text.matchAll(
      new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu'),
    ),
  ].map(m => ({ name, at: m.index, end: m.index + m[0].length }));

// AI likes to add friendly filler, and filler is where made-up facts appear.
// Keep only the sentences that are about a group or a numbered slot.
export const onPoint = (text, rows) =>
  text
    .split(/(?<=[.!?])\s+/)
    .filter(s => /\bslots?\s+\d/i.test(s) || rows.some(r => find(s, r.name).length))
    .join(' ');

// True only if the text gives every group its exact slots and names nobody
// else. When unsure it says no, and the plain summary is used instead.
export function announcementIsRight(text, rows, broken) {
  const all = rows.flatMap(r => find(text, r.name)),
    spots = all
      .filter(a => !all.some(b => b !== a && b.at <= a.at && b.end >= a.end && b.end - b.at > a.end - a.at))
      .sort((a, b) => a.at - b.at);
  if (DEMO.some(n => !rows.some(r => r.name.toLowerCase().includes(n.toLowerCase())) && find(text, n).length))
    return false;
  // Names may contain numbers or words like "full", so take them out first.
  let bare = text;
  for (const s of spots) bare = bare.slice(0, s.at) + '_'.repeat(s.end - s.at) + bare.slice(s.end);
  const told = new Set();
  for (const m of bare.matchAll(
    /\bslots?\s+((?:[1-9]\d*|one|two|three|four|five|six)\b(?:(?:\s*,\s*and\s+|\s*(?:,|&|\+|-|–)\s*|\s+(?:and|to|through)\s+)(?:slots?\s+)?(?:[1-9]\d*|one|two|three|four|five|six)\b)*)/gi,
  )) {
    if (/-|–|\bto\b|through/i.test(m[1])) return false;
    const slots = [
      ...new Set(
        m[1]
          .toLowerCase()
          .match(/\d+|one|two|three|four|five|six/g)
          .map(w => WORD[w] || +w),
      ),
    ].sort((a, b) => a - b);
    const from = bare.lastIndexOf('.', m.index) + 1,
      stop = bare.indexOf('.', m.index),
      sentence = bare.slice(from, stop < 0 ? undefined : stop);
    if (
      slots.every(s => broken.includes(s)) &&
      /\b(out|lost|service|unavailable|offline|broken|down)\b/i.test(sentence)
    )
      continue;
    const owner = rows.find(r => r.name === spots.filter(s => s.at < m.index).at(-1)?.name);
    if (!owner || !same(owner.slots, slots)) return false;
    told.add(owner.name);
  }
  if (rows.some(r => r.slots.length && !told.has(r.name))) return false;
  // "Full" and "limited" must be right too, where a sentence is about one group.
  let at = 0;
  for (const sentence of bare.split(/(?<=[.!?])\s/)) {
    const here = [...new Set(spots.filter(s => s.at >= at && s.at < at + sentence.length + 1).map(s => s.name))];
    at += sentence.length + 1;
    const r = here.length === 1 && rows.find(r => r.name === here[0]);
    if (r && ((/\bfull\b/i.test(sentence) && r.result !== 2) || (/\blimited\b/i.test(sentence) && r.result !== 1)))
      return false;
  }
  return true;
}

export const plainSheet = rows =>
  rows
    .map(
      r =>
        `${r.name} ${r.slots.length ? `has ${slotWords(r.slots)}, a ${RESULT_NAME[r.result]} result` : 'has no slot'}.`,
    )
    .join(' ');
