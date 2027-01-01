// The privacy guard sits at each agent's own door. It reads every sentence an
// agent is about to say and stops it if it gives away the private note.
const PUBLIC = new Set(`slot slots full limited result results run runs group groups demo demos tomorrow works work
working accept accepted reject offer offers deal schedule booking booked need needs want with that this from have
would could will give gives giving gets getting some only both each them they their there here when then than what which
your yours ours one two three into also just even more less most very fine good thanks thank please still
atlas boreal cobalt hour hours share shared sharing able for and the can cannot not our are was has any but`.split(/\s+/));

const GIVEAWAYS = /\b(consecutive|back[- ]to[- ]back|in a row|uninterrupted|one go|checkpoints?|resum\w+|paus\w+|corrupt\w*|interrupt\w*|deadline|adjacent|contiguous|continuous\w*|window|between slots)\b/i;

export function leaks(text, note, allowedSlots) {
  const found = [];
  const told = text.match(GIVEAWAYS); if (told) found.push(told[0]);
  const secret = new Set((note.toLowerCase().match(/[a-z]{4,}/g) || []).filter(w => !PUBLIC.has(w)));
  for (const w of text.toLowerCase().match(/[a-z]{4,}/g) || []) if (secret.has(w)) found.push(w);
  for (const n of text.match(/\d+/g) || []) if (!allowedSlots.includes(Number(n))) found.push(n);
  return [...new Set(found)];
}
