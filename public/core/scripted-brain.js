// The stand-in used when there is no AI key or no internet. It reads simple
// notes by pattern matching and speaks in fixed sentences. The screen always
// says when this is in use. The live version is server/ai.js.
import { SLOTS } from './rules.js';

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

export function readByPattern(note) {
  const t = note
    .toLowerCase()
    .replace(/\bslots? (one|two|three|four|five|six)\b/g, (m, w) => m.replace(w, WORDS[w]))
    .replace(
      /\b(to|through|until|and|after|before|from|by) (one|two|three|four|five|six)\b(?! slots?)/g,
      (m, a, w) => `${a} ${WORDS[w]}`,
    );
  let usable = null,
    m;
  if ((m = t.match(/slots? ([1-6])\s*(?:to|-|–|through|until)\s*(?:slot )?([1-6])/)))
    usable = SLOTS.filter(s => s >= +m[1] && s <= +m[2]);
  else if ((m = t.match(/slots? ([1-6](?:\s*(?:,|and|or|,\s*and|,\s*or)\s*(?:slot )?[1-6])+)/)))
    usable = [...new Set(m[1].match(/[1-6]/g).map(Number))].sort();
  else {
    const from = t.match(/(?:from|starts? at|opens? at|not before|arrives? (?:for|at)|after) slot ([1-6])/),
      to = t.match(/(?:until|up to|by|leaves? after|ends? (?:with|after)|before) slot ([1-6])/);
    if (from || to) {
      const a = from ? +from[1] + (/^after/.test(from[0]) ? 1 : 0) : 1,
        b = to ? +to[1] - (/^before/.test(to[0]) ? 1 : 0) : 6;
      usable = SLOTS.filter(s => s >= a && s <= b);
    } else if ((m = t.match(/only (?:use |in |have )?slot ([1-6])/))) usable = [+m[1]];
  }
  if (!usable)
    throw new Error(
      'The stand-in reader could not tell which slots this note allows. Try wording like "slots 2 to 5", or connect the live AI.',
    );
  const joined =
    /(back[- ]to[- ]back|in a row|consecutive|can(?:'|no)?t (?:be )?(?:pause|interrupt|resume|stop)|cannot (?:be )?(?:pause|interrupt|resume)|in one go|unbroken|adjacent)/.test(
      t,
    );
  return { usable, full: joined ? 'consecutive' : 'any' };
}

export const scriptedBrain = {
  live: false,
  scripted: true,
  label: 'Stand-in script, no AI',
  async readNote(_, note) {
    return readByPattern(note);
  },
  async speak() {
    return {};
  }, // agents fall back to plain sentences
  async chooseOffer(_, { options }) {
    return options[0];
  },
  async explain(_, plain) {
    return plain;
  },
  async sortPlea({ text }) {
    const t = text.toLowerCase();
    if (/(changed|corrupt|broke|no longer|new problem|just found|failed)/.test(t)) return { kind: 'changed' };
    if (/(can'?t use|cannot use|unusable|won'?t work|doesn'?t work|does not work|impossible)/.test(t))
      return { kind: 'cannot_use' };
    const m =
      t.match(
        /(?:instead|could take|can take|would take|would accept|can accept|could accept|swap|settle for|happy with)[^.]*?slots? ([1-6])(?:\s*(?:,|and|\+)\s*(?:slot )?([1-6]))?/,
      ) || t.match(/slots? ([1-6])(?:\s*(?:,|and|\+)\s*(?:slot )?([1-6]))? (?:instead|would do|would work)/);
    if (m) return { kind: 'counter', slots: m.slice(1).filter(Boolean).map(Number) };
    return { kind: 'wants_more' };
  },
};
