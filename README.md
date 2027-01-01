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

Press "Use it for real" on the page, or open `/room`. One person opens a room on a shared screen. Two to five groups join from their phones with the code. Each writes its need in its own words, checks what its agent understood, and the secretary shares out six real time slots. Groups can change their needs, leave, come back or argue, and the schedule is worked out again. Anyone who falls short goes first in a tie next round.

Rooms live in the server's memory, so a restart or redeploy closes them.

## Study past sessions

Public messages from the demo and from rooms are saved, and visitors are told so. Private notes are never saved. To read them, open `/study` with a password.

| Setting | What it does |
|---|---|
| `HISTORY_PASSWORD` | Turns on `/study`. At least 8 characters. |
| `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` | Keeps sessions in a free [Upstash](https://upstash.com) database. Without them, sessions are lost when the server restarts. |

## What is where

| File | Job |
|---|---|
| `public/core/agent.js` | One group's agent. Holds its private note. |
| `public/core/guard.js` | Stops an agent's sentence if it hints at the note. |
| `public/core/coordinator.js` | The secretary and bouncer. Runs the negotiation. |
| `public/core/planner.js` | Ranks every possible schedule by the lab's rules. |
| `public/core/record.js` | What the secretary has learned from yes/no answers. |
| `public/core/rules.js` | The lab's public rules and the final safety check. |
| `server/ai.js` | Every AI call and prompt. |
| `server/server.js` | Serves the page and keeps the AI key private. |
| `server/room.js` | Live rooms for real groups. |
| `server/archive.js` | Saves public conversations. |
| `server/budget.js` | The limits on AI use. |
| `public/style.css` | All colours and layout. |

## Check it

- `npm test` runs the automatic tests.
- `npm run bench` reruns the 3,000 random emergencies (no AI needed).
- `npm run eval` tests note reading and compares with agents that only chat (needs the key).

## Known limits

- Everything runs in one program, so the separation between agents is enforced by code, not by separate machines.
- A yes/no answer still reveals a little. We count it on screen.
- Lying is not impossible. The sealed notes let the lab check answers afterwards, but not whether a note was true when written.
- The privacy guard looks for known words. A clever paraphrase could pass it. Our agents are not given their note when they write public messages, which is the stronger protection.
- The live AI comparison is small: 24 labs and 18 hand-written notes. It was measured with Mistral's `mistral-medium-latest`, and another model may score differently.
