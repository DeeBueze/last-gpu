// A live room: two to five real groups share six real slots from their phones.
// It uses the same agents, planner and bouncer as the demo.
import { randomBytes } from 'node:crypto';
import { SLOTS, FULL } from '../public/core/rules.js';
import { readByPattern } from '../public/core/scripted-brain.js';
import { Agent, say } from '../public/core/agent.js';
import { Coordinator } from '../public/core/coordinator.js';

const token = () => randomBytes(18).toString('base64url');
const clean = (s, n) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n);
const HOST_ONLY = ['start', 'outage', 'tick', 'next', 'remove'];

export class Room {
  // brainFor(address) returns the AI with that person's spending limit on it.
  constructor({ code, title, times, address, brainFor, record }) {
    Object.assign(this, { code, brainFor, record, address });
    this.title = clean(title, 40) || 'GPU';
    this.times = times;
    this.host = token();
    this.phase = 'lobby';
    this.round = 1;
    this.members = [];
    this.ears = new Set();
    this.past = [];
    this.desk = null;
    this.touched = Date.now();
    this.queue = Promise.resolve();
    this.made = 0;
    this.requests = [];
  }

  join(name, address) {
    name = clean(name, 24);
    if (name.length < 2) throw new Error('Give your group a name.');
    if (this.phase !== 'lobby') throw new Error('This round has started. You can join when the next one opens.');
    if (this.members.length >= 5) throw new Error('This room is full. It takes up to five groups.');
    if (this.members.some(m => m.name.toLowerCase() === name.toLowerCase()))
      throw new Error('Another group already has that name.');
    const m = {
      id: `g${++this.made}`,
      name,
      token: token(),
      address,
      shortfalls: 0,
      ready: false,
      draft: null,
      note: '',
      terms: null,
      colour: [0, 1, 2, 3, 4].find(c => !this.members.some(x => x.colour === c)),
    };
    m.agent = new Agent(m, brainFor(this, address));
    this.members.push(m);
    this.tellAll();
    return m.token;
  }

  who(t) {
    if (t && t === this.host) return { host: true };
    const m = this.members.find(m => m.token === t);
    return m ? { member: m } : null;
  }

  // ---------- who sees what ----------
  say(e) {
    this.past.push(e);
    if (this.past.length > 1500) this.past.splice(0, 300);
    this.record?.event(e);
    for (const ear of this.ears) ear.write(e);
  }

  // Everyone gets the public part. Only the owner gets their own note.
  view({ host, member }) {
    const d = this.desk,
      live = this.phase !== 'lobby';
    return {
      type: 'state',
      code: this.code,
      title: this.title,
      times: this.times,
      phase: this.phase,
      round: this.round,
      host: !!host,
      now: live ? d.now : 1,
      broken: live ? [...d.broken] : [],
      used: live ? { ...d.used } : {},
      deal: live ? d.deal : {},
      questions: live ? d.questions : 0,
      groups: this.members.map(m => ({
        id: m.id,
        name: m.name,
        colour: m.colour,
        ready: m.ready,
        shortfalls: m.shortfalls,
        away: live && d.away.includes(m.id),
        result: live ? d.results[m.id] : 0,
      })),
      me: member
        ? {
            id: member.id,
            note: member.note,
            terms: member.terms,
            draft: member.draft,
            rated: member.rated === this.round,
            request: this.#request(member),
          }
        : null,
      brain: brainFor(this, this.address).label,
    };
  }
  // Swaps waiting for someone's yes or no, oldest first. All of them lapse if
  // anything moves. Each has its own number, so that a yes can only ever count
  // for the offer that was on that person's screen.
  #open() {
    const d = this.desk;
    return (this.requests =
      this.phase === 'live'
        ? this.requests.filter(r => r.deal === d.deal && r.now === d.now && r.broken === d.broken && r.away === d.away)
        : []);
  }
  #request(m) {
    const r = this.#open().find(r => r.id === m.id);
    return r
      ? {
          offer: r.offer,
          by: this.members.find(x => x.id === r.by)?.name,
          want: r.want,
          slots: r.slots,
          result: r.result,
        }
      : null;
  }
  #hold(out, by, want) {
    if (!out?.needs) return;
    const d = this.desk;
    this.requests = [
      ...this.#open().filter(r => r.by !== by),
      { ...out.needs, offer: ++this.made, by, want, deal: d.deal, now: d.now, broken: d.broken, away: d.away },
    ];
  }
  tellAll() {
    for (const ear of this.ears) ear.write(this.view(ear.who));
  }

  listen(who, write) {
    const ear = { who, write };
    write({ type: 'restore', events: this.past });
    write(this.view(who));
    this.ears.add(ear);
    return () => this.ears.delete(ear);
  }

  // ---------- actions, strictly one at a time ----------
  act(who, action) {
    this.touched = Date.now();
    // Reading a note touches only that person's own draft and can take the AI
    // some seconds, so it does not hold up anyone else.
    const job = action.do === 'read' ? this.#read(who, action) : this.queue.then(() => this.#run(who, action));
    if (action.do !== 'read') this.queue = job.catch(() => {});
    return job.finally(() => this.tellAll());
  }

  async #read({ member: m }, a) {
    if (!m) throw new Error('Only the group itself can do that.');
    const note = clean(a.text, 700),
      turn = (m.reading = (m.reading || 0) + 1);
    if (note.length < 5) throw new Error('Write a sentence about when you can use it.');
    const brain = brainFor(this, m.address);
    let draft = { note, usable: [], full: 'any', by: 'you' };
    // If the AI fails, try the simple reader, and after that they pick by hand.
    try {
      draft = { note, ...(await brain.readNote(m.name, note, this.times)), by: brain.live ? 'ai' : 'script' };
    } catch {
      try {
        draft = { note, ...readByPattern(note), by: 'script' };
      } catch {
        /* by hand */
      }
    }
    if (m.reading === turn) m.draft = draft;
  }

  async #run({ host, member }, a) {
    const d = this.desk,
      live = this.phase === 'live';
    if (HOST_ONLY.includes(a.do) && !host) throw new Error('Only the person who opened the room can do that.');
    const news = text => this.say({ type: 'news', from: 'lab', to: 'all', text });

    if (a.do === 'remove') {
      if (this.phase !== 'lobby') throw new Error('Wait until this round is over.');
      const gone = this.members.find(m => m.id === a.id);
      if (!gone) return;
      this.members = this.members.filter(m => m !== gone);
      for (const ear of this.ears)
        if (ear.who.member === gone) {
          ear.write({ type: 'removed' });
          this.ears.delete(ear);
        }
      return;
    }
    if (a.do === 'start') return this.#start(news);
    if (a.do === 'next') {
      if (this.phase !== 'done') throw new Error('Finish this round first.');
      this.phase = 'lobby';
      this.round++;
      for (const m of this.members) m.ready = false;
      return;
    }
    if (a.do === 'outage') {
      if (!live || !SLOTS.includes(a.slot) || a.slot < d.now) throw new Error('That slot cannot be changed now.');
      const back = d.broken.includes(a.slot);
      if (a.out !== undefined && a.out === back) return; // the same button, pressed twice
      d.broken = back ? d.broken.filter(s => s !== a.slot) : [...d.broken, a.slot];
      news(`Slot ${a.slot} (${this.times[a.slot - 1]}) is ${back ? 'back in service' : 'out of service'}.`);
      return d.settle(back ? 'A slot came back' : 'A slot was lost');
    }
    if (a.do === 'tick') {
      if (!live) throw new Error('The round is not running.');
      const t = d.tick();
      news(t.holder ? `${t.holder} used slot ${t.slot}. It is now locked.` : `Slot ${t.slot} passed unused.`);
      if (d.now > SLOTS.length) {
        this.phase = 'done';
        // Fairness carries over: less than a full result now counts in your
        // favour next time. Groups that left are not owed anything.
        for (const m of this.members) if (d.results[m.id] < FULL && !d.away.includes(m.id)) m.shortfalls++;
        news(`Round ${this.round} is over. Groups without a full result go first in any tie next round.`);
      }
      return;
    }

    // From here on, a person acts for their own group. The host may also mark
    // a group as away, for someone who simply did not turn up.
    const m = member || (host && a.do === 'away' ? this.members.find(x => x.id === a.id) : null);
    if (!m) throw new Error('Only the group itself can do that.');

    if (a.do === 'confirm') {
      const usable = SLOTS.filter(s => Array.isArray(a.usable) && a.usable.includes(s)),
        full = ['any', 'consecutive'].includes(a.full) ? a.full : 'consecutive';
      if (!usable.length) throw new Error('Pick at least one slot you could use.');
      if (this.phase === 'done') throw new Error('This round is over.');
      const note = m.draft?.note ?? m.note,
        was = m.draft;
      if (was?.by === 'ai') {
        this.record?.count(String([was.usable, was.full]) === String([usable, full]) ? 'readRight' : 'readCorrected');
        // What kind of mistake, as a tally. Never the note, the slots or whose it was.
        if (usable.some(s => !was.usable.includes(s))) this.record?.count('fixMissed');
        if (was.usable.some(s => !usable.includes(s))) this.record?.count('fixExtra');
        if (was.full !== full) this.record?.count('fixGap');
      }
      await m.agent.read(note, { usable, full });
      Object.assign(m, { note, terms: { usable, full }, draft: null, ready: true });
      if (!live || !d.lines[m.id]) return;
      this.record?.count('changes');
      const closed = [...d.broken, ...SLOTS.filter(s => s < d.now && d.used[s] !== m.id)];
      const w = await m.agent.withdraw(d.deal[m.id], closed);
      this.say({ type: 'withdraw', from: m.id, to: 'negotiator', text: w.text });
      d.changed(m.id, w);
      return d.settle(`${m.name}'s needs changed`);
    }
    if (a.do === 'cancel') {
      m.draft = null;
      return;
    }
    if (a.do === 'rate') {
      if (this.phase === 'lobby' || m.rated === this.round) return;
      m.rated = this.round;
      this.record?.count(a.fair ? 'fairYes' : 'fairNo');
      const words = clean(a.text, 300);
      if (words) this.record?.comment(words);
      return;
    }
    if (!live) throw new Error('The round is not running.');
    if (a.do === 'away') {
      const back = d.away.includes(m.id);
      // The host and the group may both report it at the same moment.
      if (a.out !== undefined && a.out === back) return;
      d.away = back ? d.away.filter(x => x !== m.id) : [...d.away, m.id];
      news(
        back
          ? `${m.name} is back. It can take back slots that have not started.`
          : `${m.name} can't make it. Its unstarted slots are open for takeover.`,
      );
      return d.settle(`${m.name} ${back ? 'is back' : 'left'}`);
    }
    if (a.do === 'plead') {
      const text = clean(a.text, 400);
      if (!text) throw new Error('Write what you want to say.');
      this.say({ type: 'plea', from: m.id, to: 'negotiator', text });
      const out = await d.hearPlea(m.id, text);
      return this.#hold(out, m.id, out?.want);
    }
    if (a.do === 'counter') {
      const slots = SLOTS.filter(s => Array.isArray(a.slots) && a.slots.includes(s));
      if (!slots.length || slots.length > 2) throw new Error('Pick one or two slots to offer.');
      this.say({
        type: 'counter',
        from: m.id,
        to: 'negotiator',
        text: `Not this deal, please. We could take ${say(slots)} instead.`,
      });
      return this.#hold(await d.counter(m.id, slots), m.id, slots);
    }
    if (a.do === 'reply') {
      const r = this.#open().find(r => r.id === m.id && r.offer === a.offer);
      if (!r) throw new Error('That offer has lapsed, because something changed.');
      this.requests = this.requests.filter(x => x !== r);
      this.say({
        type: 'answer',
        from: m.id,
        to: 'negotiator',
        yes: !!a.yes,
        text: a.yes ? 'Yes, we agree to give way.' : 'No, we would like to keep what we have.',
      });
      if (a.yes) return void (await d.counter(r.by, r.want, [m.id]));
      return this.say({
        type: 'bouncer',
        from: 'bouncer',
        to: r.by,
        text: `${m.name} keeps its time. The deal stands.`,
      });
    }
    throw new Error('Unknown action.');
  }

  async #start(news) {
    if (this.phase !== 'lobby') throw new Error('The round is already running.');
    if (this.members.length < 2) throw new Error('At least two groups need to join first.');
    const waiting = this.members.filter(m => !m.ready);
    if (waiting.length) throw new Error(`Still waiting for ${waiting.map(m => m.name).join(', ')}.`);
    // Draw lots, so that joining first is never an advantage in a dead tie.
    const order = this.members
      .map(m => [randomBytes(4).readUInt32BE(), m])
      .sort((a, b) => a[0] - b[0])
      .map(x => x[1]);
    this.desk = new Coordinator({
      fresh: true,
      emit: e => this.say(e),
      voice: brainFor(this, this.address),
      groups: order.map(({ id, name, shortfalls }) => ({ id, name, shortfalls, booked: [] })),
      lines: Object.fromEntries(
        order.map(({ id, agent }) => [
          id,
          { opening: () => agent.opening(), ask: s => agent.answer(s), vote: (s, r) => agent.vote(s, r) },
        ]),
      ),
    });
    this.phase = 'live';
    news(`Round ${this.round} starts. ${order.map(m => m.name).join(', ')} share six slots of ${this.title}.`);
    await this.desk.open();
    return this.desk.settle(`Round ${this.round} starts`);
  }
}
const brainFor = (room, address) => room.brainFor(address);

// Codes people can read aloud: no letters that look like numbers.
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ';
export const newCode = taken => {
  for (;;) {
    const c = [...randomBytes(4)].map(b => ABC[b % ABC.length]).join('');
    if (!taken(c)) return c;
  }
};
