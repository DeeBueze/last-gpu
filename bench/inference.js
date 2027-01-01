// How much does the public conversation give away? An onlooker sees every
// question, answer and offer, and knows exactly how the program works. We count
// how many different needs still fit everything that was said about a group.
// Assumes every possible need is equally likely before anyone speaks.
// Usage: npm run inference
import { SLOTS, FULL, LIMITED, resultFor } from '../public/core/rules.js';
import { Coordinator } from '../public/core/coordinator.js';
import { KEYS, keyOf } from '../public/core/record.js';
import { Agent } from '../public/core/agent.js';
import { Game } from '../public/core/game.js';
import { scriptedBrain } from '../public/core/scripted-brain.js';

let seed = 2027;
const rnd = n => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return Math.floor((seed / 2 ** 32) * n);
};
const table = t => KEYS.map(k => resultFor(t, k)).join('');
const every = kinds => [
  ...new Map(
    Array.from({ length: 63 }, (_, i) => SLOTS.filter(s => ((i + 1) >> (s - 1)) & 1))
      .flatMap(usable => kinds.map(full => ({ usable, full })))
      .map(t => [table(t), t]),
  ).values(),
];
const IN_ROOM = every(['any', 'consecutive']),
  IN_DEMO = every(['any', 'consecutive', 'never']);

// Needs that fit everything the secretary learned, which is all in the open.
const fits = (record, needs, also = () => true) =>
  needs.filter(
    t =>
      also(t) &&
      KEYS.every(k => {
        const v = resultFor(t, k);
        return v >= record.lo[keyOf(k)] && v <= record.hi[keyOf(k)];
      }),
  );
const round = x => Math.round(x * 10) / 10;

async function rooms(size, labs) {
  const sum = { groups: 0, left: 0, exact: 0, hit: 0, questions: 0 };
  for (let n = 0; n < labs; n++) {
    const ids = Array.from({ length: size }, (_, i) => `g${i}`),
      truth = {},
      lines = {},
      opened = {};
    for (const id of ids) {
      truth[id] = IN_ROOM[rnd(IN_ROOM.length)];
      const a = new Agent({ id, name: id }, scriptedBrain);
      await a.read('x', truth[id]);
      lines[id] = {
        opening: async () => (opened[id] = await a.opening()),
        ask: s => a.answer(s),
        vote: (s, r) => a.vote(s, r),
      };
    }
    const d = new Coordinator({
      fresh: true,
      emit() {},
      voice: scriptedBrain,
      groups: ids.map(id => ({ id, name: id, shortfalls: 0, booked: [] })),
      lines,
    });
    await d.open();
    await d.settle('x');
    sum.questions += d.questions;
    for (const id of ids) {
      // An opening offer of one slot also says that no pair works, and that it is the earliest.
      const one = opened[id].slots.length === 1 ? opened[id].slots[0] : 0;
      const left = fits(
        d.records[id],
        IN_ROOM,
        t => !one || (t.usable[0] === one && !KEYS.some(k => resultFor(t, k) === FULL)),
      );
      if (!left.some(t => table(t) === table(truth[id]))) throw new Error('The true need was ruled out');
      sum.groups++;
      sum.left += left.length;
      sum.exact += left.length === 1;
      sum.hit += 1 / left.length;
    }
  }
  return {
    groupsPerRoom: size,
    rooms: labs,
    needsBefore: IN_ROOM.length,
    needsLeftOnAverage: round(sum.left / sum.groups),
    workedOutExactly: round((100 * sum.exact) / sum.groups) + '%',
    bestGuessRight: round((100 * sum.hit) / sum.groups) + '%',
    guessBefore: round(100 / IN_ROOM.length) + '%',
    questionsPerRoom: round(sum.questions / labs),
  };
}

async function demo() {
  const g = new Game(scriptedBrain, () => {});
  await g.start();
  const count = () => Object.fromEntries(g.desk.groups.map(x => [x.name, fits(g.desk.records[x.id], IN_DEMO).length]));
  const before = count();
  await g.act({ do: 'outage', slot: 4 });
  const lost = count();
  await g.act({ do: 'corrupt' });
  return { possibleNeeds: IN_DEMO.length, fitThePublicBooking: before, afterSlot4: lost, afterCheckpoint: count() };
}
const N = Number(process.argv[2]) || 1000;
console.log(
  JSON.stringify({ demo: await demo(), rooms: [await rooms(2, N), await rooms(3, N), await rooms(5, N / 4)] }, null, 1),
);
