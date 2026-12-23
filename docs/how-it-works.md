# How it works

Context Reset is one hooks module, [`hooks/register.ts`](../hooks/register.ts), over a file of plain decisions,
[`src/core.mjs`](../src/core.mjs). The module listens to seven of Claude Code's events and does only what the decisions say.

## The seven events

| Event | What the plugin does |
| --- | --- |
| `session.start` | Registers the `reset` tool, with the handoff path from the settings in its description (every one of them, with what each resume adds, when `handoffs` lists more), so the model knows where to write |
| `turn.start` | Notes when the turn began, per session. A handoff counts only if it was written after this |
| `turn.step` | Counts the main loop's model requests this turn (a subagent's requests are not counted) |
| `classic.Stop` | Asks `adviceOf()` whether a reset pays now. If it does, holds the turn open once with the advice; the session decides whether it is at a safe break |
| `tool.call` on `mcp__context-reset__reset` | Asks `decide()`. A refusal goes back to the model with its reason. An acceptance stores a pending reset, keyed by the session |
| `turn.complete` | Books the turn (its calls and the context it ended at). Then, if this session has a pending reset that is fresh (under 30 minutes) and not yet run: marks it run, counts it for the loop guard, and runs `/clear` from a short timer |
| `session.end` with reason `clear` | If the ending session's pending reset has run: deletes it, notes that the next session in this folder measures the reopened context, and submits the one resume prompt from `resumeTextOf()` |

Two details carry the design:

- **`/clear` runs from a timer, not inside the hook.** Claude Code refuses a command run inside a hook the turn is still
  waiting on. A 250 ms timer runs it just after the turn has finished.
- **The resume is tied to the session that queued it.** The plugin's store is shared by every session on the machine, so
  each pending reset is keyed by its session's id, and only that session's `/clear` resumes it. Another session in the same
  folder never clears itself on someone else's reset.

## The loop guard

Resets are counted per handoff file, not per session, because every `/clear` begins a new session id. The handoff is an
absolute path, so the count is per folder too, and where `handoffs` gives sessions in one folder files of their own, one
session's resets never hold another's. After `maxPerHour`
resets (3) inside an hour, another is refused until the newest is `minSpacingMinutes` (20) old. Once it is, a reset is always
allowed again, so a burst of quick resets locks the session out for at most twenty minutes, never a full hour.

## When a reset pays

`planOf()` in `src/core.mjs` is the whole rule, with every input measured:

| Input | Where it comes from |
| --- | --- |
| Context now | `$.session.usage()` at the end of the turn: the tokens the last request was answered over |
| Context a reset reopens at (`after`) | The first request's context in sessions a resume opened in this folder, plus 3,000 tokens for the handoff (median of the last 5). Before any is measured: this session's smallest context plus the same 3,000, which reads high, so the advice leans towards fewer resets |
| Calls until the next break (`H`) | This session's median model requests per turn, over its last 20 turns |
| Growth per call (`g`) | The median of each turn's added context over its requests. A drop (a compaction) is skipped |

With `E` = context now − `after`, a reset **saves** `E × H` tokens of re-reading and **costs** `after × 12.5`: writing the
reopened context to the prompt cache costs 1.25 times the base input price, and reading it costs 0.1 times. It pays when it
saves more than it costs. It waits for a later break when that break is cheaper per call: a cycle that resets at `E` tokens
of old context costs `E/2 + cost·g/E` per call, so resetting now wins only if `E·(E + g·H) ≥ 2·cost·g`.

The advice is given at most once a turn, never while the Stop hook is already holding the turn open, and not at all for
the first three turns, while a reset is queued, while the loop guard holds, or while the off switch is on.

## What survives a reset

| Survives | Does not |
| --- | --- |
| The session's folder, files and git state | The conversation |
| Background shell jobs and agents (their notices arrive in the new context) | Anything the session knew and did not write down |
| Monitors and timers the session started | |
| The plugin's store (pending resets, the loop guard's count) | |

That is why the tool asks for the background list: the resume names each job, so a notice about it arrives in a context
that expects it, and nothing gets started twice.

## Why a handoff, and not a summary

Claude Code's own compaction summarizes the conversation for the model. A handoff is different in who writes it and when:
the session writes it itself, at a break it chooses, in the shape the next step needs. Compaction happens when the context
is full; a reset happens when the work allows it, which can be much earlier and much more often. In the measured sessions,
the context at a reset had a median of 280k tokens and the handoff a median of 21k.

## The decisions, tested

`tests/core.test.mjs` holds every rule above to a check that runs on plain Node: what is accepted, each refusal and its
message, the loop guard at its edges, a stale reset, and the resume text. `tests/engine.test.ts` loads the real module in
Claude Code's own test kit and calls the tool, so the import from `src/core.mjs` and the refusals are checked inside the engine
as well.
