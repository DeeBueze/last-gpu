// The secretary and bouncer. It holds the public calendar and the yes/no
// answers, and nothing else. It is given "phone lines" to the agents, not the
// agents themselves, so it has no way to look at a private note.
import { announcementIsRight, plainSheet } from './results.js';
import { SLOTS, RESULT_NAME, NONE, FULL, checkDeal, score } from './rules.js';
import { Record } from './record.js';
import { plan } from './planner.js';
import { say } from './agent.js';

export class Coordinator {
  // lines: { id: { ask(slots), vote(slots, promised) } }
  // voice: the negotiator AI. It explains and sorts objections; it cannot book.
  // A live room starts with an empty calendar: fresh is true there.
  constructor({ groups, lines, voice, emit, fresh = false }) {
    Object.assign(this, { groups, lines, voice, emit, fresh });
    this.now = fresh ? 1 : 2;           // in the brief, slot 1 has already run
    this.used = fresh ? {} : { 1: groups.find(g => g.booked.includes(1)).id };
    this.broken = []; this.away = [];
    this.deal = Object.fromEntries(groups.map(g => [g.id, [...g.booked]]));
    this.records = Object.fromEntries(groups.map(g => [g.id, new Record()]));
    this.questions = 0; this.volunteered = 0;
    // The original bookings were public, so everyone knows those pairs work.
    for (const g of groups) if (g.booked.length) this.records[g.id].learn(g.booked, true);
    this.publicFacts = this.#known();
    this.results = Object.fromEntries(groups.map(g => [g.id, fresh ? NONE : FULL]));
  }

  name(id) { return this.groups.find(g => g.id === id).name; }
  #known() { return Object.values(this.records).reduce((n, r) => n + r.known(), 0); }
  learned() { return Math.max(0, this.#known() - this.publicFacts); }
  lookup() { return { now: this.now, broken: this.broken, used: this.used }; }

  #tell(id, slots, yes) {
    const ok = this.records[id].learn(slots, yes);
    if (!ok) this.emit({ type: 'bouncer', from: 'bouncer', to: id, text: `${this.name(id)}'s answer about ${say(slots)} contradicts what it already told us, so it is not counted. A real change has to be declared first.` });
    return ok;
  }

  // In a live room nobody has bookings yet, so each agent opens with one offer.
  async open() {
    for (const g of this.groups) {
      const o = await this.lines[g.id].opening();
      this.volunteered++;
      this.#tell(g.id, o.slots, true);
      this.emit({ type: 'answer', from: g.id, to: 'planner', slots: o.slots, yes: true, text: o.text });
    }
  }

  // Keep asking the single most useful yes/no question until the best
  // schedule is certain. Then put it to the groups and publish it.
  async settle(why) {
    let best, asked = 0;
    for (;;) {
      best = plan({ ...this, current: this.deal });
      if (!best.questions.length) break;
      const q = { ...best.questions[0] };
      // Starting from nothing, "can you use slot 3?" settles more than asking
      // about a pair, because a no rules out every pair with slot 3 in it.
      if (this.fresh && q.slots.length === 2) {
        const r = this.records[q.id], open = q.slots.find(s => r.lo[s] < r.hi[s]);
        if (open) q.slots = [open];
      }
      this.questions++; asked++;
      this.emit({ type: 'ask', from: 'planner', to: q.id, slots: q.slots, text: q.slots.length === 2 ? `${this.name(q.id)}, would ${say(q.slots)} work as a full run?` : `${this.name(q.id)}, could you use ${say(q.slots)}?` });
      const a = await this.lines[q.id].ask(q.slots);
      this.emit({ type: 'answer', from: q.id, to: 'planner', slots: q.slots, yes: a.yes, text: a.text, guarded: a.guarded });
      if (!this.#tell(q.id, q.slots, a.yes)) { this.records[q.id].forget(); this.#tell(q.id, q.slots, a.yes); }
      if (asked > 80) throw new Error('Too many questions');
    }

    const problems = checkDeal(best.deal, this.lookup());
    if (problems.length) throw new Error('The bouncer refused this deal: ' + problems.join(', '));

    const before = { deal: this.deal, results: this.results };
    this.emit({ type: 'propose', from: 'negotiator', to: 'all', deal: best.deal, text: 'Proposed deal: ' + this.groups.map(g => `${g.name} ${best.deal[g.id].join('+') || 'nothing'} (${RESULT_NAME[best.results[g.id]]})`).join(', ') + '.' });

    const voters = this.groups.filter(g => !this.away.includes(g.id));
    const votes = await Promise.all(voters.map(g => this.lines[g.id].vote(best.deal[g.id], best.results[g.id])));
    let again = false;
    voters.forEach((g, i) => {
      const v = votes[i];
      this.emit({ type: 'vote', from: g.id, to: 'negotiator', yes: v.ok, text: v.text, guarded: v.guarded });
      if (!v.ok) { this.records[g.id].forget(); again = true; }
    });
    // A "we can't use this" is believed, and every fact about it is re-asked.
    if (again) return this.settle(why);

    this.deal = best.deal; this.results = best.results;
    const told = { why, before: this.#sheet(before), after: this.#sheet(this), away: this.away.map(a => this.name(a)), broken: this.broken };
    const { what, because } = this.#plainReason();
    const rows = this.groups.map(g => ({ name: g.name, slots: this.deal[g.id], result: this.results[g.id] })), plain = `${what} ${plainSheet(rows)}`;
    let text = plain;
    try { text = await this.voice.explain(told, plain) || plain; } catch { /* the plain version is always true */ }
    // A wrong name or slot in the announcement is thrown away, not corrected.
    if (!announcementIsRight(text, rows, this.broken)) text = plain;
    // AI may choose the words for what happened. The reason comes from code,
    // because it has to be correct and not just sound correct.
    text = (text + because).trim();
    this.emit({ type: 'deal', from: 'negotiator', to: 'all', deal: this.deal, results: this.results, because: because.trim(), text });
    return { asked };
  }

  #sheet({ deal, results }) {
    return this.groups.map(g => ({ group: g.name, slots: deal[g.id], result: RESULT_NAME[results[g.id]], pastShortfalls: g.shortfalls }));
  }

  #plainReason() {
    const by = r => this.groups.filter(g => this.results[g.id] === r);
    const full = by(FULL), limited = by(1), names = l => l.map(g => g.name).join(' and ');
    const [any, f] = score(this.groups.map(g => this.results[g.id]), this.groups);
    let t = `${any} of ${this.groups.length} groups ${any === 1 ? 'gets' : 'get'} a result and ${f} ${f === 1 ? 'gets' : 'get'} a full one, which is the most the open slots allow.`;
    const what = t; t = '';
    // The honest "why not me?": force a full run for that group and see what it costs.
    for (const g of limited.filter(g => !this.away.includes(g.id))) {
      const other = plan({ ...this, current: this.deal }, g.id);
      if (!other) { t += ` No full run is possible for ${g.name} with what is left.`; continue; }
      const mine = score(this.groups.map(x => this.results[x.id]), this.groups), i = mine.findIndex((v, k) => v !== other.score[k]);
      t += i === 0 ? ` A full run for ${g.name} would leave another group with nothing.`
        : i === 1 ? ` A full run for ${g.name} would mean fewer full results overall.`
        : i === 2 ? ` A full run for ${g.name} would have to come from ${names(full.filter(x => other.results[x.id] < FULL))}, which ${full.filter(x => other.results[x.id] < FULL).length > 1 ? 'have' : 'has'} lost out more often before.`
        : ` ${g.name} and another group were equal on every fairness rule. The secretary changed as little as it could, and any tie left was settled by the order drawn by lot.`;
    }
    return { what, because: t };
  }

  // A withdrawn promise wipes that group's old answers. Nobody asks why.
  changed(id, { held, yes, offer }) {
    this.records[id].forget();
    if (held) this.#tell(id, held, yes);
    if (offer) { this.volunteered++; this.#tell(id, offer, true); }
  }

  // Someone argues for more. The AI sorts the plea into a type, and the type
  // decides which procedure runs. No type can change a booking by itself.
  async hearPlea(id, text) {
    const name = this.name(id), mine = this.deal[id];
    const kinds = ['wants_more', 'cannot_use', 'changed'];
    let verdict = {};
    try { verdict = await this.voice.sortPlea({ group: name, text, slots: mine, result: RESULT_NAME[this.results[id]] }); } catch { /* treated as a plain request */ }
    const kind = kinds.includes(verdict?.kind) ? verdict.kind : 'wants_more';
    const reply = {
      wants_more: `Heard, ${name}. Wanting more isn't a reason we can use, however well it is put. The deal stands.`,
      cannot_use: `${name}, if the slots can't work we need a formal yes or no, so I'm asking now.`,
      changed: `${name}, if something really changed, update your private note. Your agent will then withdraw its old answers and we will work it out again.`,
    }[kind];
    this.emit({ type: 'sorted', from: 'negotiator', to: id, kind, text: reply });
    if (kind === 'cannot_use' && mine.length && !this.away.includes(id)) {
      const open = mine.filter(s => s >= this.now), slots = (open.length ? open : mine).slice(0, 2);
      this.questions++;
      const a = await this.lines[id].ask(slots);
      this.emit({ type: 'answer', from: id, to: 'planner', slots, yes: a.yes, text: a.text, guarded: a.guarded });
      const held = this.#tell(id, slots, a.yes);
      if (held && !a.yes) return this.settle('a group said its slots cannot work');
      this.emit({ type: 'bouncer', from: 'bouncer', to: id, text: `The slots do work for ${name}, so the deal stands.` });
      return;
    }
    this.emit({ type: 'bouncer', from: 'bouncer', to: id, text: 'No booking was changed.' });
  }

  // The clock moves on: the next slot runs and can never be rewritten.
  tick() {
    if (this.now > SLOTS.length) return null;
    const s = this.now++, holder = this.groups.find(g => this.deal[g.id].includes(s));
    if (holder && !this.broken.includes(s)) this.used[s] = holder.id;
    return { slot: s, holder: this.used[s] ? holder.name : null };
  }
}
