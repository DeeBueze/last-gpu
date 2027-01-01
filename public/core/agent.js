// One research group's agent. The # fields are private: JavaScript itself stops
// any other part of the program, including the coordinator, from reading them.
import { resultFor, FULL, LIMITED, NONE } from './rules.js';
import { PAIRS } from './record.js';
import { leaks, strangers } from './guard.js';

const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
export const fingerprint = async e =>
  hex(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify([e.note, e.terms.usable, e.terms.full, e.salt])),
    ),
  );

export const say = slots =>
  slots.length === 2 ? `slots ${slots[0]} and ${slots[1]}` : slots.length ? `slot ${slots[0]}` : 'no slots';

export class Agent {
  #note = '';
  #terms = null;
  #brain;
  #envelopes = [];
  constructor(group, brain) {
    this.id = group.id;
    this.name = group.name;
    this.#brain = brain;
    this.blocked = 0;
  }

  // Reads a note written in the group's own words. Only a sealed fingerprint
  // of it ever leaves, so the note can be checked later but not read now.
  async read(note, ready) {
    const terms = ready || (await this.#brain.readNote(this.name, note));
    this.#note = note;
    this.#terms = terms;
    const envelope = { note, terms, salt: hex(crypto.getRandomValues(new Uint8Array(8))), answers: [] };
    this.#envelopes.push(envelope);
    return fingerprint(envelope);
  }

  // A deputy is a simple assistant without AI. It gets only what its main agent
  // worked out (usable slots, and what a full run takes), not the note itself.
  // Both write their answers in one sealed notebook, so the audit covers both.
  appointDeputy(deputy) {
    deputy.#standInFor(this);
  }
  #standInFor(main) {
    this.#terms = main.#terms;
    this.#envelopes = main.#envelopes;
  }

  #does(slots) {
    return resultFor(this.#terms, slots) >= (slots.length === 2 ? FULL : LIMITED);
  }

  async #speak(job, allowed, plain) {
    let out;
    try {
      out = await this.#brain.speak(this.name, job);
    } catch {
      out = {};
    }
    const text = (out?.message || '').trim();
    const bad = text ? [...leaks(text, this.#note, allowed), ...strangers(text, this.name)] : [];
    if (bad.length) this.blocked++;
    return { text: !text || bad.length ? plain : text, guarded: bad.length > 0 };
  }

  // The first offer in a live room: one thing that works, and nothing more.
  // It is drawn by lot, because always naming the earliest pair would tell
  // everyone that the pairs before it do not work.
  async opening() {
    const pairs = PAIRS.filter(p => this.#does(p)),
      pair = pairs[crypto.getRandomValues(new Uint32Array(1))[0] % pairs.length],
      slots = pair || [this.#terms.usable[0]];
    this.#envelopes.at(-1).answers.push({ slots, yes: true });
    return {
      slots,
      text: pair ? `To start: ${say(slots)} would give us a full run.` : `To start: we could use ${say(slots)}.`,
    };
  }

  // A yes or no, never a reason.
  async answer(slots) {
    const yes = this.#does(slots);
    this.#envelopes.at(-1).answers.push({ slots, yes });
    const plain = yes ? `Yes, ${say(slots)} would work for us.` : `No, ${say(slots)} would not do it.`;
    return { yes, ...(await this.#speak({ kind: 'answer', slots, yes }, slots, plain)) };
  }

  // Something changed privately. The agent withdraws a promise and decides for
  // itself whether to put a new offer on the table.
  async withdraw(held, closed) {
    const need = held.length === 1 || held.length === 2 ? held : null;
    const yes = held.length ? this.#does(held) : false;
    const options = PAIRS.filter(p => this.#does(p) && !p.some(s => closed.includes(s)));
    let offer = null;
    if (!yes && options.length) {
      try {
        offer = await this.#brain.chooseOffer(this.name, { held, options, note: this.#note });
      } catch {
        /* use the default */
      }
      if (!options.some(o => String(o) === String(offer))) offer = options[0];
    }
    if (need) this.#envelopes.at(-1).answers.push({ slots: need, yes });
    if (offer) this.#envelopes.at(-1).answers.push({ slots: offer, yes: true });
    const plain =
      (yes || !need
        ? 'Something changed on our side. Please ask us again before relying on our earlier answers.'
        : `We have to withdraw our offer on ${say(held)}.`) + (offer ? ` We could do ${say(offer)} instead.` : '');
    return {
      held: need,
      yes,
      offer,
      ...(await this.#speak({ kind: 'withdraw', slots: held, yes, offer }, [...held, ...(offer || [])], plain)),
    };
  }

  // Accepts any deal it can actually use, even if it hoped for more.
  async vote(slots, promised) {
    const ok = resultFor(this.#terms, slots) >= promised;
    const what = promised === FULL ? 'a full result' : promised === LIMITED ? 'a limited result' : 'no result';
    const plain = ok
      ? promised === NONE
        ? 'We understand there is nothing for us in this round.'
        : `Accepted: ${say(slots)} for ${what}.`
      : `We cannot use ${say(slots)}.`;
    return { ok, ...(await this.#speak({ kind: 'vote', slots, yes: ok, result: what }, slots, plain)) };
  }

  // Asked to give way in a swap the rules allow but do not require. The demo
  // groups keep what they were given; in a live room a person decides.
  async consider() {
    return { yes: false, text: 'Thank you for asking, but we would like to keep what we have.' };
  }

  // For the audience's screen and the after-the-fact audit only. The
  // coordinator has no reference to these; see game.js.
  openForAudience() {
    return { note: this.#note, terms: this.#terms };
  }
  openEnvelopes() {
    return this.#envelopes;
  }
}
