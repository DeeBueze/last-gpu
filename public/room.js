// The live room, for the shared screen and for each person's phone.
import qrcode from './vendor/qrcode.mjs';
import { steps, clock, slotWords, OUTCOME } from './core/results.js';
import { $, esc, post, line, outcome, reasons, lookSwitch } from './shared.js';

const TONES = ['atlas', 'boreal', 'cobalt', 'tone4', 'tone5'];
const store = {
  get(k) {
    try {
      return JSON.parse(localStorage.getItem(k));
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* fine */
    }
  },
};
let code = '',
  token = '',
  s = null,
  queue = [],
  drawing = false,
  busy = false,
  open = null;
lookSwitch();

// ---------- getting in ----------
const query = new URLSearchParams(location.search);
function enter(c, t, asHost) {
  store.set(`room:${c}:${asHost ? 'host' : 'me'}`, t);
  history.replaceState(null, '', `room?code=${c}${asHost ? '&screen=1' : ''}`);
  code = c;
  token = t;
  connect();
}
const trying = async (box, job) => {
  $(box).textContent = '';
  try {
    await job();
  } catch (e) {
    $(box).textContent = e.message;
  }
};
$('f-join').onsubmit = e => {
  e.preventDefault();
  trying('lobby-error', async () => {
    const r = await post('api/room/join', { code: $('j-code').value.trim(), name: $('j-name').value });
    enter(r.code, r.token, false);
  });
};
$('f-open').onsubmit = e => {
  e.preventDefault();
  trying('lobby-error', async () => {
    const r = await post('api/room/open', {
      title: $('o-title').value,
      start: $('o-start').value,
      minutes: +$('o-min').value,
    });
    enter(r.code, r.token, true);
  });
};

function lobby(message = '') {
  $('room').hidden = true;
  $('lobby').hidden = false;
  $('lobby-error').textContent = message;
}

let es = null,
  heard = 0,
  lostAt = 0,
  met = false,
  closed = false;
function connect() {
  $('lobby').hidden = true;
  $('room').hidden = false;
  listen();
  // A quiet server falls asleep, so a page that is open says hello.
  setInterval(() => fetch('api/health').catch(() => {}), 4 * 60e3);
  // The server sends a beat every 20 seconds. A phone that slept or changed
  // network can hold a dead line without noticing, so check, and dial again.
  setInterval(() => {
    if (!closed && es && Date.now() - heard > 50000) {
      notice('Reconnecting. What you see may be out of date.');
      listen();
    }
  }, 5000);
}
function listen() {
  es?.close();
  heard = Date.now();
  const mine = (es = new EventSource(`api/room/events?code=${code}&token=${encodeURIComponent(token)}`));
  mine.onmessage = m => {
    heard = Date.now();
    met = true;
    lostAt = 0;
    notice('');
    const e = JSON.parse(m.data);
    if (e.type === 'beat') return;
    if (e.type === 'restore') queue = [];
    queue.push(e);
    if (!drawing) pump();
  };
  mine.onerror = () => {
    if (mine !== es || closed) return;
    if (met) notice('Reconnecting. What you see may be out of date.');
    if (mine.readyState === 2) again(mine);
  };
}
// The browser gave up. Ask the server why: is the room gone, or is the server
// only busy or restarting? Keep trying for three minutes.
async function again(was) {
  const stop = new AbortController(),
    r = await fetch(was.url, { signal: stop.signal }).catch(() => null);
  stop.abort();
  lostAt ||= Date.now();
  if (was !== es || closed) return;
  if (r?.status === 404 || Date.now() - lostAt > 180000) return ended();
  setTimeout(
    () => {
      if (was === es && !closed) listen();
    },
    r?.ok ? 0 : 3000,
  );
}
function notice(text, link = false) {
  $('link-state').hidden = !text;
  if ($('link-state').dataset.text !== text) {
    $('link-state').dataset.text = text;
    $('link-state').innerHTML =
      `<p>${esc(text)}</p>${link ? '<a class="main" href="room">Open or join another room</a>' : ''}`;
  }
}
// Keep the last schedule on the screen, so that nobody loses sight of their time.
function ended() {
  closed = true;
  queue = [];
  es.close();
  if (!met) return lobby('That room is not open any more.');
  notice(
    s?.phase === 'lobby'
      ? 'This room has closed. That happens if the server restarts. Please open a new one and join again.'
      : 'This room has closed. That happens if the server restarts. The schedule below is the last one agreed, and it can no longer change here. To carry on, open a new room and join again.',
    true,
  );
  for (const id of ['mine', 'invite', 'host']) $(id).hidden = true;
  document.querySelectorAll('#room button').forEach(b => {
    b.disabled = true;
  });
}

async function pump() {
  drawing = true;
  while (queue.length) {
    const e = queue.shift();
    if (e.type === 'restore') {
      $('log').innerHTML = '';
      log.length = 0;
      e.events.forEach(speak);
      continue;
    }
    if (e.type === 'removed') {
      closed = true;
      es.close();
      lobby('The person who opened the room removed this group.');
      queue = [];
      break;
    }
    if (e.type === 'state') {
      s = e;
      render();
      continue;
    }
    speak(e);
    await new Promise(r => setTimeout(r, e.type === 'answer' || e.type === 'ask' ? 120 : 260));
  }
  drawing = false;
}

const names = () => Object.fromEntries((s?.groups || []).map(g => [g.id, g.name]));
const tones = () => Object.fromEntries((s?.groups || []).map(g => [g.id, TONES[g.colour]]));
const log = [];
function speak(e) {
  log.push(e);
  $('log').insertAdjacentHTML('beforeend', line(e, names(), tones()));
  $('log').scrollTop = $('log').scrollHeight;
  $('saying').textContent = e.text;
  if (e.type === 'deal') result();
}

// ---------- drawing ----------
function result() {
  const last =
    s &&
    s.phase !== 'lobby' &&
    steps(log, names(), s.times)
      .filter(x => x.round === s.round)
      .at(-1);
  $('verdict').innerHTML = last
    ? `<h2>${s.phase === 'done' ? 'Final result' : 'Who has the time now'}</h2>${outcome(last, tones())}${reasons(last)}`
    : esc(
        s?.phase !== 'lobby'
          ? 'The secretary is working out the schedule.'
          : s.round === 1
            ? 'Nobody has a slot yet. The secretary decides once every group is ready.'
            : 'A new round. Groups that fell short last time go first in any tie.',
      );
}
function render() {
  const live = s.phase === 'live',
    lobbying = s.phase === 'lobby',
    g = n =>
      s.groups.find(x => x.id === (n < s.now ? s.used[n] : Object.keys(s.deal).find(id => s.deal[id].includes(n))));
  // Messages that came before the names did, after a reconnection.
  if (log.length) $('log').innerHTML = log.map(e => line(e, names(), tones())).join('');
  $('log').scrollTop = $('log').scrollHeight;
  $('mode').hidden = false;
  $('mode').textContent = s.brain;
  $('mode').className = s.brain.startsWith('Live') ? 'live' : '';
  $('title').textContent = `${s.title}, round ${s.round}`;
  $('slots').innerHTML = s.times
    .map((t, i) => {
      const n = i + 1,
        past = !lobbying && n < s.now,
        dead = s.broken.includes(n) && !past,
        who = dead || lobbying ? null : g(n);
      return `<button type="button" id="s${n}" data-slot="${n}" class="${who ? TONES[who.colour] : dead ? 'broken' : 'free'} ${live && n === s.now ? 'next' : ''}" ${s.host && live && !past ? '' : 'disabled'}><span class="n">Slot ${n}</span><span class="who">${who ? esc(who.name) : dead ? 'Out' : 'Free'}</span><span class="st">${esc(t)}</span></button>`;
    })
    .join('');
  result();

  $('invite').hidden = !(s.host && lobbying);
  $('host').hidden = !(s.host && !lobbying);
  $('tick').hidden = !live;
  $('next').hidden = s.phase !== 'done';
  if (s.host && lobbying) {
    const url = `${location.origin}${location.pathname.replace(/[^/]*$/, '')}room?code=${s.code}`;
    $('code').textContent = s.code;
    $('link').textContent = url.replace(/^https?:\/\//, '');
    const q = qrcode(0, 'M');
    q.addData(url);
    q.make();
    $('qr').innerHTML = q.createSvgTag({ cellSize: 5, margin: 12, scalable: true });
    const late = s.groups.filter(x => !x.ready).map(x => x.name);
    $('waiting').textContent =
      s.groups.length < 2
        ? 'Waiting for at least two groups.'
        : late.length
          ? `Waiting for ${late.join(', ')} to confirm.`
          : 'Everyone is ready.';
  }
  $('people').innerHTML =
    s.groups
      .map(
        x =>
          `<div class="person"><span class="tag ${TONES[x.colour]}">${esc(x.name)}</span><p>${lobbying ? (x.ready ? 'Ready' : 'Writing its note') : x.away ? 'Away' : 'Taking part'}<small>${x.shortfalls ? `Fell short ${x.shortfalls === 1 ? 'once' : `${x.shortfalls} times`} before` : 'Has not fallen short before'}</small></p>${s.host && lobbying ? `<button type="button" id="rm-${x.id}" data-remove="${x.id}">Remove</button>` : s.host && live ? `<button type="button" id="aw-${x.id}" data-away="${x.id}">${x.away ? 'Is back' : 'Did not show up'}</button>` : ''}</div>`,
      )
      .join('') || '<p class="small">Nobody has joined yet.</p>';
  if (s.me) mine();
  lock();
}

// Redraw the panel only if it really changed. Otherwise someone else's move
// would wipe what this person is typing or ticking.
let drawn = null;
function draw(html) {
  if (html === drawn) return false;
  drawn = html;
  $('mine').innerHTML = html;
  return true;
}

// A person's own panel: write, check what the agent understood, then live.
function mine() {
  const me = s.groups.find(x => x.id === s.me.id),
    box = $('mine'),
    live = s.phase === 'live';
  const typed = $('note')?.value;
  box.hidden = false;
  if (s.me.draft) {
    const d = s.me.draft;
    open = null;
    if (
      !draw(`<h2>${d.by !== 'you' ? 'Did your agent get this right?' : 'Choose what you need'}</h2><p>${d.by === 'ai' ? 'Fix anything that is wrong.' : d.by === 'script' ? 'The AI could not read it this time, so this is a simple guess. Check it carefully.' : 'The AI could not read your note this time. Pick by hand, or let it try again.'} Only you can see this.</p>
      <fieldset><legend>Slots you could use</legend><div class="picks">${s.times.map((t, i) => `<label><input type="checkbox" name="use" id="use${i + 1}" value="${i + 1}" ${d.usable.includes(i + 1) ? 'checked' : ''}><span>${i + 1}<small>${esc(t)}</small></span></label>`).join('')}</div></fieldset>
      <fieldset><legend>${d.unsure ? 'Your note did not say: for a full result, two slots' : 'For a full result, two slots'}</legend><label class="check"><input type="radio" name="full" id="full-any" value="any" ${d.full === 'any' ? 'checked' : ''}> can have a gap between them</label><label class="check"><input type="radio" name="full" id="full-row" value="consecutive" ${d.full !== 'any' ? 'checked' : ''}> must be one after the other</label></fieldset>
      <div class="row"><button type="button" class="main" id="yes">That's right</button><button type="button" id="again">Start over</button>${d.by !== 'ai' ? '<button type="button" id="retry">Let the AI try again</button>' : ''}</div>`)
    )
      return;
    $('yes').onclick = () =>
      go({
        do: 'confirm',
        usable: [...document.querySelectorAll('[name=use]:checked')].map(x => +x.value),
        full: document.querySelector('[name=full]:checked').value,
      });
    if ($('retry')) $('retry').onclick = () => go({ do: 'read', text: s.me.draft?.note });
    $('again').onclick = () => {
      open = 'note';
      go({ do: 'cancel' });
    };
    return;
  }
  if (!me.ready && !open) open = s.me.terms ? 'same' : 'note';
  if (me.ready && s.phase === 'lobby' && open !== 'note') open = null;
  if (s.phase === 'done') open = null;
  if (open === 'note') {
    if (
      !draw(
        `<h2>${esc(me.name)}, what do you need?</h2><p>Write it the way you would say it. No other group sees it, and it is not saved. The others do see your agent's yes or no about particular slots. An outside AI service does the reading, so leave out anything truly secret.</p><label for="note" class="sr">Your private note</label><textarea id="note" rows="5" maxlength="700" placeholder="Example: We are free until noon. Our job cannot be paused, so we would like two hours together."></textarea><div class="row"><button type="button" class="main" id="read">Let my agent read it</button>${s.me.terms ? '<button type="button" id="back">Cancel</button>' : ''}</div>`,
      )
    )
      return;
    $('note').value = typed ?? s.me.note;
    $('read').onclick = () => go({ do: 'read', text: $('note').value });
    if ($('back'))
      $('back').onclick = () => {
        open = null;
        mine();
        lock();
      };
    return;
  }
  if (open === 'plead') {
    if (
      !draw(
        '<h2>Tell the secretary</h2><p>Everyone in the room will see this message, and it is saved.</p><label for="note" class="sr">Your message</label><textarea id="note" rows="4" maxlength="400"></textarea><div class="row"><button type="button" class="main" id="send">Send</button><button type="button" id="back">Cancel</button></div>',
      )
    )
      return;
    $('send').onclick = async () => {
      const text = $('note').value;
      open = null;
      if (!(await go({ do: 'plead', text })) && !open) {
        open = 'plead';
        mine();
        lock();
        $('note').value = text;
      }
    };
    $('back').onclick = () => {
      open = null;
      mine();
      lock();
    };
    return;
  }
  if (s.phase === 'lobby') {
    if (
      !draw(
        me.ready
          ? `<h2>${esc(me.name)} is ready</h2><p>Waiting for the round to start.</p><div class="row"><button type="button" id="edit">Change my note</button></div>`
          : `<h2>Do you need the same as last time?</h2><p class="quote">${esc(s.me.note)}</p><div class="row"><button type="button" class="main" id="same">Yes, the same</button><button type="button" id="edit">No, change it</button></div>`,
      )
    )
      return;
    if ($('same'))
      $('same').onclick = () => {
        open = null;
        go({ do: 'confirm', ...s.me.terms });
      };
    $('edit').onclick = () => {
      open = 'note';
      mine();
      lock();
    };
    return;
  }
  if (s.me.request) {
    const r = s.me.request;
    open = null;
    if (
      !draw(
        `<h2>${esc(r.by)} asks you for a swap</h2><p>${esc(r.by)} would take ${slotWords(r.want)}. You would have ${r.slots.length ? `${esc(clock(r.slots, s.times))} (${slotWords(r.slots)})` : 'no slot'}. The rules treat both deals as equally fair, so it is your choice.</p><div class="row"><button type="button" class="main" id="agree" data-offer="${r.offer}">Yes, we agree</button><button type="button" id="keep">No, keep our time</button></div>`,
      )
    )
      return;
    $('agree').onclick = () => go({ do: 'reply', yes: true, offer: r.offer });
    $('keep').onclick = () => go({ do: 'reply', yes: false, offer: r.offer });
    return;
  }
  if (open === 'offer') {
    if (
      !draw(
        `<h2>Offer other slots</h2><p>Pick one or two slots you would take instead. It goes ahead only if it is just as fair.</p><div class="picks">${s.times.map((t, i) => `<label><input type="checkbox" name="offer" id="of${i + 1}" value="${i + 1}" ${i + 1 < s.now || s.broken.includes(i + 1) ? 'disabled' : ''}><span>${i + 1}<small>${esc(t)}</small></span></label>`).join('')}</div><div class="row"><button type="button" class="main" id="send">Send the offer</button><button type="button" id="back">Cancel</button></div>`,
      )
    )
      return;
    $('send').onclick = () => {
      const slots = [...document.querySelectorAll('[name=offer]:checked')].map(x => +x.value);
      open = null;
      go({ do: 'counter', slots });
    };
    $('back').onclick = () => {
      open = null;
      mine();
      lock();
    };
    return;
  }
  const slots = s.deal[me.id] || [],
    at = log.findLastIndex(e => e.type === 'deal'),
    last = steps(log, names(), s.times).at(-1);
  const why = last?.rows.find(r => r.id === me.id && r.result < 2)?.why,
    told = log.slice(at + 1).findLast(e => e.to === me.id && ['bouncer', 'sorted'].includes(e.type));
  if (
    !draw(
      `<h2>${me.away ? 'You are marked as away' : slots.length ? `You have ${esc(clock(slots, s.times))}` : 'No slot for you this round'}</h2><p>${slots.length ? `That is ${slotWords(slots)}. ` : ''}${me.away ? '' : `${OUTCOME[me.result]}.`}</p>${why && !me.away ? `<p><b>Why:</b> ${esc(why)}</p>` : ''}${told ? `<p class="quote">${esc(told.text)}</p>` : ''}` +
        (live
          ? `<div class="row">${me.away ? '' : '<button type="button" class="main" id="edit">My needs changed</button><button type="button" id="offer">Offer other slots</button><button type="button" id="argue">Tell the secretary something</button>'}<button type="button" id="leave">${me.away ? "I'm back" : "I can't make it"}</button></div>`
          : s.me.rated
            ? '<p>Thank you. Your answer helps us improve.</p>'
            : '<label for="note">Did this feel fair? You can say why. Your answer is saved without your name.</label><textarea id="note" rows="2" maxlength="300"></textarea><div class="row"><button type="button" class="main" id="fair">It felt fair</button><button type="button" id="unfair">It felt unfair</button></div>'),
    )
  )
    return;
  if ($('edit'))
    $('edit').onclick = () => {
      open = 'note';
      mine();
      lock();
    };
  if ($('offer'))
    $('offer').onclick = () => {
      open = 'offer';
      mine();
      lock();
    };
  if ($('argue'))
    $('argue').onclick = () => {
      open = 'plead';
      mine();
      lock();
      $('note').focus();
    };
  if ($('leave')) $('leave').onclick = () => go({ do: 'away', out: !me.away });
  for (const k of ['fair', 'unfair'])
    if ($(k)) {
      if (typed) $('note').value = typed;
      $(k).onclick = () => go({ do: 'rate', fair: k === 'fair', text: $('note').value });
    }
}

// ---------- doing ----------
function lock() {
  document.querySelectorAll('#room button').forEach(b => {
    if (!b.closest('#slots')) b.disabled = busy;
  });
}
async function go(a) {
  if (busy || closed) return;
  let fine = true;
  busy = true;
  lock();
  $('room-error').textContent = '';
  try {
    await post('api/room/act', { code, token, ...a });
  } catch (e) {
    fine = false;
    $('room-error').textContent = e.message;
    if (s?.me) mine();
  }
  busy = false;
  lock();
  return fine;
}
$('start').onclick = () => go({ do: 'start' });
$('tick').onclick = () => go({ do: 'tick' });
$('next').onclick = () => go({ do: 'next' });
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(`${location.origin}/room?code=${code}`);
    $('copy').textContent = 'Copied';
  } catch {
    $('copy').textContent = 'Copy it by hand';
  }
};
$('slots').onclick = e => {
  const b = e.target.closest('button');
  if (b && s.host) go({ do: 'outage', slot: +b.dataset.slot, out: !s.broken.includes(+b.dataset.slot) });
};
$('people').onclick = e => {
  const d = e.target.closest('button')?.dataset;
  if (d?.remove) go({ do: 'remove', id: d.remove });
  if (d?.away) go({ do: 'away', id: d.away, out: !s.groups.find(x => x.id === d.away).away });
};

const wanted = (query.get('code') || '').toUpperCase(),
  mineAlready = wanted && store.get(`room:${wanted}:${query.get('screen') ? 'host' : 'me'}`);
if (mineAlready) {
  code = wanted;
  token = mineAlready;
  connect();
} else {
  lobby();
  $('j-code').value = wanted;
  if (wanted) $('j-name').focus();
}
