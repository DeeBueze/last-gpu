// Reads saved conversations, after a password. Shows patterns first, then any
// single session in full.
import { steps, asText } from './core/results.js';
import { $, esc, post, line, outcome, whyEach, lookSwitch } from './shared.js';
lookSwitch();
let all = [],
  kind = 'all',
  chosen = null,
  password = '';

async function load(extra = {}) {
  const r = await post('api/history', { password, ...extra });
  all = r.sessions;
  $('f-pass').hidden = true;
  $('study').hidden = false;
  $('storage').textContent = r.problem
    ? `Saved storage has a problem (${r.problem}), so older sessions may be missing.`
    : r.lasting
      ? 'Sessions are kept in lasting storage.'
      : 'No lasting storage is connected. These sessions disappear whenever the server restarts or falls asleep.';
  draw();
}
$('f-pass').onsubmit = async e => {
  e.preventDefault();
  $('error').textContent = '';
  password = $('pass').value;
  try {
    await load();
  } catch (x) {
    $('error').textContent = x.message;
  }
};
const again = extra =>
  load(extra).catch(x => {
    $('storage').textContent = x.message;
  });

const shown = () => all.filter(s => kind === 'all' || s.kind === kind);
const sum = k => shown().reduce((n, s) => n + (s.counts[k] || 0), 0);
const share = (a, b) => (b ? `${a} of ${b}` : 'None yet');
const when = t => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function draw() {
  const deals = sum('deals'),
    fair = sum('fairYes'),
    read = sum('readRight');
  $('sums').innerHTML = [
    [shown().length, 'sessions'],
    [deals, 'deals made'],
    [deals ? (sum('questions') / deals).toFixed(1) : '0', 'questions per deal'],
    [share(fair, fair + sum('fairNo')), 'people said it felt fair'],
    [share(read, read + sum('readCorrected')), 'notes the AI read right first time'],
    [sum('pleas'), 'times someone argued'],
  ]
    .map(([a, b]) => `<div><b>${a}</b><span>${b}</span></div>`)
    .join('');
  const fixes = [
    ['fixGap', 'whether the two slots can have a gap'],
    ['fixMissed', 'a slot the AI left out'],
    ['fixExtra', 'a slot the AI should not have included'],
  ]
    .filter(([k]) => sum(k))
    .map(([k, t]) => `${t} (${sum(k)})`);
  $('fixes').textContent = fixes.length ? `What people corrected in the AI's reading: ${fixes.join(', ')}.` : '';
  for (const k of ['all', 'room', 'demo']) $(`f-${k}`).className = k === kind ? 'main' : '';
  $('list').innerHTML =
    shown()
      .map(
        s =>
          `<button type="button" data-id="${esc(s.id)}" class="${s.id === chosen ? 'main' : ''}"><b>${esc(s.kind === 'room' ? s.title : 'Demo')}</b><span>${esc(when(s.started))}</span><span>${esc(Object.values(s.names).join(', '))}</span></button>`,
      )
      .join('') || '<p class="small">Nothing saved yet. Play the demo or run a room, then refresh.</p>';
  const s = all.find(s => s.id === chosen),
    path = s ? steps(s.events, s.names, s.times) : [],
    end = path.at(-1);
  const tones = s
    ? Object.fromEntries(
        Object.keys(s.names).map((id, i) => [id, ['atlas', 'boreal', 'cobalt', 'tone4', 'tone5'][i % 5]]),
      )
    : {};
  $('s-title').textContent = s
    ? `${s.kind === 'room' ? s.title : 'Demo'}, ${when(s.started)}`
    : 'Pick a session to see its result';
  $('talk').hidden = !s;
  $('log').innerHTML = s ? s.events.map(e => line(e, s.names, tones)).join('') : '';
  if (!s) {
    $('s-info').innerHTML = '';
    return;
  }
  $('s-info').innerHTML =
    `${end ? `<h3>Final result</h3>${outcome(end, tones)}${end.why ? `<p><b>Why:</b> ${esc(end.why)}</p>` : ''}${whyEach(end)}` : '<p>No deal was made in this session.</p>'}
    ${path.length > 1 ? `<h3>How it got there</h3><ol class="path">${path.map(p => `<li>${esc([p.round > 1 && p.cause === 'The round started.' ? `Round ${p.round} started.` : p.cause, ...(p.changes.length ? p.changes : p.rows.map(r => `${r.name}: ${r.clock || (r.slots.length ? `slots ${r.slots.join(' and ')}`.replace(/^slots (\d)$/, 'slot $1') : 'no slot')}.`))].join(' '))}</li>`).join('')}</ol>` : ''}
    ${s.comments.length ? `<h3>What people said about it</h3>${s.comments.map(c => `<p class="quote">${esc(c)}</p>`).join('')}` : ''}
    <div class="row"><button type="button" id="copy-one" class="main">Copy these results</button><button type="button" id="delete">Delete</button></div><p class="small">${esc(s.model)}. ${s.counts.questions || 0} questions asked, ${s.counts.changes || 0} notes changed.</p>`;
  $('copy-one').onclick = () => copy('copy-one', `${$('s-title').textContent}\n\n${asText(path)}`);
  $('delete').onclick = () => {
    if ($('delete').textContent === 'Delete') {
      $('delete').textContent = 'Really delete?';
      return;
    }
    chosen = null;
    again({ remove: s.id });
  };
}
async function copy(id, text) {
  const was = $(id).textContent;
  try {
    await navigator.clipboard.writeText(text);
    $(id).textContent = 'Copied';
  } catch {
    $(id).textContent = 'Could not copy';
  }
  setTimeout(() => {
    if ($(id)) $(id).textContent = was;
  }, 1500);
}
$('list').onclick = e => {
  const b = e.target.closest('button');
  if (b) {
    chosen = b.dataset.id;
    draw();
  }
};
for (const k of ['all', 'room', 'demo'])
  $(`f-${k}`).onclick = () => {
    kind = k;
    draw();
  };
$('reload').onclick = () => again();
$('copy-all').onclick = () => copy('copy-all', JSON.stringify(shown(), null, 1));
