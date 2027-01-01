// What the coordinator knows about ONE group, built only from yes/no answers.
// For every slot and every pair of slots it keeps the worst and best result
// still possible. A question is only ever asked when those two differ.
import { SLOTS, NONE, LIMITED, FULL } from './rules.js';

export const keyOf = slots => [...slots].sort((a, b) => a - b).join('+');
export const PAIRS = SLOTS.flatMap(a => SLOTS.filter(b => b > a).map(b => [a, b]));
export const KEYS = [...SLOTS.map(s => [s]), ...PAIRS];

export class Record {
  constructor() {
    this.forget();
  }

  forget() {
    this.lo = {};
    this.hi = {};
    for (const k of KEYS) {
      this.lo[keyOf(k)] = NONE;
      this.hi[keyOf(k)] = k.length === 2 ? FULL : LIMITED;
    }
  }

  // "Would these slots do the job?" For a pair that means a full run; for a
  // single slot it means the slot is usable at all.
  // Returns false, and changes nothing, if the answer contradicts the record.
  learn(slots, yes) {
    const before = [{ ...this.lo }, { ...this.hi }],
      k = keyOf(slots),
      top = slots.length === 2 ? FULL : LIMITED;
    if (yes) this.lo[k] = Math.max(this.lo[k], top);
    else this.hi[k] = Math.min(this.hi[k], top - 1);
    this.#deduce();
    if (KEYS.some(s => this.lo[keyOf(s)] > this.hi[keyOf(s)])) {
      [this.lo, this.hi] = before;
      return false;
    }
    return true;
  }

  // Facts that follow from the lab's public rule, so nobody has to be asked.
  // Example: if 5+6 is a full run, then slot 6 alone must be usable.
  #deduce() {
    const { lo, hi } = this;
    for (let changed = true; changed;) {
      changed = false;
      const up = (k, v) => {
        if (v > lo[k]) {
          lo[k] = v;
          changed = true;
        }
      };
      const down = (k, v) => {
        if (v < hi[k]) {
          hi[k] = v;
          changed = true;
        }
      };
      for (const [a, b] of PAIRS) {
        const p = `${a}+${b}`;
        if (lo[p] === FULL) {
          up(a, LIMITED);
          up(b, LIMITED);
        }
        if (hi[p] === NONE) {
          down(a, NONE);
          down(b, NONE);
        }
        if (lo[p] >= LIMITED && hi[a] === NONE) up(b, LIMITED);
        if (lo[p] >= LIMITED && hi[b] === NONE) up(a, LIMITED);
        up(p, Math.max(lo[a], lo[b]));
        if (hi[a] === NONE || hi[b] === NONE) down(p, Math.max(hi[a], hi[b]));
      }
    }
  }

  // Worst and best result for any set of slots, plus the question that would
  // settle it when the two differ.
  outlook(slots) {
    const parts = KEYS.filter(k => k.every(s => slots.includes(s)));
    const lo = Math.max(NONE, ...parts.map(k => this.lo[keyOf(k)]));
    const hi = Math.max(NONE, ...parts.map(k => this.hi[keyOf(k)]));
    const ask = lo < hi ? parts.find(k => this.hi[keyOf(k)] === hi && k.length === hi) : null;
    return { lo, hi, ask };
  }

  // How many of the 21 possible slot and pair questions are fully settled.
  known() {
    return KEYS.filter(k => this.lo[keyOf(k)] === this.hi[keyOf(k)]).length;
  }
}

// A record that already knows everything: used only by the all-seeing planner
// that we compare ourselves against.
export function openBook(terms, resultFor) {
  const r = new Record();
  for (const k of KEYS) r.lo[keyOf(k)] = r.hi[keyOf(k)] = resultFor(terms, k);
  return r;
}
