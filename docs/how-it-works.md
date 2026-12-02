# How it works

Context Reset is one hooks module, [`hooks/register.ts`](../hooks/register.ts), over a file of plain decisions,
[`src/core.mjs`](../src/core.mjs). The module listens to five of Claude Code's events and does only what the decisions say.

## The five events

| Event | What the plugin does |
| --- | --- |
| `session.start` | Registers the `reset` tool, with the handoff path from the settings in its description, so the model knows where to write |
| `turn.start` | Notes when the turn began, per session. A handoff counts only if it was written after this |
| `tool.call` on `mcp__context-reset__reset` | Asks `decide()`. A refusal goes back to the model with its reason. An acceptance stores a pending reset, keyed by the session |
| `turn.complete` | If this session has a pending reset that is fresh (under 30 minutes) and not yet run: marks it run, counts it for the loop guard, and runs `/clear` from a short timer |
| `session.end` with reason `clear` | If the ending session's pending reset has run: deletes it, and submits the one resume prompt from `resumeTextOf()` |

Two details carry the design:

- **`/clear` runs from a timer, not inside the hook.** Claude Code refuses a command run inside a hook the turn is still
  waiting on. A 250 ms timer runs it just after the turn has finished.
- **The resume is tied to the session that queued it.** The plugin's store is shared by every session on the machine, so
  each pending reset is keyed by its session's id, and only that session's `/clear` resumes it. Another session in the same
  folder never clears itself on someone else's reset.

## The loop guard

Resets are counted per project folder, not per session, because every `/clear` begins a new session id. After `maxPerHour`
resets (3) inside an hour, another is refused until the newest is `minSpacingMinutes` (20) old. Once it is, a reset is always
allowed again, so a burst of quick resets locks the session out for at most twenty minutes, never a full hour.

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
