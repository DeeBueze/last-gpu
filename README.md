# Who gets the last GPU?

HackOrbit, Problem 5. Three AI agents share one GPU after a slot goes offline. A secretary and bouncer finds the fairest deal by asking yes/no questions. It never reads anyone's private notes.

## Run it

1. Install [Node.js](https://nodejs.org), version 22 or newer.
2. Copy `.env.example`, name the copy `.env`, and paste an OpenAI, Gemini or Mistral key after its name. One is enough. With more than one, the next takes over if the first fails. A Gemini key covers three models, because free ones are sometimes busy for a few seconds.
3. On Windows, double-click `start.bat`. On a Mac or Linux, run `sh start.sh` in this folder.
4. Open http://localhost:3000

The label at the top right says whether live AI is running. Without a key or internet, the demo still works with a simple stand-in script, and says so. "Play recorded AI run" replays a real AI run saved earlier.

There is nothing else to install.

## Put it online

The repository includes `render.yaml`, so [Render](https://render.com) can host it on its free plan. Open `https://render.com/deploy?repo=` followed by this repository's address, sign in with GitHub, and deploy. Then add a key under Environment, named `OPENAI_API_KEY`, `GEMINI_API_KEY` or `MISTRAL_API_KEY`. The key is stored by Render and is never sent to visitors.

Visitors share a limit of 6,000 AI calls a day, and 400 an hour each. Past that the page switches to the stand-in script and says so. Change the limits with `AI_CALLS_PER_DAY` and `AI_CALLS_PER_VISITOR_HOUR`.

A free Render page goes to sleep after 15 quiet minutes and takes about a minute to wake up.

## Use it for real

Press "Use it for real" on the page, or open `/room`. One person opens a room on a shared screen. Two to five groups join from their phones with the code. Each writes its need in its own words, checks what its agent understood, and the secretary shares out six real time slots. Groups can change their needs, leave, come back, argue or offer other slots, and the schedule is worked out again. Anyone who falls short goes first in a tie next round.

Rooms live in the server's memory, so a restart or redeploy closes them.

## Study past sessions

Public messages from the demo and from rooms are saved, and visitors are told so. Private notes are never saved. To read them, open `/study` with a password.

| Setting | What it does |
|---|---|
| `HISTORY_PASSWORD` | Turns on `/study`. At least 8 characters. |
| `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` | Keeps sessions in a free [Upstash](https://upstash.com) database. Without them, sessions are lost when the server restarts. |

## How counteroffers work

A group can answer a deal with "not this, but these slots would work", by picking slots or by saying it in words. Code then decides:

1. The group's own agent must confirm the slots work for it.
2. The planner looks for the fairest schedule with that offer in it. If it is less fair than the current deal, the offer is refused, and the secretary says which rule refused it.
3. If it is just as fair and nobody else gets a worse result, it goes ahead.
4. If it is just as fair but costs one other group, that group is asked. Only its yes makes the swap happen.

The current deal already has the best fairness score, so a counteroffer can only choose between equally fair schedules. The AI can understand an offer, but it cannot approve one.

## What happens when someone goes offline

Each group in the demo has a main agent, which uses AI, and a deputy, which does not.

| | Main agent (AI) | Deputy (simple code) |
|---|---|---|
| Reads the private note | Yes | No. It gets only the usable slots and what a full run takes |
| Keeps the group's slots and answers yes or no | Yes | Yes |
| Handles a new note or changed needs | Yes | No, they wait |
| Objects or makes counteroffers | Yes | No |

- **Main agent offline:** the deputy steps in and the schedule stays as it is. When the main agent returns, the deputy hands over what it was asked, what it agreed and what is waiting. The deputy also steps in by itself if the AI cannot read a new note and the simple reader cannot either.
- **Whole group out:** the slots it has not started are shared among the others. If it returns, it can get back only slots that have not run.

The deputy and the secretary do different jobs. A deputy speaks for one group. The secretary decides between groups.

In live rooms there is no separate deputy. A group's agent keeps answering while the phone is away, and "I can't make it" means the whole group is out.

## Why the deals are the fairest possible

The secretary assumes the best about anything it has not asked. It ranks every way to share the open slots on that basis. When the top schedule depends on no unknown answer, its score is real, and no other schedule can beat it, because every other score was already counted as high as it could be. This holds if agents answer truthfully, and if "fairest" means the brief's three rules, in order.

`npm run every-case` checks that the code does this. It tries every case of three kinds, not a sample. A "need" is any set of usable slots, plus whether a full result takes any two slots, two in a row, or is impossible. There are 158 that differ.

| What was tried | Cases | Less fair than an all-seeing planner | Broken bookings |
|---|---|---|---|
| The brief's bookings and past shortfalls, every set of needs that fits those bookings, and every mix of lost slots among 2 to 6 | 923,521 | 0 | 0 |
| The brief's story: slot 4 lost, then any group's need changes to anything, then any group's need changes again. Both steps are checked | 449,352 | 0 | 0 |
| A new live room with three groups and no past shortfalls: every set of three needs, in one order | 669,920 | 0 | 0 |

That is 2,042,793 cases. It does not cover groups that lie, rooms with four or five groups, or how well the AI reads a note. The random test and the other tests cover some of those.

The counteroffer rules are checked on 400 random labs, not on every case.

## What is where

| File | Job |
|---|---|
| `public/core/agent.js` | One group's agent. Holds its private note. |
| `public/core/guard.js` | Stops an agent's sentence if it hints at the note. |
| `public/core/coordinator.js` | The secretary and bouncer. Runs the negotiation. |
| `public/core/planner.js` | Ranks every possible schedule by the lab's rules. |
| `public/core/record.js` | What the secretary has learned from yes/no answers. |
| `public/core/results.js` | Turns deals into plain results, and checks every announcement. |
| `public/core/rules.js` | The lab's public rules and the final safety check. |
| `server/ai.js` | Every AI call and prompt. |
| `server/server.js` | Serves the page and keeps the AI key private. |
| `server/room.js` | Live rooms for real groups. |
| `server/archive.js` | Saves public conversations. |
| `server/budget.js` | The limits on AI use. |
| `public/style.css` | All colours and layout. |

## Check it

- `npm test` runs the automatic tests. `test/hard-cases.test.js` covers lost slots, returns, contradictions, constant refusals, ties, swaps, and an AI that tries to leak a note.
- `npm run every-case` tries every case described above. It takes about 45 minutes on four processor cores.
- `npm run bench` reruns the 3,000 random emergencies (no AI needed).
- `npm run eval` tests note reading and compares with agents that only chat (needs the key).

## Known limits

- Everything runs in one program, so the separation between agents is enforced by code, not by separate machines. Someone who controls the server could read the notes, and so could the AI service that reads them for the agents.
- A yes/no answer still reveals a little. We count it on screen.
- Lying is not impossible. The sealed notes let the lab check answers afterwards, but not whether a note was true when written.
- The privacy guard looks for known words. A clever paraphrase could pass it. Our agents are not given their note when they write public messages, which is the stronger protection.
- The live AI comparison is small: 24 labs and 18 hand-written notes. It was measured with Mistral's `mistral-medium-latest`, and another model may score differently.
