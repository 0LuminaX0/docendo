# Docendo

Learning by teaching: a learner reads a short lesson on multi-armed bandits, teaches it to Kai, an AI classmate who only knows what it is told, practises, and takes a final test. Built for CS-411 Digital Education (EPFL). What it does and how to run it: [README.md](README.md). The analysis: [analysis/README.md](analysis/README.md).

## The study

A conceptual replication of Okita and Schwartz (2013), Experiment 2. Both conditions read the same lesson and teach Kai the same way. Only the practice differs:

- **Direct feedback:** the learner solves the problems.
- **Recursive feedback:** Kai solves the same problems from its notebook, and the learner corrects it.

Each problem has two tries in both conditions.

Say *condition* or *option*; *arm* is only the bandit term. Kai is the tutee, the learner is the human who teaches.

## Layout

- `app/`, `components/`: pages, API routes and interface (Next.js App Router)
- `engine/tutor/`: Kai (judge, policy, writer, solver), plain TypeScript without Next imports
- `content/`: schemas, validation and bundling of a topic
- `topics/<slug>/`: one topic's lesson, facts, questions, problems and tests; registered in `lib/server/topics.ts`
- `lib/`: shared code; `lib/server/` runs on the server only, `lib/client/` in the browser
- `scripts/`, `tests/`, `analysis/`, `report/`

## Rules for the code

- Keys, test answers, practice solutions and lesson facts stay on the server (`lib/server/`, API routes). Never use `NEXT_PUBLIC_` for them.
- The browser never calls the model provider. API routes validate their input with zod, check the session token and are rate-limited.
- Kai's writer and solver see the notebook, never the lesson's facts. Code decides when Kai can be right.
- Every verdict of the judge quotes the learner word for word; code drops a quote it can't find in the message.
- Without a model key the app runs in demo mode, and the whole flow must keep working there.
- A topic's content belongs in its pack, not in the app's code.
- What learners write, session ids and participant numbers never go into git. `data/` and `.data/` are ignored.
- Text meets WCAG AA contrast, everything works by keyboard, and motion respects `prefers-reduced-motion`.

## Commands

```
pnpm dev
pnpm test && pnpm typecheck
pnpm build && pnpm e2e                         # a whole session in a headless browser, in demo mode
pnpm content validate bandits                  # after changing a topic
pnpm content bundle bandits                    # builds what the app reads
pnpm chat --demo                               # talk to Kai in the terminal
pnpm eval:judge | eval:solver | eval:sim       # compare models before switching one (uses credits)
```
