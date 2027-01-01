// Reads saved conversations, after a password. Shows patterns first, then any
// single session in full.
import { $, esc, post, line, lookSwitch } from './shared.js';
lookSwitch();
let all = [], kind = 'all', chosen = null, password = '';

async function load(extra = {}) {
  const r = await post('api/history', { password, ...extra });
  all = r.sessions;
  $('f-pass').hidden = true; $('study').hidden = false;
  $('storage').textContent = r.problem ? `Saved storage has a problem (${r.problem}), so older sessions may be missing.` : r.lasting ? 'Sessions are kept in lasting storage.' : 'No lasting storage is connected. These sessions disappear whenever the server restarts or falls asleep.';
  draw();
}
$('f-pass').onsubmit = async e => { e.preventDefault(); $('error').textContent = ''; password = $('pass').value; try { await load(); } catch (x) { $('error').textContent = x.message; } };
const again = extra => load(extra).catch(x => { $('storage').textContent = x.message; });

const shown = () => all.filter(s => kind === 'all' || s.kind === kind);
const sum = k => shown().reduce((n, s) => n + (s.counts[k] || 0), 0);
const share = (a, b) => b ? `${a} of ${b}` : 'None yet';
const when = t => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function draw() {
  const deals = sum('deals'), fair = sum('fairYes'), read = sum('readRight');
  $('sums').innerHTML = [[shown().length, 'sessions'], [deals, 'deals made'], [deals ? (sum('questions') / deals).toFixed(1) : '0', 'questions per deal'], [share(fair, fair + sum('fairNo')), 'people said it felt fair'], [share(read, read + sum('readCorrected')), 'notes the AI read right first time'], [sum('pleas'), 'times someone argued']].map(([a, b]) => `<div><b>${a}</b><span>${b}</span></div>`).join('');
  for (const k of ['all', 'room', 'demo']) $(`f-${k}`).className = k === kind ? 'main' : '';
  $('list').innerHTML = shown().map(s => `<button type="button" data-id="${esc(s.id)}" class="${s.id === chosen ? 'main' : ''}"><b>${esc(s.kind === 'room' ? s.title : 'Demo')}</b><span>${esc(when(s.started))}</span><span>${s.counts.deals || 0} deals</span></button>`).join('') || '<p class="small">Nothing saved yet. Play the demo or run a room, then refresh.</p>';
  const s = all.find(s => s.id === chosen);
  $('s-title').textContent = s ? `${s.kind === 'room' ? s.title : 'Demo'}, ${when(s.started)}` : 'Pick a session';
  $('s-info').innerHTML = s ? `<p class="small">${esc(Object.values(s.names).join(', '))}. ${esc(s.model)}. ${s.counts.questions || 0} questions, ${s.counts.changes || 0} changed notes.</p>${s.comments.map(c => `<p class="quote">${esc(c)}</p>`).join('')}<div class="row"><button type="button" id="copy-one">Copy as text</button><button type="button" id="delete">Delete</button></div>` : '';
  const tones = s ? Object.fromEntries(Object.keys(s.names).map((id, i) => [id, ['atlas', 'boreal', 'cobalt', 'tone4', 'tone5'][i % 5]])) : {};
  $('log').innerHTML = s ? s.events.map(e => line(e, s.names, tones)).join('') : '';
  if (!s) return;
  $('copy-one').onclick = () => copy('copy-one', s.events.map(e => `${s.names[e.from] || e.from}: ${e.text}`).join('\n'));
  $('delete').onclick = () => { if ($('delete').textContent === 'Delete') { $('delete').textContent = 'Really delete?'; return; } chosen = null; again({ remove: s.id }); };
}
async function copy(id, text) { const was = $(id).textContent; try { await navigator.clipboard.writeText(text); $(id).textContent = 'Copied'; } catch { $(id).textContent = 'Could not copy'; } setTimeout(() => { if ($(id)) $(id).textContent = was; }, 1500); }
$('list').onclick = e => { const b = e.target.closest('button'); if (b) { chosen = b.dataset.id; draw(); } };
for (const k of ['all', 'room', 'demo']) $(`f-${k}`).onclick = () => { kind = k; draw(); };
$('reload').onclick = () => again();
$('copy-all').onclick = () => copy('copy-all', JSON.stringify(shown(), null, 1));
