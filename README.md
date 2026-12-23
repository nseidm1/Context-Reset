<h1 align="center">Context Reset</h1>

<p align="center">
  A Claude Code session clears its own context at a safe break, and picks up where it left off.
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#how-a-reset-goes">How a reset goes</a> ·
  <a href="#what-it-saved">What it saved</a> ·
  <a href="#settings">Settings</a> ·
  <a href="docs/how-it-works.md">How it works</a>
</p>

<p align="center">
  <a href="https://github.com/nseidm1/Context-Reset/actions/workflows/test.yml"><img src="https://github.com/nseidm1/Context-Reset/actions/workflows/test.yml/badge.svg" alt="test"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache-2.0"></a>
</p>

Every turn of a Claude Code session reads the whole conversation so far. In a session that runs for hours, that conversation
grows to hundreds of thousands of tokens, and every later turn reads all of it again, mostly to reach a few lines that still
matter.

Context Reset lets the session itself decide when to start fresh. At a safe break it writes a short handoff (what it is doing,
what is still running, the exact next step), calls one tool, and ends its turn. The plugin clears the conversation and sends
one prompt that brings the session back: read the handoff, expect the background work still running, carry on. The session
is the same one, in the same folder, with the same jobs still going. Only the history it no longer needs is gone.

Over 37 days on one machine running long sessions around the clock, 2,116 resets saved **61 billion tokens** of re-reading,
net of writing the handoffs: about **$11,800** at cache-read prices.

<p align="center">
  <img src="assets/net-saved-by-day.svg" alt="A bar chart of net tokens saved each day from 27 October to 2 December 2026, between 0.4 and 5.4 billion a day, with a running total that reaches 61 billion" width="860">
</p>

## Install

At the prompt of a Claude Code session in a terminal:

```
/plugin install context-reset --marketplace nseidm1/Context-Reset
```

Answer `y` to add the marketplace, then choose a scope (user scope loads it in every session you start). From a shell:

```bash
claude plugin install context-reset --marketplace nseidm1/Context-Reset
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `nseidm1/Context-Reset`,
then **Add plugin**.

The plugin needs nothing else: no account, no key, no server, no dependency. The install ends by saying that some options
are not set yet. That is expected: every option has a default (see [Settings](#settings)), and the plugin works with none of
them set.

## How a reset goes

The session gets one new tool, `reset`. It does not reset on its own; it resets when it chooses to, at a break where nothing
it needs is only in its head.

1. **The session writes its handoff** to `.claude/HANDOFF.md` in its folder, this turn. The handoff is the whole of what the
   next context will know, so it is written for a reader who was not there: the exact next step first, then what is running
   and where each result will land, what is waiting on a person, and what changed.
2. **It calls `reset`** with the handoff's path, the next step, and every background task or agent still running. Then it
   ends its turn.
3. **The plugin runs `/clear`** once the turn has ended.
4. **One prompt brings the session back.** It names the handoff to read, the background work to expect (it survived the
   `/clear`, so its notices still arrive), and the next step.

```mermaid
sequenceDiagram
    participant S as Session
    participant P as context-reset
    participant C as Claude Code
    S->>S: write .claude/HANDOFF.md
    S->>P: reset(handoff, next, background)
    P-->>S: queued: end your turn
    S->>C: turn ends
    C->>P: turn.complete
    P->>C: /clear
    C->>P: session.end (reason: clear)
    P->>C: resume prompt: read the handoff, expect the jobs, continue
    C->>S: the same session, a fresh context
```

A good handoff, for example:

```markdown
# Handoff

Next: rerun `npm test -- auth`; the token refresh fix is in src/auth/refresh.ts and needs that suite green.

Running:
- b7: the full suite, `npm test`, writing to .work/full.log (about 6 min, started 14:02)

Waiting on a person: none.

What changed: refresh.ts retries once on 401; two tests added in tests/auth/refresh.test.ts.
Not yet known: whether the 401 path also hits the websocket reconnect.
```

### When a reset pays, the session is told

You do not need to teach the session when to reset. At the end of each turn the plugin weighs what a reset would save against
what it would cost, and when it pays, it tells the session once that turn, with the numbers. The session still decides
whether it is at a safe break: if it is, it writes the handoff and resets; if not, it ends the turn, and the advice comes
back at a later turn end while a reset still pays.

The weighing uses only what it measures, never a fixed context size:

- **Saved:** the context a reset would drop (the current context minus what a fresh one opens at), re-read on every call
  until the next break. The calls until the next break are this session's median calls per turn.
- **Cost:** the context a fresh session opens at, written to the prompt cache once, at 12.5 times the price of reading it.
  Until a reset in this folder has been measured, it is the session's smallest context plus room for the handoff.
- **Wait, if the next break is cheaper.** When the context grows by *g* tokens a call, resetting at *E* tokens of old context
  costs *E*/2 + cost·*g*/*E* per call. So the plugin waits for a later break whenever that is lower there.

It stays quiet for the first three turns of a session (too little to measure; one is enough once a reset in the folder has been
measured), while a reset is queued, while the loop guard
holds, and while the off switch is on. Set **Say when a reset pays** to off in the plugin's settings to keep resets manual.

### What it refuses, and why

Each refusal tells the session what to do instead.

| It refuses | Because |
| --- | --- |
| A handoff that was not written this turn | An old handoff would bring the session back to a past it has moved on from |
| A handoff anywhere but the one file | The resume reads exactly the file that was checked |
| No next step | The new context must know what to do first |
| No list of background work (`[]` is fine) | A job's notice arriving in a context that never heard of it is how work gets started twice |
| A fourth reset within the hour, while the newest is under 20 minutes old | A bad handoff could otherwise make a session reset itself in a loop |
| Anything, while `.claude/context-reset.off` exists | An off switch you can flip with `touch` |

## What it saved

Measured on one machine running long Claude Code sessions around the clock (a coordinating session, a supervisor loop and
worker sessions), 27 October to 2 December 2026. The data is [`data/savings.json`](data/savings.json); the charts are drawn
from it by `node tools/charts.mjs`.

<p align="center">
  <img src="assets/before-after.svg" alt="A bar chart: the context at a reset was 588 thousand tokens at the 90th percentile and 280 thousand at the median; the handoff read back afterwards was 21 thousand tokens at the median" width="860">
</p>

| | |
| --- | --- |
| Days measured | 37 |
| Resets measured | 2,116 |
| Context at the moment of a reset (1,375 resets) | median 280k tokens, 90th percentile 588k, largest 962k |
| Handoff read back after a reset | median 21k tokens |
| Net tokens saved | 61.5 billion |
| Net saved at cache-read prices | $11,769 (the first two days were not priced) |
| Net saved per reset | about 29 million tokens |

**How a reset is counted.** For each reset: the context of the last turn before it, minus the context of the first turn after
it, for every turn of the window that followed. That is what each of those turns would still have re-read without the reset.
The handoff, written once at the cache-write premium, is subtracted. A reset that could not be paired with both its windows
is left out, never counted as zero.

It is a floor. Only the window right after a reset is counted, and only the gap at its first turn: the growth the old context
would have kept adding is not.

**What it does not show.** These sessions are unusually long-running, with many turns between resets; a short session saves
far less, and a session that never grows large saves nothing. Dollars are what the saved re-reads would have cost at each
model's cache-read rate, which is the cheapest rate a re-read is ever billed at.

## Settings

Every option has a default, so set only the ones you want to change. The plugin's id is `context-reset@context-reset`.

- **In a Claude Code session in a terminal:** `/plugin configure context-reset@context-reset`.
- **While installing, from a shell:** add `--config <option>=<value>` once for each option, for example
  `claude plugin install context-reset --marketplace nseidm1/Context-Reset --config advise=false`.
- **After installing, from a shell** (this is also the way when you use the desktop app): pipe a JSON object of single-line
  strings to `claude plugin configure context-reset@context-reset --values-stdin`. Options you leave out keep their values.
  `claude plugin configure context-reset@context-reset` with no input lists the options and which of them are set.

A session reads the settings when it starts, so a change applies to sessions started after it.

Paths are relative to the session's folder: the folder it was opened in, or where `/cd` took it. A `cd` in the session's
shell does not move it. A session opened in a subfolder of your project looks for its files under that subfolder, so open
every session that shares a handoff in the same folder.

| Setting | Default | What it does |
| --- | --- | --- |
| `handoffFile` | `.claude/HANDOFF.md` | Where the session writes its handoff, relative to the folder the session was opened in |
| `offFile` | `.claude/context-reset.off` | While this file exists, every reset is refused |
| `maxPerHour` | `3` | Resets in an hour before the spacing below applies |
| `minSpacingMinutes` | `20` | Past that count, how old the newest reset must be before another is allowed |
| `resumeNote` | empty | A line added to every resume prompt, such as a command your project runs at the top of a session |
| `handoffs` | empty | More handoff files, each with its own resume line, for a folder shared by sessions in different roles (below) |
| `advise` | on | At the end of a turn, say when a reset pays |

### Several roles in one folder

When sessions in different roles work in the same folder, each keeps its own handoff and starts its own way. List the
extra ones in `handoffs`, as `path => resume line`, separated by `;`:

```bash
echo '{"handoffs": "review/HANDOFF.md => Run the review checklist first; ops/HANDOFF.md => Read ops/RUNBOOK.md first", "advise": "false"}' \
  | claude plugin configure context-reset@context-reset --values-stdin
```

A session resets from whichever of them it wrote this turn, and its resume adds that file's line instead of `resumeNote`
(which stays the main handoff's). The loop guard counts each file on its own. Where headless agents also work in the
folder, switching `advise` off keeps the advice from holding their turns open.

### Remote Control

A `/clear` turns Remote Control off for the session. When people follow the session from the Claude app on their phone, the
session passes `remoteControl: true`, and the resume prompt's first instruction is to turn it back on.

## Develop

```bash
git clone https://github.com/nseidm1/Context-Reset.git
cd Context-Reset
npm test                       # the decisions, with Node alone (no Claude Code needed)
claude plugin validate .       # what the engine will load
claude plugin test .           # the hooks module inside the engine
claude --plugin-dir .          # a session with the plugin loaded from this folder
```

The decisions (what the tool accepts, the loop guard, the resume text) are plain functions in
[`src/core.mjs`](src/core.mjs). [`hooks/register.ts`](hooks/register.ts) only connects them to Claude Code's events. See
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

[Apache 2.0](LICENSE). A Family Office product.
