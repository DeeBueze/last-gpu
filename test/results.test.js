import test from 'node:test';
import assert from 'node:assert/strict';
import { steps, asText, clock, announcementIsRight as right, onPoint } from '../public/core/results.js';
import { Coordinator } from '../public/core/coordinator.js';

const times = [9, 10, 11, 12, 13, 14].map(h => `${String(h).padStart(2, '0')}:00 to ${h + 1}:00`);
const rows = [
  { name: 'Bb', slots: [], result: 0 },
  { name: 'hi', slots: [1, 2], result: 2 },
];

test('results: neighbouring slots read as one stretch of time', () => {
  assert.equal(clock([1, 2], times), '09:00 to 11:00');
  assert.equal(clock([1, 4], times), '09:00 to 10:00 and 12:00 to 13:00');
});

test('results: an announcement must name only groups in the room, with their own slots', () => {
  assert.ok(right('Bb has left. hi keeps slots 1 and 2.', rows, []));
  assert.ok(!right('Bb has left. Atlas keeps slots 1 and 2.', rows, []), 'the mistake seen in a real room');
  assert.ok(!right('Bb has left. Atlas and hi keep slots 1 and 2.', rows, []));
  assert.ok(!right('hi keeps slots 1 and 3.', rows, []));
  assert.ok(!right('Everyone is happy.', rows, []), 'the slots must be said');
  assert.ok(!right('hi keeps slots 1 and 2 for a limited result.', rows, []));
  const three = [
    { name: 'Team 3', slots: [3, 4], result: 2 },
    { name: 'Team', slots: [6], result: 1 },
  ];
  assert.ok(right('Slot 5 is out of service. Team 3 keeps slots 3 and 4, and Team now has slot 6.', three, [5]));
  assert.ok(!right('Team keeps slots 3 and 4, and Team 3 now has slot 6.', three, [5]));
});

test('results: a wrong AI announcement is replaced by the plain one', async () => {
  const said = [],
    line = {
      opening: () => null,
      ask: async () => ({ yes: true, text: '' }),
      vote: async () => ({ ok: true, text: '' }),
    };
  const d = new Coordinator({
    groups: [
      { id: 'g1', name: 'Bb', shortfalls: 0, booked: [1, 2] },
      { id: 'g2', name: 'hi', shortfalls: 0, booked: [3, 4] },
    ],
    lines: { g1: line, g2: line },
    voice: { explain: async () => 'Atlas keeps slots 1 and 2.' },
    emit: e => said.push(e),
  });
  await d.settle('test');
  const deal = said.find(e => e.type === 'deal');
  assert.ok(!deal.text.includes('Atlas'));
  assert.match(deal.text, /Bb has slots? \d/);
  assert.match(deal.text, /hi has slots? \d/);
});

test('results: friendly filler with made-up facts is cut from an announcement', () => {
  const rows = [
    { name: 'Atlas', slots: [1], result: 1 },
    { name: 'Boreal', slots: [2, 3], result: 2 },
  ];
  assert.equal(
    onPoint(
      'Hello everyone! Atlas has slot 1. Boreal has slots 2 and 3. Slot 4 is out of service. We have updated the schedule for the upcoming week.',
      rows,
    ),
    'Atlas has slot 1. Boreal has slots 2 and 3. Slot 4 is out of service.',
  );
});

test('results: old and new sessions both become plain steps', () => {
  const names = { g1: 'Bb', g2: 'hi' };
  const path = steps(
    [
      { type: 'news', text: 'Round 1 starts. Bb, hi share six slots.' },
      { type: 'vote', from: 'g1', text: 'Accepted: slot 3 for a limited result.' },
      { type: 'vote', from: 'g2', text: 'Accepted: slots 1 and 2 for a full result.' },
      { type: 'deal', deal: { g1: [3], g2: [1, 2] }, text: 'Done. Bb was level with another group on every rule.' },
      { type: 'news', text: "Bb can't make it." },
      { type: 'propose' },
      { type: 'deal', deal: { g1: [], g2: [1, 2] }, results: { g1: 0, g2: 2 }, because: '', text: 'x' },
    ],
    names,
    times,
  );
  assert.deepEqual(
    path[0].rows.map(r => `${r.name} ${r.result}`),
    ['hi 2', 'Bb 1'],
  );
  assert.match(path[0].why, /^Bb was level/);
  assert.deepEqual(path[1].changes, ['Bb no longer has 11:00 to 12:00 (slot 3).']);
  assert.match(asText(path), /hi: 09:00 to 11:00, slots 1 and 2\. Full result/);
});
