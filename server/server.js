// A small web server with no outside packages. It serves the page, runs one
// private copy of the demo per visitor, and keeps the AI key to itself.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Game } from '../public/core/game.js';
import { createHash, timingSafeEqual } from 'node:crypto';
import { addressOf } from './address.js';
import { Budget } from './budget.js';
import { Archive } from './archive.js';
import { Room, newCode } from './room.js';
import { scriptedBrain } from '../public/core/scripted-brain.js';

const root = fileURLToPath(new URL('..', import.meta.url)),
  pub = join(root, 'public');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
const { aiBrain, chat, problems, troubles } = await import('./ai.js');

// Try the keys before using them. If none works, try again a little later.
let brain = scriptedBrain,
  tried = 0,
  trying = null;
function wakeAI() {
  if (aiBrain.live && brain === aiBrain) return trying;
  brain = scriptedBrain;
  if (!aiBrain.live || Date.now() - tried < 10000) return trying;
  tried = Date.now();
  return (trying = chat('Reply with JSON {"ok": true}', 'ready?').then(
    () => {
      brain = aiBrain;
    },
    () => {},
  ));
}
await wakeAI();

const number = (name, usual) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : usual);
const budget = new Budget({
  perVisitor: number('AI_CALLS_PER_VISITOR_HOUR', 400),
  perDay: number('AI_CALLS_PER_DAY', 6000),
});
const MAX_VISITORS = 200,
  MAX_PER_ADDRESS = 20,
  KEEP = 10 * 60e3;

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain',
};
const visitors = new Map();
const archive = new Archive();

// ---------- live rooms ----------
const rooms = new Map(),
  MAX_ROOMS = 100;
setInterval(() => {
  for (const [c, r] of rooms) if (!r.ears.size && Date.now() - r.touched > 3 * 3600e3) rooms.delete(c);
}, 600e3).unref();

const clock = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function openRoom({ title, start, minutes }, address) {
  if (rooms.size >= MAX_ROOMS || [...rooms.values()].filter(r => r.address === address).length >= 10)
    throw new Error('Too many rooms are open. Try again later.');
  const [h, m] = (/^([01]\d|2[0-3]):[0-5]\d$/.test(start) ? start : '09:00').split(':').map(Number),
    step = [15, 30, 60, 120].includes(minutes) ? minutes : 60;
  const times = [0, 1, 2, 3, 4, 5].map(i => `${clock(h * 60 + m + i * step)} to ${clock(h * 60 + m + (i + 1) * step)}`);
  const room = new Room({
    code: newCode(c => rooms.has(c)),
    title,
    times,
    address,
    brainFor: a => budget.wrap(brain, a),
  });
  room.record = archive.open({
    kind: 'room',
    title: room.title,
    times,
    names: () => Object.fromEntries(room.members.map(m => [m.id, m.name])),
    model: () => brain.label,
  });
  rooms.set(room.code, room);
  return room;
}

// ---------- the study page ----------
const digest = s => createHash('sha256').update(String(s)).digest();
const tries = new Map();
function allowed(password, address) {
  const real = (process.env.HISTORY_PASSWORD || '').trim();
  if (real.length < 8)
    throw Object.assign(
      new Error('The study page is off. Set HISTORY_PASSWORD, at least 8 characters, on the server.'),
      { code: 403 },
    );
  const t = tries.get(address),
    now = Date.now();
  if (t && t.n >= 8 && now - t.at < 600e3)
    throw Object.assign(new Error('Too many wrong passwords. Wait ten minutes.'), { code: 429 });
  if (timingSafeEqual(digest(password), digest(real))) {
    tries.delete(address);
    return;
  }
  if (tries.size > 5000) tries.clear();
  tries.set(address, { n: t && now - t.at < 600e3 ? t.n + 1 : 1, at: now });
  throw Object.assign(new Error('Wrong password.'), { code: 403 });
}
const NAMES = { atlas: 'Atlas', boreal: 'Boreal', cobalt: 'Cobalt' };
const send = (res, code, data) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(data));
};

async function body(req) {
  let s = '';
  for await (const c of req) {
    s += c;
    if (s.length > 5000) throw new Error('Too long');
  }
  return JSON.parse(s || '{}');
}

const server = createServer(async (req, res) => {
  let url, sid;
  try {
    url = new URL(req.url, 'http://x');
    sid = url.searchParams.get('sid') || '';
    res.setHeader('x-content-type-options', 'nosniff');
    if (url.pathname === '/api/health') await wakeAI();
    if (url.pathname === '/api/health')
      return send(res, 200, {
        live: brain.live,
        label: brain.label,
        history: archive.lasting ? archive.problem || 'kept' : 'lost on restart',
        limits: addressOf.source(req),
        ...(brain.live ? troubles() && { recent: troubles() } : { reason: problems() }),
      });
    if (url.pathname.startsWith('/api/room/') || url.pathname === '/api/history') {
      const address = addressOf(req);
      try {
        if (url.pathname === '/api/room/events') {
          const room = rooms.get(url.searchParams.get('code')),
            who = room?.who(url.searchParams.get('token'));
          if (!who) return send(res, 404, { error: 'This room has closed.' });
          if (room.ears.size >= 40) return send(res, 503, { error: 'Busy' });
          res.writeHead(200, {
            'content-type': 'text/event-stream',
            'cache-control': 'no-store',
            'x-accel-buffering': 'no',
          });
          const stop = room.listen(who, e => res.write(`data: ${JSON.stringify(e)}\n\n`)),
            beat = setInterval(() => res.write('data: {"type":"beat"}\n\n'), 20000);
          req.on('close', () => {
            clearInterval(beat);
            stop();
          });
          return;
        }
        if (req.method !== 'POST') return send(res, 405, { error: 'Not allowed' });
        const b = await body(req);
        if (url.pathname === '/api/history') {
          allowed(b.password, address);
          if (b.remove) await archive.remove(String(b.remove));
          return send(res, 200, { lasting: archive.lasting, sessions: await archive.list(), problem: archive.problem });
        }
        if (url.pathname === '/api/room/open') {
          await wakeAI();
          const room = openRoom(b, address);
          return send(res, 200, { code: room.code, token: room.host });
        }
        const room = rooms.get(String(b.code || '').toUpperCase());
        if (!room) return send(res, 404, { error: 'No open room has that code.' });
        if (url.pathname === '/api/room/join')
          return send(res, 200, { code: room.code, token: room.join(b.name, address) });
        const who = room.who(b.token);
        if (!who) return send(res, 403, { error: 'You are not in this room.' });
        if (url.pathname === '/api/room/act') {
          if (b.do === 'read') await wakeAI();
          await room.act(who, b);
          return send(res, 200, { ok: true });
        }
        return send(res, 404, { error: 'Not found' });
      } catch (e) {
        return send(res, e.code >= 400 ? e.code : 400, { error: e.message });
      }
    }
    if (url.pathname === '/api/events') {
      if (!/^[\w-]{8,64}$/.test(sid)) return send(res, 400, { error: 'bad id' });
      const who = addressOf(req);
      let v = visitors.get(sid);
      if (
        !v &&
        (visitors.size >= MAX_VISITORS || [...visitors.values()].filter(x => x.who === who).length >= MAX_PER_ADDRESS)
      )
        return send(res, 503, { error: 'Busy' });
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
      });
      const write = e => res.write(`data: ${JSON.stringify(e)}\n\n`);
      const fresh = !v;
      if (fresh) await wakeAI();
      if (fresh) {
        // Remember what happened since the last reset, so a dropped connection
        // in the middle of a demo picks up where it left off.
        v = { who, past: [], write: null, record: null };
        v.game = new Game(budget.wrap(brain, who), e => {
          if (e.type === 'reset') {
            v.past = [];
            v.record = archive.open({
              kind: 'demo',
              title: 'The demo',
              names: () => NAMES,
              model: () => v.game.brain.label,
            });
          }
          v.record?.event(e);
          v.past.push(structuredClone(e));
          if (v.past.length > 2000) v.past.splice(1, 500);
          v.write?.(e);
        });
        visitors.set(sid, v);
      } else write({ type: 'restore', events: v.past });
      v.write = write;
      clearTimeout(v.gone);
      const beat = setInterval(() => res.write(': still here\n\n'), 20000);
      req.on('close', () => {
        clearInterval(beat);
        if (v.write !== write) return;
        v.write = null;
        v.gone = setTimeout(() => visitors.delete(sid), KEEP);
      });
      if (fresh) await v.game.start();
      return;
    }
    if (url.pathname === '/api/act' && req.method === 'POST') {
      const game = visitors.get(sid)?.game;
      if (!game) return send(res, 404, { error: 'Please refresh the page.' });
      const action = await body(req);
      send(res, 202, { ok: true });
      return await game.act(action);
    }
    const file = normalize(
      join(
        pub,
        { '/': 'index.html', '/room': 'room.html', '/study': 'study.html' }[url.pathname] ||
          decodeURIComponent(url.pathname),
      ),
    );
    if (!file.startsWith(pub + sep)) return send(res, 404, {});
    const data = await readFile(file);
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  } catch (e) {
    if (!res.headersSent) send(res, e.code === 'ENOENT' ? 404 : 400, { error: 'Not found or not valid' });
  }
});

// A redeploy stops this server. Keep the last messages of each conversation.
process.on('SIGTERM', () => {
  const stop = () => process.exit(0);
  setTimeout(stop, 6000).unref();
  archive.flush().then(stop, stop);
});

const port = process.env.PORT || 3000;
server.listen(port, () => {
  console.log(
    `\n  The Last GPU is running. Open http://localhost:${port}\n  ${brain.live ? brain.label : `Running WITHOUT live AI: ${problems()}`}\n`,
  );
});
