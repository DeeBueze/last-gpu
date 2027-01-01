// The privacy guard sits at each agent's own door. It reads every sentence an
// agent is about to say, and if it finds a problem the agent uses a fixed plain
// sentence instead. There are two checks:
// - strangers: only words on a short approved list may pass. This is what stops
//   synonyms, examples and hints, because those need other words.
// - leaks: words and slot numbers from the private note itself. This one is
//   also how we count hints in the chat-only comparison.
export const APPROVED = new Set(
  `we us our you your it its this that these those is are was be been will would can could may must
have has had do does did not no yes ok a an the to of on in for from with by at as and or but so now here one two
slot slots full limited result run deal offer offers offering offered accept accepts accepted accepting agree agrees agreed
take takes taking withdraw withdraws withdrawing withdrawn instead use using give gives giving up back keep keeps keeping
longer earlier previous promise promised answer answers check checked again please thank thanks glad happy good great fine
sorry unfortunately unable cannot t s re ve ll d m something changed change side group team everyone propose proposes
suggest suggests like confirm confirms confirmed release releases releasing work works working ask relying before
need rely reject decline declines feel happily gladly welcome switch move moving new pair available share schedule booking`.split(
    /\s+/,
  ),
);
export function strangers(text, name) {
  const own = new Set(name.toLowerCase().match(/\p{L}+/gu) || []);
  return [...new Set((text.toLowerCase().match(/\p{L}+/gu) || []).filter(w => !APPROVED.has(w) && !own.has(w)))];
}

const PUBLIC = new Set(
  `slot slots full limited result results run runs group groups demo demos tomorrow works work
working accept accepted reject offer offers deal schedule booking booked need needs want with that this from have
would could will give gives giving gets getting some only both each them they their there here when then than what which
your yours ours one two three into also just even more less most very fine good thanks thank please still
atlas boreal cobalt hour hours share shared sharing able for and the can cannot not our are was has any but`.split(
    /\s+/,
  ),
);

const GIVEAWAYS =
  /\b(consecutive|back[- ]to[- ]back|in a row|uninterrupted|one go|checkpoints?|resum\w+|paus\w+|corrupt\w*|interrupt\w*|deadline|adjacent|contiguous|continuous\w*|window|between slots)\b/i;

export function leaks(text, note, allowedSlots) {
  const found = [];
  const told = text.match(GIVEAWAYS);
  if (told) found.push(told[0]);
  const secret = new Set((note.toLowerCase().match(/[a-z]{4,}/g) || []).filter(w => !PUBLIC.has(w)));
  for (const w of text.toLowerCase().match(/[a-z]{4,}/g) || []) if (secret.has(w)) found.push(w);
  for (const n of text.match(/\d+/g) || []) if (!allowedSlots.includes(Number(n))) found.push(n);
  return [...new Set(found)];
}
