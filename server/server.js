// A small web server with no outside packages. It serves the page, runs one
// private copy of the demo per visitor, and keeps the AI key to itself.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Game } from '../public/core/game.js';
import { Budget } from './budget.js';
import { scriptedBrain } from '../public/core/scripted-brain.js';

const root = fileURLToPath(new URL('..', import.meta.url)), pub = join(root, 'public');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
// A pasted key often brings along spaces or quotes.
if (process.env.MISTRAL_API_KEY) process.env.MISTRAL_API_KEY = process.env.MISTRAL_API_KEY.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
const { mistralBrain, chat } = await import('./mistral.js');

// Try the key before using it. If the AI was down, try again a minute later.
let brain = scriptedBrain, why = 'no MISTRAL_API_KEY is set', tried = 0, trying = null;
function wakeAI() {
  if (brain.live || !process.env.MISTRAL_API_KEY || Date.now() - tried < 60000) return trying;
  tried = Date.now();
  return trying = chat('Reply with JSON {"ok": true}', 'ready?', { tries: 2 }).then(() => { brain = mistralBrain; }, e => { why = e.message; });
}
await wakeAI();

const number = (name, usual) => Number(process.env[name]) > 0 ? Number(process.env[name]) : usual;
const budget = new Budget({ perVisitor: number('AI_CALLS_PER_VISITOR_HOUR', 400), perDay: number('AI_CALLS_PER_DAY', 6000) });
const MAX_VISITORS = 200, MAX_PER_ADDRESS = 20, KEEP = 10 * 60e3;
// Behind a host's proxy the visitor's address is in this header. It can be
// faked, which is why the daily limit for everyone exists as well.
const addressOf = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0].trim().slice(0, 64);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const visitors = new Map();
const send = (res, code, data) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };

async function body(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 5000) throw new Error('Too long'); }
  return JSON.parse(s || '{}');
}

const server = createServer(async (req, res) => {
  let url, sid;
  try {
    url = new URL(req.url, 'http://x'); sid = url.searchParams.get('sid') || '';
    res.setHeader('x-content-type-options', 'nosniff');
    if (url.pathname === '/api/health') await wakeAI();
    if (url.pathname === '/api/health') return send(res, 200, { live: brain.live, label: brain.label, ...(!brain.live && { reason: why }) });
    if (url.pathname === '/api/events') {
      if (!/^[\w-]{8,64}$/.test(sid)) return send(res, 400, { error: 'bad id' });
      const who = addressOf(req);
      let v = visitors.get(sid);
      if (!v && (visitors.size >= MAX_VISITORS || [...visitors.values()].filter(x => x.who === who).length >= MAX_PER_ADDRESS)) return send(res, 503, { error: 'Busy' });
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      const write = e => res.write(`data: ${JSON.stringify(e)}\n\n`);
      const fresh = !v;
      if (fresh) {
        // Remember what happened since the last reset, so a dropped connection
        // in the middle of a demo picks up where it left off.
        v = { who, past: [], write: null };
        v.game = new Game(budget.wrap(brain, who), e => {
          if (e.type === 'reset') v.past = [];
          v.past.push(structuredClone(e));
          if (v.past.length > 2000) v.past.splice(1, 500);
          v.write?.(e);
        });
        visitors.set(sid, v);
      } else write({ type: 'restore', events: v.past });
      v.write = write; clearTimeout(v.gone);
      const beat = setInterval(() => res.write(': still here\n\n'), 20000);
      req.on('close', () => {
        clearInterval(beat);
        if (v.write !== write) return;
        v.write = null; v.gone = setTimeout(() => visitors.delete(sid), KEEP);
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
    const file = normalize(join(pub, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname)));
    if (!file.startsWith(pub + sep)) return send(res, 404, {});
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  } catch (e) { if (!res.headersSent) send(res, e.code === 'ENOENT' ? 404 : 400, { error: 'Not found or not valid' }); }
});

const port = process.env.PORT || 3000;
server.listen(port, () => {
  console.log(`\n  The Last GPU is running. Open http://localhost:${port}\n  ${brain.live ? brain.label : `Running WITHOUT live AI: ${why}`}\n`);
});
