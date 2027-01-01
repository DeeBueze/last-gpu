# Who gets the last GPU?

HackOrbit, Problem 5. Three AI agents share one GPU after a slot goes offline. A secretary and bouncer finds the fairest deal by asking yes/no questions. It never reads anyone's private notes.

**Where private notes go:** Notes are never passed to the other agents or the secretary, but in this prototype they do not stay local: all the agents run on one server, and an outside AI service reads each note. Running each agent on its own group's computer is the next step. [More on privacy](#how-private-it-really-is)

**Try it:** [last-gpu.onrender.com](https://last-gpu.onrender.com). It can take a minute to wake up.

**Watch the demo video:** [3:41 on Google Drive](https://drive.google.com/file/d/13KB6sgg8599A01yk0OqkS4zD3SBOsYsQ/view)

![The schedule after slot 4 goes offline: every group still gets a result](docs/demo.jpg)

**On this page:** [the problem and our answer](#the-problem-and-our-answer) · [why we save conversations](#why-we-save-conversations) · [try it in three minutes](#try-it-in-three-minutes) · [beyond the brief](#beyond-the-brief-making-it-usable-by-real-people) · [how we tested it](#how-we-tested-it) · [how close it is to real use](#how-close-it-is-to-real-use) · [run it yourself](#run-it)

## The problem and our answer

Atlas, Boreal and Cobalt were each promised two hours on one GPU. Then an hour disappears. Each group has private limits it does not want to share, and somebody has to lose out. Who, and how do you decide without reading everyone's notes?

Sharing six slots is easy for a computer that knows everyone's limits. The hard part is finding the fairest deal **without** knowing them, when asking too much gives secrets away and groups may push for more than their share. So the secretary asks only the questions that could still change the result.

| What the problem asks for | What we built |
|---|---|
| Private needs stay private | Each group has its own agent, and only that agent holds the group's note. The secretary gets yes/no answers |
| A fair result for everyone | Ordinary code ranks every possible schedule by the brief's three rules, in order: serve the most groups, give the most full results, then favour groups that lost out before |
| Real negotiation | Groups can withdraw a promise, object, or offer other slots. Code accepts an offer only if it is exactly as fair |
| Coping with new emergencies | Lost slots, changed needs and absent groups all trigger a new round. Hours already used can never be rewritten |
| Proof, not just a claim | We compare each deal with an all-seeing planner, and check the agents' answers against notes that were sealed when they were written |

When slot 4 goes offline, one question is enough: Atlas gets slots 1 and 2, Boreal 3 and 5, and Cobalt settles for slot 6. When Boreal's checkpoint is then corrupted, Boreal gets 2 and 3, Cobalt gets 5 and 6, and Atlas settles for slot 1. Everyone still gets a result both times.

**What the AI does:** it reads notes written in everyday words, picks which new slots a group offers, works out what an objection means, and words the announcements. **What the AI does not do:** book anything. AI can sound right and be wrong, so bookings are made and checked by ordinary code.

## Why we save conversations

We save what is said in the demo and in live rooms so that we can make the secretary better.

- **What is saved:** the group names, the public messages, the yes/no questions and answers, each deal and its reason, and whether people found it fair, with any comment they add. We also count how often people had to correct what the AI understood, without saving what they corrected.
- **What is never saved:** private notes. The page tells people that the conversation is saved.
- **What we do with it now:** the team reads past sessions on a password-protected page, looks for deals that felt unfair or messages that were unclear, and fixes the secretary by hand. This has already helped: our first saved session is why every announcement is now checked by code.
- **What comes next:** training. With enough real sessions, and people's permission, they could become examples for teaching the AI to understand objections and offers, and to explain deals, better. Nothing is trained on them yet. The fairness rules would stay in ordinary code, so training could never change who deserves a slot.

## Try it in three minutes

1. Press **Take slot 4 offline**, then **Corrupt Boreal's checkpoint**. Open "Why each group got this" after each one.
2. Press **Counteroffer** on Atlas and pick slot 2. It is refused, with the rule that refused it.
3. Press **Rewrite its note** on any group and describe a need in your own words.
4. Press **Send offline** on a group. Its deputy steps in and nothing moves. Then press **Send deputy offline too**, and its hours are shared out.
5. Press **Open the sealed notes** to check every answer that was given.
6. Press **Use it for real** and open a room with friends.

## Beyond the brief: making it usable by real people

The brief describes three made-up groups. We also wanted real groups to be able to use it, so we asked what would go wrong with real people, and built for that.

<img src="docs/phone.jpg" alt="A group's own phone during a live room, with its time, the reason, and its choices" width="300" align="right">

| What happens with real people | What we built |
|---|---|
| They are not Atlas, Boreal and Cobalt | **Live rooms.** Two to five groups join from their own phones with a code or QR code, for any shared thing with six time slots |
| They write the way they talk | The agent reads the note, then shows what it understood. The person can correct it before anything is decided |
| They want to know "why not me?" | **A reason for every group**, naming the rule and what could change the result |
| They want to bargain | **Counteroffers**, by picking slots or in words. If a swap costs someone, that person is asked first |
| Someone drops out or is late | **Deputies** in the demo, and "I can't make it" in rooms. A group that returns can take back hours that have not started |
| Someone lost out last time | Falling short counts in your favour in the next round. Joining first is no advantage, because full ties are settled by lot |
| Phones lose their connection | The page says so and reconnects to the same group. Another person's move does not wipe what you are typing |
| Everyone presses at once | Changes are handled one at a time, and a "yes" counts only for the offer that was on your screen |
| The AI is busy, slow or wrong | Three Gemini models stand in for each other, and OpenAI or Mistral can too if a key is set. Then a simple reader tries, and after that people pick by hand. An announcement with a wrong name or slot is replaced by one written by code |
| The team wants to learn from real use | **Saved sessions.** A password-protected page shows results in plain words, and whether people found the deal fair. Private notes are never saved |
| A public site can be abused | Limits on AI use per visitor and per day, limits on rooms, a limit on password guesses, and keys that never reach the browser |
| People use different screens | Phone and laptop layouts, and a light and dark mode |

This helped. In our first real round, the AI's announcement named Atlas, which was not in the room, and the saved results were hard to read. That is why every announcement is now checked by code, and why results come first and raw data last.

<br clear="right">

## How we tested it

| Check | Result |
|---|---|
| Automatic tests (`npm test`) | 69 pass |
| Every case of three kinds, 2,042,793 in all, no AI | The fairest score every time, and no broken bookings |
| 3,000 random emergencies, no AI | 100% fairest. First come, first served reached 58%, and only crossing out the lost slots 60.6% |
| 400 random labs with counteroffers | Fairness never went down, and nobody lost out without agreeing |
| 100 random storms in live rooms, with 2 to 5 groups | Every screen ended on the same valid schedule |
| Live AI reading 18 notes in everyday wording | 18 right |
| Live AI on 24 labs | 100% fairest, against 58.3% for three AI agents that only chat |
| 30 sly hints at a private note | All stopped by the list of approved words |
| The live site, with live AI | The whole demo, plus a two-phone room with a swap, a changed need and a reload, worked on 1 January 2027 |

The results without AI assume that groups answer truthfully. The live AI samples are small and were measured with Mistral, so treat them as an indication. The live site uses Gemini. The phones in our own tests were browser windows at phone size.

## How close it is to real use

**Ready now:** a small lab or class can open a room, join from phones, and share out six slots. It needs no installing and no accounts. It explains its decisions, and it copes with changes, absences and lost connections.

**What we would do before relying on it every day:**

- Keep rooms open through a server restart, without storing private needs in the open.
- Run each agent on its own group's computer, so that privacy does not depend on one program.
- Add sign-in, so that a group can return from a different phone.
- Allow more than six slots and five groups.
- Move to paid hosting and a paid AI key. The free ones sleep, and are sometimes slow.
- Try it with many more real groups. We have done only a little of that so far.

## How a live room works

Press "Use it for real" on the page, or open `/room`. One person opens a room on a shared screen. Two to five groups join from their phones with the code. Each writes its need in its own words, checks what its agent understood, and the secretary shares out six real time slots. Groups can change their needs, leave, come back, argue or offer other slots, and the schedule is worked out again. Anyone who falls short goes first in a tie next round.

If a phone loses its connection, the page says so and reconnects to the same group. A reload on the same phone does the same.

Rooms live in the server's memory, so a restart or redeploy closes them. Everyone keeps the last agreed schedule on their screen, with a message that the room has closed, and a new room has to be opened. We chose not to save open rooms, because bringing one back would mean storing what each group privately needs.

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

## How private it really is

- **The note itself** is used only by the group's own agent and the AI service that reads it. Agents are not given their note when they write public messages.
- **Notes do not stay local yet.** The brief asks for that, and this prototype does not fully meet it. The agents share one server, which holds each note in memory until the room closes or the demo ends. Notes are never saved to the database.
- **The outside AI service** on the live site is Google's Gemini, on its free plan. [Google's terms](https://ai.google.dev/gemini-api/terms) let it use what is sent on that plan to improve its products in most countries, and people may review it. So please do not put anything truly secret in a note. The room page says this too.
- **The next step** is to run each agent, with its own AI model, on its group's computer. Only the yes/no answers and public messages would then leave it.
- **Public messages** may use only words from a short approved list (`public/core/guard.js`). Anything else is replaced by a plain sentence. We wrote 30 hints that avoid the demo notes' obvious words, such as synonyms, examples and another language. Looking for the note's own words stopped 5 of them. The approved list stops all 30.
- **Yes/no answers do give something away**, and everyone in a room can see them. `npm run inference` measures how much, for an onlooker who reads every answer and knows how the program works:

| Room | Needs that were possible before | Still possible after the first deal, on average | Groups whose slot needs were fully worked out |
|---|---|---|---|
| 2 groups | 115 | 12.5 | 26.8% |
| 3 groups | 115 | 7.1 | 29.8% |
| 5 groups | 115 | 15.2 | 4.1% |

This is about which slots suit a group and whether they must be in a row. It never includes the reason, because no one is asked for it. Random needs are harder to settle than the brief's: after both of its emergencies, 17 needs still fit Atlas, 15 fit Boreal and 31 fit Cobalt. The figures come from 1,000 random rooms of two and of three groups, and 250 of five, with every need equally likely.

## Known limits

- Everything runs in one program, so the separation between agents is enforced by code, not by separate machines. Someone who controls the server could read the notes, and so could the AI service that reads them for the agents.
- Yes/no answers can reveal a group's slot needs, though not its reasons. See the table above.
- Lying is not impossible. The sealed notes let the lab check answers afterwards, but not whether a note was true when written.
- The guard checks the agents' messages, not people's. If someone writes their secret in a message to the secretary, everyone sees it. The page warns them first.
- Code checks the names and slots in an AI announcement, but not every other word. In one live test the AI added "for the upcoming week", which nobody had said. The reason after each announcement is always written by code.
- The live AI comparison is small: 24 labs and 18 hand-written notes. It was measured with Mistral's `mistral-medium-latest`, and another model may score differently.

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
| `public/core/guard.js` | Stops an agent's sentence if it uses a word that is not approved, or one from the note. |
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
| `server/address.js` | Whose request this is, for the limits. |
| `public/style.css` | All colours and layout. |

## Check it

- `npm test` runs the automatic tests. `test/hard-cases.test.js` covers lost slots, returns, contradictions, constant refusals, ties, swaps, and an AI that tries to leak a note.
- `test/pressure.test.js`, part of `npm test`, covers five groups acting at once, offers that cross, lost connections, and 100 random storms of actions. After each storm every screen must show the same valid schedule.
- `npm run inference` measures what the yes/no answers give away.
- `npm run every-case` tries every case described above. It takes about 45 minutes on four processor cores.
- `npm run bench` reruns the 3,000 random emergencies (no AI needed).
- `npm run eval` tests note reading and compares with agents that only chat (needs the key).

## How the idea developed

1. It began as a fourth model acting as secretary and bouncer, sharing slots evenly and covering for anyone offline.
2. We split it into a planner and a negotiator, so that the AI could not invent bookings.
3. "Evenly" became the brief's own fairness rules.
4. The secretary lost access to the private notes. One that sees everything would skip the real problem.
5. Groups gained counteroffers, so that they can choose between equally fair deals.
6. Covering for an absent agent became a deputy inside each group. It is plain code and weaker than the main agent on purpose.
7. Live rooms and saved sessions turned the demo into something real groups can try.

## Credits

What we used that we did not make ourselves:

| What | Made by | Licence or terms |
|---|---|---|
| Montserrat, the font | [The Montserrat Project Authors](https://github.com/JulietaUla/Montserrat) | SIL Open Font License 1.1, in `public/montserrat-license.txt` |
| QR code generator, `public/vendor/qrcode.mjs` | [Kazuhiko Arase](https://github.com/kazuhikoarase/qrcode-generator) | MIT, in `public/vendor/qrcode-license.txt` |
| Live AI | Google Gemini. Our live AI tests used Mistral. OpenAI also works with a key | Online services, each under its own terms |
| Hosting and storage | [Render](https://render.com) and [Upstash](https://upstash.com) | Online services, each under its own terms |
| Computer voice in the demo video | [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) by hexgrad, voice "af_heart" | Apache 2.0 |

- The music in the demo video was generated by our own code, with no samples or recordings.
- The project was built with an AI coding agent, [Claude Code](https://claude.com/claude-code) by Anthropic. It also made the demo video.
- The groups, their needs and the fairness rules come from HackOrbit's Problem 5.
- "QR Code" is a registered trademark of DENSO WAVE INCORPORATED.
