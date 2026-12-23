import type { Register } from 'claude-code';
import { update } from 'claude-code';
import type { Turn } from '../types';
import {
  adviceOf,
  cappedUntil,
  decide,
  handoffListOf,
  handoffOf,
  handoffsIn,
  HANDOFF_TOKENS,
  isDue,
  recordReopen,
  recordTurn,
  resolveIn,
  resumeTextOf,
  recentOf,
  settingsOf,
  STALE_MS,
} from '../src/core.mjs';

// context-reset: a session clears its own context at a safe break and picks up where it left off.
//
//   1. The session writes a handoff file this turn (what it is doing, what is running, the next step).
//   2. It calls the reset tool with that path, the next step and every background job still running, then ends its turn.
//   3. turn.complete: the engine runs /clear (from a timer: a command is refused inside a hook the turn waits on).
//   4. session.end with reason 'clear': one prompt brings the session back, naming the handoff, the jobs and the next step.
//
// Background work survives an in-place /clear, so its notices reach the new context; the resume says to expect them.
//
// When a reset pays, the session is told so at the end of a turn (the Stop hook, once a turn): the plugin measures the
// context, the calls a turn takes and the growth per call, and weighs the re-reading a reset saves against the cost of
// reopening. The session still decides whether it is at a safe break.
//
// The decisions (what the tool accepts, the loop guard, the resume text, the break-even) are src/core.mjs, tested without
// an engine.

const TOOL = 'reset';

// Resets are counted per handoff file (an absolute path, so per folder too), so the loop guard holds across the new
// session each /clear begins, and sessions in one folder that keep different handoffs do not hold each other back.
const cyclesKey = (handoffPath: string) => 'cycles:' + handoffPath;
const pendingKey = (sessionId: string) => 'pending:' + sessionId;
// The measured turns of a session, and the context sessions reopened at after a reset in a folder.
const turnsKey = (sessionId: string) => 'turns:' + sessionId;
// ('opens:', not 'reopens:': figures kept under the old name were the first turn's end, many times what a reset reopens at.)
const reopensKey = (folder: string) => 'opens:' + folder;
const awaitingKey = (folder: string) => 'awaiting-reopen:' + folder;

// The main loop's current turn, kept in the session's state rather than in this module: a reload of the plugin's code (saving
// its settings does one) starts the module's own variables over in the middle of a turn, and a turn start forgotten that way
// refused every handoff for the rest of the turn as not written this turn.
const TURN = { plugin: 'context-reset', key: 'turn' } as const;
const NO_TURN: Turn = { start: 0, calls: 0, advised: false };

async function turnOf($: any): Promise<Turn> {
  const { value } = await $.state.get(TURN);
  return value ?? NO_TURN;
}

// The session's folder, which every path and per-folder key is read against: its project root, where it started or where
// /cd or a worktree move took it. A `cd` in the session's shell does not move it, so the handoff, the off switch and the loop
// guard stay where they were while the session works in a subfolder ($.session.cwd() follows the shell, and in a subagent's
// hook it is the subagent's own directory). A build without $.session.root() falls back to $.session.cwd().
async function folderOf($: any): Promise<string> {
  try {
    const root = await $.session.root();
    if (root) return String(root);
  } catch {
    // No root on this build: the directory the session runs in.
  }
  return String(await $.session.cwd());
}

// The tokens the last request was answered over; 0 when the engine has no reading.
async function contextNow($: any): Promise<number> {
  const usage = await $.session.usage().catch(() => null);
  return Number(usage?.context?.tokens) || 0;
}

// Book what a reset in this folder reopens at: the context of the FIRST request of a session a resume opened, plus the
// handoff it reads. Taken after that turn it held all the turn's work, and one long first turn (35 requests, 381k tokens,
// where the session had opened at 88k) made every later reset look too dear, so sessions ran longer and the figure rose.
async function measureReopen($: any, sessionId: string): Promise<void> {
  const folder = await folderOf($);
  const awaiting: any = await $.store.get(awaitingKey(folder));
  if (!awaiting || awaiting.from === sessionId || Date.now() - awaiting.at >= STALE_MS) return;
  const ctx = await contextNow($);
  if (!ctx) return;
  await $.store.delete(awaitingKey(folder));
  await $.store.set(
    reopensKey(folder),
    recordReopen((await $.store.get(reopensKey(folder))) ?? [], ctx + HANDOFF_TOKENS),
  );
}

// Book a finished main-loop turn: its calls and the context it ended at.
async function measureTurn($: any, sessionId: string, calls: number): Promise<void> {
  const ctx = await contextNow($);
  if (!ctx) return;
  const history = (await $.store.get(turnsKey(sessionId))) ?? [];
  await $.store.set(turnsKey(sessionId), recordTurn(history, { calls, ctx }));
}

export const register: Register = (on, options) => {
  const settings = settingsOf(options);

  on('session.start', async ($, e: any, next) => {
    const folder = (await folderOf($).catch(() => '')) || String(e?.cwd || '');
    const where = folder
      ? handoffListOf(handoffsIn(folder, settings))
      : settings.handoffFile + ' in the session folder';
    await $.tool.register({
      name: TOOL,
      isDeferred: false,
      description:
        'Reset this session IN PLACE at a safe break: when this turn ends its conversation is cleared, and one prompt brings it back ' +
        'with the handoff, the background work still running and the next step. FIRST write the handoff file THIS turn (' +
        where +
        '): the exact next step first, then what is running and where each result lands, what is waiting on a ' +
        'person, and what changed. Then call this, and end the turn.',
      inputSchema: {
        type: 'object',
        properties: {
          handoff: {
            type: 'string',
            description: 'Absolute path of the handoff written this turn (' + where + ').',
          },
          next: { type: 'string', description: 'The exact next step to take after the reset.' },
          background: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Every background task and agent still running: its id, what it is, where its result lands. [] when none.',
          },
          remoteControl: {
            type: 'boolean',
            description: 'true when people follow this session through Remote Control: the resume turns it back on.',
          },
        },
        required: ['handoff', 'next', 'background'],
      },
    });
    return next(e);
  });

  // The main loop's turn alone: every hook hears a subagent's turn start too, and one started after the handoff was written
  // made it look older than the turn.
  on('turn.start', async ($, e: any, next) => {
    if (e.agentId === undefined) await $.state.set(TURN, { start: Date.now(), calls: 0, advised: false });
    return next(e);
  });

  // One model request of the main loop; a subagent's requests are its own and are not counted.
  on('turn.step', async function* ($, e: any, next) {
    if (!e.agentId) {
      await update($, TURN, (t) => ({ ...(t ?? NO_TURN), calls: (t?.calls ?? 0) + 1 }));
      // The second request begins: the reading is still the first one's.
      if ((await turnOf($)).calls === 2) {
        try {
          await measureReopen($, String(await $.session.id()));
        } catch {
          // A measurement is never worth a request.
        }
      }
    }
    return yield* next(e);
  });

  // The end of the main loop's turn: if a reset pays now, say so once, and let the session decide. Where another Stop hook
  // already sends the turn on, the advice goes with its words: kept back until the turn could end by itself, it was never
  // said in a project whose own hook speaks at most turn ends. A turn already sent on is let end.
  on('classic.Stop', async ($, e: any, next) => {
    const result: any = await next(e);
    if (e.stop_hook_active) return result;
    try {
      const sessionId = String(await $.session.id());
      if ((await turnOf($)).advised) return result;
      const folder = await folderOf($);
      const now = Date.now();
      const handoffs = handoffsIn(folder, settings);
      // Held only when every handoff here is held: the session may be the one whose guard is clear.
      let capped = true;
      for (const h of handoffs) {
        if (!cappedUntil((await $.store.get(cyclesKey(h.path))) ?? [], now, settings)) capped = false;
      }
      const verdict = adviceOf({
        ctxTokens: await contextNow($),
        history: (await $.store.get(turnsKey(sessionId))) ?? [],
        reopens: (await $.store.get(reopensKey(folder))) ?? [],
        handoffs,
        settings,
        isOff: await $.fs.exists(resolveIn(folder, settings.offFile)),
        pending: isDue(await $.store.get(pendingKey(sessionId)), now),
        capped,
      });
      if (!verdict.advice) return result;
      await update($, TURN, (t) => ({ ...(t ?? NO_TURN), advised: true }));
      const block =
        typeof result?.block === 'string' && result.block ? result.block + '\n\n' + verdict.advice : verdict.advice;
      return { ...result, block };
    } catch {
      // Advice is a convenience: when it cannot be worked out, the turn ends as it would have.
      return result;
    }
  });

  on('tool.call', { tool: 'mcp__context-reset__reset' }, async ($, e: any) => {
    const sessionId = String(await $.session.id());
    const folder = await folderOf($);
    const handoffs = handoffsIn(folder, settings);
    const picked = handoffOf(e, handoffs);
    const now = Date.now();
    const stat = picked ? await $.fs.stat(picked.path).catch(() => null) : null;
    const cycles = picked ? (((await $.store.get(cyclesKey(picked.path))) as number[] | undefined) ?? []) : [];
    const verdict = decide({
      input: e,
      handoffs,
      stat,
      turnStart: (await turnOf($)).start,
      cycles,
      now,
      settings,
      isOff: await $.fs.exists(resolveIn(folder, settings.offFile)),
    });
    if ('deny' in verdict) return { deny: verdict.deny };
    // Stored as `cwd`, the name a reset queued by an earlier version used.
    await $.store.set(pendingKey(sessionId), { ...verdict.pending, cwd: folder });
    return {
      result:
        'Reset queued: the conversation is cleared when this turn ends, then a prompt brings back ' +
        verdict.pending.handoff +
        '. End your turn now.',
    };
  }).catch(() => ({ deny: 'context-reset: its guard failed, so nothing was queued.' }));

  on('turn.complete', async ($, e, next) => {
    const result = await next(e);
    // A subagent's run ending is not the turn ending: the clear waits for the main loop's.
    if ((e as any).agentId) return result;
    const sessionId = String(await $.session.id());
    const calls = (await turnOf($)).calls || 1;
    await update($, TURN, (t) => ({ ...(t ?? NO_TURN), calls: 0 }));
    if (calls === 1) await measureReopen($, sessionId);
    await measureTurn($, sessionId, calls);
    const pending: any = await $.store.get(pendingKey(sessionId));
    if (!isDue(pending, Date.now())) return result;
    await $.store.set(pendingKey(sessionId), { ...pending, cleared: true });
    const now = Date.now();
    const cycles = recentOf(((await $.store.get(cyclesKey(pending.handoff))) as number[] | undefined) ?? [], now);
    await $.store.set(cyclesKey(pending.handoff), [...cycles, now]);
    $.clock.after(250, () => {
      void $.command.run({ command: 'clear' });
    });
    return result;
  });

  on('session.end', async ($, e: any, next) => {
    const result = await next(e);
    if (e.reason !== 'clear' || !e.sessionId) return result;
    const pending: any = await $.store.get(pendingKey(String(e.sessionId)));
    if (!pending || !pending.cleared) return result;
    await $.store.delete(pendingKey(String(e.sessionId)));
    await $.store.delete(turnsKey(String(e.sessionId)));
    // The session the resume opens measures what a reset here costs: its first turn's context.
    await $.store.set(awaitingKey(pending.cwd), { from: String(e.sessionId), at: Date.now() });
    const text = resumeTextOf(pending, settings);
    $.clock.after(500, () => {
      void $.prompt.submit({ text });
    });
    return result;
  });
};
