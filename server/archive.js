// Saved conversations, for studying afterwards. Only public messages are kept.
// Private notes never reach this file: it copies an approved list of event
// types and fields, so anything new stays out until someone adds it here.
//
// With an Upstash Redis address and token the records last. Without them they
// live in memory and disappear when the server restarts.
import { randomUUID } from 'node:crypto';

const KEEP = [
  'news',
  'ask',
  'answer',
  'propose',
  'vote',
  'deal',
  'plea',
  'sorted',
  'bouncer',
  'withdraw',
  'audit',
  'counter',
  'request',
  'handover',
];
const env = n =>
  (process.env[n] || '')
    .trim()
    .replace(/^(["'])(.*)\1$/, '$2')
    .trim();
const MAX = 500;

export class Archive {
  #memory = new Map();
  #timers = new Map();
  constructor({ url = env('UPSTASH_REDIS_REST_URL'), token = env('UPSTASH_REDIS_REST_TOKEN'), wait = 2500 } = {}) {
    Object.assign(this, { url, wait, problem: '' });
    this.auth = token;
  }
  get lasting() {
    return !!(this.url && this.auth);
  }

  async #redis(...command) {
    const r = await fetch(this.url, {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: { authorization: `Bearer ${this.auth}`, 'content-type': 'application/json' },
      body: JSON.stringify(command),
    });
    if (!r.ok) throw new Error(`Storage answered ${r.status}`);
    return (await r.json()).result;
  }

  // A notebook for one session. Nothing is stored until something happens.
  open({ kind, title, names, model, times }) {
    const s = {
      id: randomUUID(),
      kind,
      title,
      times,
      started: new Date().toISOString(),
      updated: null,
      names: {},
      model: '',
      events: [],
      comments: [],
      counts: {},
    };
    const save = () => {
      s.updated = new Date().toISOString();
      s.names = names();
      s.model = model();
      this.#memory.delete(s.id);
      this.#memory.set(s.id, s);
      while (this.#memory.size > MAX) this.#memory.delete(this.#memory.keys().next().value);
      if (this.lasting && !this.#timers.has(s.id))
        this.#timers.set(
          s.id,
          setTimeout(() => {
            this.#timers.delete(s.id);
            this.#store(s);
          }, this.wait).unref(),
        );
    };
    const count = k => {
      s.counts[k] = (s.counts[k] || 0) + 1;
    };
    return {
      event(e) {
        if (!KEEP.includes(e.type) || s.events.length >= 600) return;
        const { type, from, to, text, slots, yes, kind: sort, deal, results, because, whys, tried, deputy } = e;
        s.events.push({
          at: Date.now(),
          type,
          from,
          to,
          text: String(text || '').slice(0, 600),
          slots,
          yes,
          sort,
          deal: deal && structuredClone(deal),
          results: results && { ...results },
          because,
          whys: whys && { ...whys },
          tried,
          deputy,
        });
        if (type === 'deal') count('deals');
        if (type === 'ask') count('questions');
        if (type === 'plea') count('pleas');
        if (type === 'counter') count('counters');
        save();
      },
      count(k) {
        count(k);
        save();
      },
      comment(text) {
        if (s.comments.length < 50) s.comments.push(text);
        save();
      },
    };
  }

  async #store(s) {
    try {
      await this.#redis('SET', `session:${s.id}`, JSON.stringify(s));
      await this.#redis('ZADD', 'sessions', Date.parse(s.started), s.id);
      this.problem = '';
    } catch (e) {
      this.problem = e.message;
    }
  }

  // Save whatever is still waiting, for when the server is told to stop.
  flush() {
    return Promise.all(
      [...this.#timers].map(([id, t]) => {
        clearTimeout(t);
        this.#timers.delete(id);
        return this.#store(this.#memory.get(id));
      }),
    );
  }

  async list() {
    const all = new Map();
    if (this.lasting) {
      try {
        const ids = await this.#redis('ZREVRANGE', 'sessions', 0, 199);
        if (ids.length)
          for (const text of await this.#redis('MGET', ...ids.map(i => `session:${i}`)))
            if (text) {
              const s = JSON.parse(text);
              all.set(s.id, s);
            }
        this.problem = '';
      } catch (e) {
        this.problem = e.message;
      }
    }
    for (const s of this.#memory.values()) all.set(s.id, s);
    return [...all.values()].sort((a, b) => b.started.localeCompare(a.started)).slice(0, 200);
  }

  async remove(id) {
    clearTimeout(this.#timers.get(id));
    this.#timers.delete(id);
    this.#memory.delete(id);
    if (this.lasting) {
      await this.#redis('DEL', `session:${id}`);
      await this.#redis('ZREM', 'sessions', id);
    }
  }
}
