// Eighteen private notes in everyday words, with the correct reading of each.
// Written by hand for this test. Every group's notes fit its original booking.
const c = 'consecutive',
  a = 'any';
export const BANK = {
  atlas: [
    [
      'Our operator is only around for the first three slots. The model must stay loaded, so the full thing needs two hours back to back. One hour gives a small demo.',
      [1, 2, 3],
      c,
    ],
    [
      'We hand the room over once slot 2 finishes. Two hours and we can show everything, one hour and we show a preview.',
      [1, 2],
      a,
    ],
    [
      'Any time before slot 5 is fine. We save our progress as we go, so the two hours can be split however you like.',
      [1, 2, 3, 4],
      a,
    ],
    [
      'Slots 1, 2 and 6 suit us, the rest clash with lectures. If we stop halfway the whole thing has to start over, so the two hours have to touch.',
      [1, 2, 6],
      c,
    ],
    [
      'We are free all day. But our memory cache is wiped whenever someone else uses the machine, so a complete run cannot have another team in the middle.',
      [1, 2, 3, 4, 5, 6],
      c,
    ],
    [
      'Everything except slots 3 and 4, when our supervisor is teaching. Work is saved every ten minutes, gaps do not bother us.',
      [1, 2, 5, 6],
      a,
    ],
  ],
  boreal: [
    [
      'The sensor feed lands just in time for slot 2 and our presenter leaves when slot 5 ends. We save checkpoints, so any two hours will do.',
      [2, 3, 4, 5],
      a,
    ],
    [
      'Nothing before slot 3 please, our data is still uploading. After that we are flexible and can pick up where we left off.',
      [3, 4, 5, 6],
      a,
    ],
    ['Middle of the day only: the third and fourth slots. Two hours for the full map, one for a rough one.', [3, 4], a],
    [
      'We can do 1 through 4. The checkpoint file got damaged last night, so once we start the full job we have to go straight through to the end.',
      [1, 2, 3, 4],
      c,
    ],
    [
      'Slot 1 is out because of the fire drill, and slot 6 is too late for the judges. Otherwise good. Pausing is fine.',
      [2, 3, 4, 5],
      a,
    ],
    [
      'After slot 2 our lab opens, and we stay till close. Our job dies if it is interrupted, one unbroken stretch of two hours or we settle for the short version.',
      [3, 4, 5, 6],
      c,
    ],
  ],
  cobalt: [
    [
      'The software licence runs from slot 4 to the end of the day. An interrupted simulation is lost, so a full one needs two hours on the trot.',
      [4, 5, 6],
      c,
    ],
    [
      'Only the last two hours work, our student has classes until then. Short clip from one, full film from both.',
      [5, 6],
      a,
    ],
    [
      'We are happy with anything from slot 2 on. The simulator resumes from disk, so split hours are no problem.',
      [2, 3, 4, 5, 6],
      a,
    ],
    [
      'Not slot 4, the cooling test is on. Not slot 1 either. The rest is fine but the two hours must follow directly on from each other.',
      [2, 3, 5, 6],
      c,
    ],
    ['Any hour at all. We render in separate halves that get stitched together later.', [1, 2, 3, 4, 5, 6], a],
    [
      'First slot or the final two, nothing in between. We cannot freeze the job and come back to it later.',
      [1, 5, 6],
      c,
    ],
  ],
};
