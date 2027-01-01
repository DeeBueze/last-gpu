// The secretary and bouncer. It holds the public calendar and the yes/no
// answers, and nothing else. It is given "phone lines" to the agents, not the
// agents themselves, so it has no way to look at a private note.
import { announcementIsRight, onPoint, plainSheet } from './results.js';
import { SLOTS, RESULT_NAME, NONE, FULL, checkDeal, score, compare } from './rules.js';
import { Record } from './record.js';
import { plan } from './planner.js';
import { say } from './agent.js';

export class Coordinator {
  // lines: { id: { ask(slots), vote(slots, promised) } }
  // voice: the negotiator AI. It explains and sorts objections; it cannot book.
  // A live room starts with an empty calendar: fresh is true there.
  constructor({ groups, lines, voice, emit, fresh = false }) {
    Object.assign(this, { groups, lines, voice, emit, fresh });
    this.now = fresh ? 1 : 2; // in the brief, slot 1 has already run
    this.used = fresh ? {} : { 1: groups.find(g => g.booked.includes(1)).id };
    this.broken = [];
    this.away = [];
    this.deal = Object.fromEntries(groups.map(g => [g.id, [...g.booked]]));
    this.records = Object.fromEntries(groups.map(g => [g.id, new Record()]));
    this.questions = 0;
    this.volunteered = 0;
    this.strikes = {};
    this.ignored = [];
    this.swaps = {};
    // The original bookings were public, so everyone knows those pairs work.
    for (const g of groups) if (g.booked.length) this.records[g.id].learn(g.booked, true);
    this.publicFacts = this.#known();
    this.results = Object.fromEntries(groups.map(g => [g.id, fresh ? NONE : FULL]));
  }

  name(id) {
    return this.groups.find(g => g.id === id).name;
  }
  #known() {
    return Object.values(this.records).reduce((n, r) => n + r.known(), 0);
  }
  learned() {
    return Math.max(0, this.#known() - this.publicFacts);
  }
  lookup() {
    return { now: this.now, broken: this.broken, used: this.used };
  }

  #tell(id, slots, yes) {
    const ok = this.records[id].learn(slots, yes);
    if (!ok)
      this.emit({
        type: 'bouncer',
        from: 'bouncer',
        to: id,
        text: `${this.name(id)}'s answer about ${say(slots)} contradicts what it already told us, so it is not counted. A real change has to be declared first.`,
      });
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
    this.ignored = [];
    this.strikes = {};
    for (;;) {
      const best = await this.#certain(() => plan({ ...this, away: this.#out(), current: this.deal }));
      if (await this.#agreed(best)) return this.#publish(best, why);
    }
  }

  // Groups the planner leaves out: offline, or not making sense this round.
  #out() {
    return [...new Set([...this.away, ...this.ignored])];
  }

  // A group that keeps contradicting itself or refusing what it said would
  // work cannot hold everyone up. Past shortfalls and used slots stay.
  #strike(id) {
    this.strikes[id] = (this.strikes[id] || 0) + 1;
    if (this.strikes[id] < 3 || this.ignored.includes(id)) return;
    this.ignored.push(id);
    this.emit({
      type: 'bouncer',
      from: 'bouncer',
      to: id,
      text: `${this.name(id)}'s answers keep changing, so this deal goes ahead without it. It can come back by declaring a change.`,
    });
  }

  // Asks until the schedule that think() prefers has no unknowns left, or
  // until enough(schedule) says the answer can no longer matter.
  async #certain(think, enough = () => false) {
    for (let asked = 0; ;) {
      const best = think();
      if (!best || !best.questions.length || enough(best)) return best;
      const q = { ...best.questions[0] };
      // Starting from nothing, "can you use slot 3?" settles more than asking
      // about a pair, because a no rules out every pair with slot 3 in it.
      if (this.fresh && q.slots.length === 2) {
        const r = this.records[q.id],
          open = q.slots.find(s => r.lo[s] < r.hi[s]);
        if (open) q.slots = [open];
      }
      this.questions++;
      this.emit({
        type: 'ask',
        from: 'planner',
        to: q.id,
        slots: q.slots,
        text:
          q.slots.length === 2
            ? `${this.name(q.id)}, would ${say(q.slots)} work as a full run?`
            : `${this.name(q.id)}, could you use ${say(q.slots)}?`,
      });
      const a = await this.lines[q.id].ask(q.slots);
      this.emit({
        type: 'answer',
        from: q.id,
        to: 'planner',
        slots: q.slots,
        yes: a.yes,
        text: a.text,
        guarded: a.guarded,
      });
      if (!this.#tell(q.id, q.slots, a.yes)) {
        this.#strike(q.id);
        this.records[q.id].forget();
        this.#tell(q.id, q.slots, a.yes);
      }
      if (++asked > 200) throw new Error('Too many questions');
    }
  }

  // The bouncer checks the schedule, then every group says whether it can use
  // its part. A "we can't use this" is believed, and its facts are re-asked.
  async #agreed(best) {
    const problems = checkDeal(best.deal, this.lookup());
    if (problems.length) throw new Error('The bouncer refused this deal: ' + problems.join(', '));
    this.emit({
      type: 'propose',
      from: 'negotiator',
      to: 'all',
      deal: best.deal,
      text:
        'Proposed deal: ' +
        this.groups
          .map(g => `${g.name} ${best.deal[g.id].join('+') || 'nothing'} (${RESULT_NAME[best.results[g.id]]})`)
          .join(', ') +
        '.',
    });
    const voters = this.groups.filter(g => !this.#out().includes(g.id));
    const votes = await Promise.all(voters.map(g => this.lines[g.id].vote(best.deal[g.id], best.results[g.id])));
    voters.forEach((g, i) => {
      const v = votes[i];
      this.emit({ type: 'vote', from: g.id, to: 'negotiator', yes: v.ok, text: v.text, guarded: v.guarded });
      if (!v.ok) {
        this.#strike(g.id);
        this.records[g.id].forget();
      }
    });
    return votes.every(v => v.ok);
  }

  async #publish(best, why, agreed = '') {
    const before = { deal: this.deal, results: this.results };
    this.deal = best.deal;
    this.results = best.results;
    const told = {
      why,
      before: this.#sheet(before),
      after: this.#sheet(this),
      away: this.#out().map(a => this.name(a)),
      broken: this.broken,
    };
    const { what, because, whys } = this.#reasons();
    const still =
      this.groups.every(g => String(before.deal[g.id]) === String(this.deal[g.id])) &&
      this.groups.every(g => this.deal[g.id].length || this.#out().includes(g.id));
    const reason =
      `${still ? 'Nothing had to move, because every group can still use the slots it has. ' : ''}${agreed || because}`.trim();
    const rows = this.groups.map(g => ({ name: g.name, slots: this.deal[g.id], result: this.results[g.id] })),
      plain = `${what} ${plainSheet(rows)}`;
    let text = plain;
    try {
      const said = await this.voice.explain(told, plain);
      if (said && said !== plain) text = onPoint(said, rows);
    } catch {
      /* the plain version is always true */
    }
    // A wrong name or slot in the announcement is thrown away, not corrected.
    if (!announcementIsRight(text, rows, this.broken)) text = plain;
    // AI may choose the words for what happened. The reason comes from code,
    // because it has to be correct and not just sound correct.
    this.emit({
      type: 'deal',
      from: 'negotiator',
      to: 'all',
      deal: this.deal,
      results: this.results,
      because: reason,
      whys,
      tried: best.tried,
      text: `${text} ${reason}`.trim(),
    });
  }

  #sheet({ deal, results }) {
    return this.groups.map(g => ({
      group: g.name,
      slots: deal[g.id],
      result: RESULT_NAME[results[g.id]],
      pastShortfalls: g.shortfalls,
    }));
  }

  // Why each group got what it got, and what would have to change. It uses
  // only the calendar, the public rules and the yes/no answers, so it cannot
  // give away a private note.
  #reasons() {
    const names = l => l.map(g => g.name).join(' and '),
      out = this.#out(),
      whys = {};
    const mine = score(
        this.groups.map(x => this.results[x.id]),
        this.groups,
      ),
      [any, f] = mine;
    const what = `${any} of ${this.groups.length} groups ${any === 1 ? 'gets' : 'get'} a result and ${f} ${f === 1 ? 'gets' : 'get'} a full one, which is the most the open slots allow.`;
    let because = '';
    for (const g of this.groups) {
      const got = this.results[g.id];
      if (out.includes(g.id)) {
        whys[g.id] =
          `${g.name} is ${this.away.includes(g.id) ? 'away' : 'left out for now'}, so the time it has not started is shared among the others.`;
        continue;
      }
      if (got === FULL) {
        whys[g.id] = `${g.name} has the two slots a full result takes.`;
        continue;
      }
      // The honest "why not me?": force a full run for it and see what it costs.
      const other = plan({ ...this, away: out, current: this.deal }, { insist: g.id });
      const swap = this.swaps[g.id],
        gave = swap && String(swap.slots) === String(this.deal[g.id]);
      const i = other ? mine.findIndex((v, k) => v !== other.score[k]) : -2,
        givers = other ? this.groups.filter(x => x !== g && other.results[x.id] < this.results[x.id]) : [];
      const short = gave
        ? swap.text
        : i === -2
          ? `No full run is possible for ${g.name} with what is left.`
          : i === 0
            ? `A full run for ${g.name} would leave another group with nothing.`
            : i === 1
              ? `A full run for ${g.name} would mean fewer full results overall.`
              : i === 2
                ? `At best, a full run for ${g.name} would come from ${names(givers)}, which ${givers.length > 1 ? 'have' : 'has'} lost out more often before.`
                : `${g.name} and another group were equal on every fairness rule. The secretary changed as little as it could, and any tie left was settled by the order drawn by lot.`;
      const rule =
        [
          'Rule 1, serve the most groups, decided this.',
          'Rule 2, give the most full results, decided this.',
          'Rule 3, past shortfalls, decided this.',
        ][gave ? -1 : i] || '';
      // What would change it? Try each public change and look again. Unknown
      // answers are assumed hopeful, so this says "could", never "would".
      const better = change => plan({ ...this, away: out, current: this.deal, ...change })?.results[g.id] > got;
      const helpers = this.groups
        .filter(x => x !== g && !out.includes(x.id) && this.results[x.id] && better({ away: [...out, x.id] }))
        .map(x => x.name);
      const ways = [
        ...this.broken
          .filter(s => s >= this.now && better({ broken: this.broken.filter(x => x !== s) }))
          .map(s => `slot ${s} came back`),
        ...(helpers.length ? [`${helpers.join(' or ')} gave up its time`] : []),
      ];
      whys[g.id] = [short, rule, ways.length ? `That could change if ${ways.join(', or if ')}.` : '']
        .filter(Boolean)
        .join(' ');
      if (got) because += ` ${short}`;
    }
    return { what, because, whys };
  }

  // A counteroffer: "not this, but these slots would work", or "we will take
  // less". The published deal already has the best possible fairness score, so
  // a counteroffer can only choose between equally fair schedules. If another
  // group would lose by it, that group has to say yes first (consent).
  async counter(id, slots, consent = []) {
    const name = this.name(id),
      say2 = text => this.emit({ type: 'bouncer', from: 'bouncer', to: id, text });
    slots = [...new Set(slots)].sort((a, b) => a - b);
    // A slot it has already used still counts towards a full result.
    const kept = SLOTS.filter(s => this.used[s] === id && !slots.includes(s));
    if (slots.length && slots.length + kept.length <= 2) slots = [...kept, ...slots].sort((a, b) => a - b);
    const no = text => {
      say2(`${text} The deal stands.`);
      return { ok: false };
    };
    if (!slots.length || slots.length > 2 || slots.some(s => !SLOTS.includes(s)))
      return no('A counteroffer is one or two of the six slots.');
    if (this.#out().includes(id)) return no(`${name} is not taking part right now.`);
    if (String(slots) === String(this.deal[id])) return no(`${name} already has ${say(slots)}.`);
    for (const s of slots) {
      if (s < this.now && this.used[s] !== id) return no(`Slot ${s} has already run.`);
      if (s >= this.now && this.broken.includes(s)) return no(`Slot ${s} is out of service.`);
    }
    const a = await this.lines[id].ask(slots);
    this.questions++;
    this.emit({ type: 'answer', from: id, to: 'planner', slots, yes: a.yes, text: a.text, guarded: a.guarded });
    if (!this.#tell(id, slots, a.yes) || !a.yes)
      return no(
        `By ${name}'s own answer, ${say(slots)} would not do the job. If that has changed, declare the change first.`,
      );

    const now = score(
        this.groups.map(g => this.results[g.id]),
        this.groups,
      ),
      fixed = { id, slots, results: this.results };
    const best = await this.#certain(
      () => plan({ ...this, away: this.#out(), current: this.deal }, { fixed }),
      b => compare(b.score, now) < 0,
    );
    if (!best) return no(`${say(slots).replace('s', 'S')} cannot be booked for ${name} that way.`);
    const i = now.findIndex((v, k) => v !== best.score[k]);
    if (compare(best.score, now) < 0)
      return no(
        `That is less fair. Even at best, ${
          [
            `the number of groups with a result would fall from ${now[0]} to ${best.score[0]}.`,
            `the number of full results would fall from ${now[1]} to ${best.score[1]}.`,
            'a full result would move away from a group that has lost out more often before.',
          ][i]
        }`,
      );
    const losers = this.groups.filter(
      g => g.id !== id && best.results[g.id] < this.results[g.id] && !consent.includes(g.id),
    );
    if (losers.length > 1) return no('That would need more than one other group to give something up.');
    if (losers.length) {
      const l = losers[0],
        left = best.deal[l.id];
      this.emit({
        type: 'request',
        from: 'negotiator',
        to: l.id,
        text: `${l.name}, ${name} offers a swap that is just as fair by the rules, but it costs you. Would you accept ${left.length ? `${say(left)} alone` : 'no slot'}? It is your choice, and no is a fine answer.`,
      });
      // An agent can answer at once. In a live room a person decides later.
      if (this.lines[l.id].consider) {
        const c = await this.lines[l.id].consider(left, best.results[l.id]);
        this.emit({ type: 'answer', from: l.id, to: 'negotiator', yes: c.yes, text: c.text });
        return c.yes ? this.counter(id, slots, [...consent, l.id]) : no(`${l.name} keeps its time.`);
      }
      return { ok: false, want: slots, needs: { id: l.id, slots: left, result: best.results[l.id] } };
    }
    say2(`${name}'s counteroffer is just as fair by every rule, so it can go ahead if everyone can use their slots.`);
    if (!(await this.#agreed(best))) {
      await this.settle('a group could not use the new slots');
      return { ok: false };
    }
    for (const c of consent)
      this.swaps[c] = {
        slots: best.deal[c],
        text: `${this.name(c)} agreed to ${name}'s swap, which is just as fair by every rule.`,
      };
    await this.#publish(
      best,
      `${name} made a counteroffer and it was accepted`,
      `${name} asked for this, and it scores the same on every fairness rule${consent.length ? `. ${consent.map(c => this.name(c)).join(' and ')} agreed to give way.` : " without lowering anyone else's result."}`,
    );
    return { ok: true };
  }

  // A withdrawn promise wipes that group's old answers. Nobody asks why.
  changed(id, { held, yes, offer }) {
    this.records[id].forget();
    delete this.strikes[id];
    if (held) this.#tell(id, held, yes);
    if (offer) {
      this.volunteered++;
      this.#tell(id, offer, true);
    }
  }

  // Someone argues for more. The AI sorts the plea into a type, and the type
  // decides which procedure runs. No type can change a booking by itself.
  async hearPlea(id, text) {
    const name = this.name(id),
      mine = this.deal[id];
    const kinds = ['wants_more', 'cannot_use', 'changed', 'counter'];
    let verdict = {};
    try {
      verdict = await this.voice.sortPlea({ group: name, text, slots: mine, result: RESULT_NAME[this.results[id]] });
    } catch {
      /* treated as a plain request */
    }
    const offer = []
      .concat(verdict?.slots ?? [])
      .map(Number)
      .filter(s => SLOTS.includes(s))
      .slice(0, 2);
    let kind = kinds.includes(verdict?.kind) ? verdict.kind : 'wants_more';
    if (kind === 'counter' && !offer.length) kind = 'wants_more';
    const reply = {
      wants_more: `Heard, ${name}. Wanting more isn't a reason we can use, however well it is put. The deal stands.`,
      cannot_use: `${name}, if the slots can't work we need a formal yes or no, so I'm asking now.`,
      changed: `${name}, if something really changed, update your private note. Your agent will then withdraw its old answers and we will work it out again.`,
      counter: `${name} proposes ${say(offer)} instead. Let me check that against the rules.`,
    }[kind];
    this.emit({ type: 'sorted', from: 'negotiator', to: id, kind, text: reply });
    if (kind === 'counter') return this.counter(id, offer);
    if (kind === 'cannot_use' && mine.length && !this.away.includes(id)) {
      const open = mine.filter(s => s >= this.now),
        slots = (open.length ? open : mine).slice(0, 2);
      this.questions++;
      const a = await this.lines[id].ask(slots);
      this.emit({ type: 'answer', from: id, to: 'planner', slots, yes: a.yes, text: a.text, guarded: a.guarded });
      const held = this.#tell(id, slots, a.yes);
      if (held && !a.yes) return this.settle('a group said its slots cannot work');
      this.emit({
        type: 'bouncer',
        from: 'bouncer',
        to: id,
        text: `The slots do work for ${name}, so the deal stands.`,
      });
      return;
    }
    this.emit({ type: 'bouncer', from: 'bouncer', to: id, text: 'No booking was changed.' });
  }

  // The clock moves on: the next slot runs and can never be rewritten.
  tick() {
    if (this.now > SLOTS.length) return null;
    const s = this.now++,
      holder = this.groups.find(g => this.deal[g.id].includes(s));
    if (holder && !this.broken.includes(s)) this.used[s] = holder.id;
    return { slot: s, holder: this.used[s] ? holder.name : null };
  }
}
