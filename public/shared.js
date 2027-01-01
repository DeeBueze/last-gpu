// Small helpers used by more than one page.
import { slotWords, OUTCOME } from './core/results.js';
export const $ = id => document.getElementById(id);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

function look(name) {
  document.documentElement.dataset.look = name;
  $('look-name').textContent = name === 'dark' ? 'Light mode' : 'Dark mode';
  try {
    localStorage.setItem('look', name);
  } catch {
    /* not remembered, still works */
  }
}
export function lookSwitch() {
  look(document.documentElement.dataset.look);
  $('look').onclick = () => look(document.documentElement.dataset.look === 'dark' ? 'light' : 'dark');
}

export async function post(path, data) {
  const r = await fetch(path, { method: 'POST', body: JSON.stringify(data) }).catch(() => null);
  const out = await r?.json().catch(() => null);
  if (!r?.ok) throw new Error(out?.error || 'The server did not answer. Check your connection and try again.');
  return out;
}

// One line of a conversation. names maps ids to group names, tones to colours.
const ROLES = { planner: 'Planner', negotiator: 'Negotiator', bouncer: 'Bouncer', lab: 'Lab' };
export function line(e, names, tones = {}) {
  return `<li class="${esc(e.type)}"><span class="from"><i class="${esc(tones[e.from] || '')}"></i>${esc(names[e.from] || ROLES[e.from] || '')}${e.deputy ? "'s deputy" : ''}${e.type === 'plea' ? ' argues' : e.type === 'deal' ? ', final deal' : ''}</span>${esc(e.text)}</li>`;
}

// Who got what, as a list anyone can read. Clock times first when there are any.
export const outcome = (step, tones = {}) =>
  `<ul class="outcome">${step.rows.map(r => `<li><span class="tag ${esc(tones[r.id] || '')}">${esc(r.name)}</span><div><b>${r.slots.length ? esc(r.clock || slotWords(r.slots).replace('s', 'S')) : 'No slot'}</b><small>${r.slots.length && r.clock ? `${esc(slotWords(r.slots).replace('s', 'S'))}. ` : ''}${OUTCOME[r.result]}</small></div></li>`).join('')}</ul>`;
export const reasons = step =>
  `<p><b>What happened:</b> ${esc([step.cause, ...step.changes].join(' '))}</p>${step.why ? `<p><b>Why:</b> ${esc(step.why)}</p>` : ''}${whyEach(step)}`;
// Folded away: the reason for every group, and how widely the planner looked.
export const whyEach = step =>
  step.rows.some(r => r.why)
    ? `<details><summary>Why each group got this</summary>${step.rows.map(r => `<p>${esc(r.why)}</p>`).join('')}${step.tried ? `<p class="small">The planner compared ${step.tried.toLocaleString('en')} ways to share the open slots.</p>` : ''}</details>`
    : '';
