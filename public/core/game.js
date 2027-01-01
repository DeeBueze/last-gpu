// The demo itself: three agents with notes, the coordinator, and the events a
// person can trigger. It runs the same in the browser and on the server.
import { GROUPS, SLOTS, FULL, LIMITED, resultFor, score, checkDeal } from './rules.js';
import { Agent, fingerprint, say } from './agent.js';
import { Coordinator } from './coordinator.js';
import { openBook } from './record.js';
import { plan } from './planner.js';
import { readByPattern } from './scripted-brain.js';

// Our own wording of the brief's private constraints.
export const NOTES = {
  atlas: 'Protein folding demo. Our operator is only here for slots 1 to 3 and then has an exam. The model has to stay loaded, so a full run needs two slots back to back. Even one slot gives us a small demo.',
  boreal: 'Flood map for the river team. The sensor data and our presenter overlap only in slots 2 to 5. We save checkpoints, so any two of those slots make a full run, even with a gap. One slot still shows something useful.',
  borealCorrupt: 'Flood map for the river team. The sensor data and our presenter overlap only in slots 2 to 5. Our checkpoint is corrupt, so we can no longer stop and pick up again: a full run now needs two slots in a row. One slot still shows something useful.',
  cobalt: 'Crowd simulation. The software licence covers slots 4 to 6 only. A run that is interrupted is lost, so a full result takes two slots in a row. One slot gives us a short clip.',
};

// So the opening screen never waits for an AI call.
const READY = {
  atlas: { usable: [1, 2, 3], full: 'consecutive' },
  boreal: { usable: [2, 3, 4, 5], full: 'any' },
  cobalt: { usable: [4, 5, 6], full: 'consecutive' },
};

export class Game {
  #agents = {}; #busy = false;
  constructor(brain, emit) { this.brain = brain; this.emit = emit; this.turn = 0; }

  async start() {
    this.#agents = Object.fromEntries(GROUPS.map(g => [g.id, new Agent(g, this.brain)]));
    const lines = Object.fromEntries(GROUPS.map(g => [g.id, {
      ask: s => this.#agents[g.id].answer(s),
      vote: (s, r) => this.#agents[g.id].vote(s, r),
      consider: () => this.#agents[g.id].consider(),
    }]));
    this.seals = {};
    for (const g of GROUPS) this.seals[g.id] = [await this.#agents[g.id].read(NOTES[g.id], READY[g.id])];
    this.desk = new Coordinator({ groups: GROUPS, lines, voice: this.brain, emit: e => this.emit(e) });
    this.history = [];
    this.emit({ type: 'reset' });
    this.#mark('Original bookings');
    this.emit(this.view());
  }

  #truth(id, slots) { return resultFor(this.#agents[id].openForAudience().terms, slots); }

  // What an all-seeing planner would reach, and what you get if you simply
  // cross out the lost slots. Both use the private facts, so they exist only
  // for comparison and never reach the coordinator.
  #compare() {
    const d = this.desk, records = Object.fromEntries(GROUPS.map(g => [g.id, openBook(this.#agents[g.id].openForAudience().terms, resultFor)]));
    const ideal = plan({ ...d, records, current: d.deal }).score;
    const lazy = score(GROUPS.map(g => this.#truth(g.id, g.booked.filter(s => d.used[s] === g.id || (s >= d.now && !d.broken.includes(s) && !d.away.includes(g.id))))), GROUPS);
    return { ideal, lazy };
  }

  #mark(label) {
    const d = this.desk;
    this.history.push({
      label, deal: structuredClone(d.deal), score: score(GROUPS.map(g => this.#truth(g.id, d.deal[g.id])), GROUPS),
      ...this.#compare(), questions: d.questions, learned: d.learned(),
      blocked: Object.values(this.#agents).reduce((n, a) => n + a.blocked, 0),
    });
  }

  view() {
    const d = this.desk;
    return {
      type: 'state', now: d.now, broken: [...d.broken], away: [...d.away], used: { ...d.used }, deal: structuredClone(d.deal),
      groups: GROUPS.map(g => ({ ...g, result: this.#truth(g.id, d.deal[g.id]), ...this.#agents[g.id].openForAudience(), seal: this.seals[g.id].at(-1) })),
      history: structuredClone(this.history), violations: checkDeal(d.deal, d.lookup()).length, questions: d.questions, learned: d.learned(), total: 21 * GROUPS.length,
      brain: { live: this.brain.live, label: this.brain.label },
    };
  }

  // Every button on the screen ends up here.
  async act(action) {
    if (this.#busy) return;
    this.#busy = true;
    this.emit({ type: 'busy', on: true });
    try { await this.#run(action); } catch (e) { this.emit({ type: 'error', text: e.message }); }
    this.#busy = false;
    this.emit(this.view());
    this.emit({ type: 'busy', on: false });
  }

  async #run({ do: what, id, slot, slots, text }) {
    const d = this.desk, group = GROUPS.find(g => g.id === id), name = group?.name;
    const news = t => this.emit({ type: 'news', from: 'lab', to: 'all', text: t });
    const resolve = async label => { this.emit(this.view()); await d.settle(label); this.#mark(label); };

    if (what === 'reset') return this.start();
    if (what === 'outage') {
      if (!SLOTS.includes(slot) || slot < d.now) throw new Error('That slot has already run.');
      const back = d.broken.includes(slot);
      d.broken = back ? d.broken.filter(s => s !== slot) : [...d.broken, slot];
      news(back ? `Slot ${slot} is back in service.` : `Slot ${slot} is offline for maintenance.`);
      return resolve(back ? `Slot ${slot} back` : `Slot ${slot} offline`);
    }
    if (what === 'tick') {
      const t = d.tick();
      if (!t) throw new Error('All six slots have run. Reset to start again.');
      news(t.holder ? `${t.holder} used slot ${t.slot}. It is now locked and cannot be rewritten.` : `Slot ${t.slot} passed unused.`);
      return;
    }
    if (what === 'corrupt') return this.#run({ do: 'note', id: 'boreal', text: NOTES.borealCorrupt });
    if (what === 'audit') return this.#audit();
    if (!group) throw new Error('Unknown group.');
    if (what === 'away') {
      const back = d.away.includes(id);
      d.away = back ? d.away.filter(a => a !== id) : [...d.away, id];
      news(back ? `${name} is back online. It can take back slots that have not started.` : `${name} went offline. Its unstarted slots are open for takeover.`);
      return resolve(back ? `${name} back` : `${name} offline`);
    }
    if (what === 'note') {
      const note = String(text || '').trim().slice(0, 700);
      if (note.length < 10) throw new Error('Write a sentence or two about what the group needs.');
      if (d.away.includes(id)) throw new Error(`${name} is offline. Bring it back first.`);
      this.emit({ type: 'private', from: id, text: `${name}'s agent is reading its new note. Only ${name} can see it.` });
      let seal;
      try { seal = await this.#agents[id].read(note); } catch (e) {
        if (this.brain.scripted) throw e;
        // The AI failed. Use the simple reader if it can cope, and say so.
        let terms; try { terms = readByPattern(note); } catch { throw new Error('The agent could not work out that note. Try naming the slots, such as "slots 2 to 5".'); }
        seal = await this.#agents[id].read(note, terms);
        news('The AI did not answer, so the simple stand-in reader read this note.');
      }
      this.seals[id].push(seal);
      const closed = [...d.broken, ...SLOTS.filter(s => s < d.now && d.used[s] !== id)];
      const w = await this.#agents[id].withdraw(d.deal[id], closed);
      this.emit({ type: 'withdraw', from: id, to: 'negotiator', text: w.text, guarded: w.guarded });
      d.changed(id, w);
      return resolve(`${name}'s needs changed`);
    }
    if (what === 'plead') {
      const plea = String(text || '').trim().slice(0, 500);
      if (!plea) throw new Error('Write what the group should say.');
      this.emit({ type: 'plea', from: id, to: 'negotiator', text: plea });
      const was = d.deal; await d.hearPlea(id, plea);
      if (d.deal !== was) this.#mark(`${name} objected`);
      return;
    }
    if (what === 'counter') {
      const offer = SLOTS.filter(s => Array.isArray(slots) && slots.includes(s));
      if (!offer.length || offer.length > 2) throw new Error('Pick one or two slots to offer.');
      this.emit({ type: 'counter', from: id, to: 'negotiator', text: `Not this deal, please. We could take ${say(offer)} instead.` });
      if ((await d.counter(id, offer)).ok) this.#mark(`${name}'s counteroffer`);
      return;
    }
    throw new Error('Unknown action.');
  }

  // Afterwards, the lab can open the sealed envelopes: does each note match the
  // fingerprint published at the time, and was every answer true to it?
  async #audit() {
    let answers = 0; const bad = [];
    for (const g of GROUPS) {
      const all = this.#agents[g.id].openEnvelopes();
      for (const [i, e] of all.entries()) {
        if (await fingerprint(e) !== this.seals[g.id][i]) bad.push(`${g.name}'s note was altered after it was sealed`);
        for (const a of e.answers) {
          answers++;
          if ((resultFor(e.terms, a.slots) >= (a.slots.length === 2 ? FULL : LIMITED)) !== a.yes) bad.push(`${g.name} gave a false answer about ${a.slots.join('+')}`);
        }
      }
    }
    this.emit({ type: 'audit', from: 'bouncer', to: 'all', ok: !bad.length, text: bad.length ? `Audit found a problem: ${bad.join('; ')}.` : `Audit passed. All sealed notes are unaltered and all ${answers} answers were true.` });
  }
}
