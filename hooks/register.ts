import type { Register } from 'claude-code';
import { decide, isDue, resolveIn, resumeTextOf, recentOf, settingsOf } from '../src/core.mjs';

// context-reset: a session clears its own context at a safe break and picks up where it left off.
//
//   1. The session writes a handoff file this turn (what it is doing, what is running, the next step).
//   2. It calls the reset tool with that path, the next step and every background job still running, then ends its turn.
//   3. turn.complete: the engine runs /clear (from a timer: a command is refused inside a hook the turn waits on).
//   4. session.end with reason 'clear': one prompt brings the session back, naming the handoff, the jobs and the next step.
//
// Background work survives an in-place /clear, so its notices reach the new context; the resume says to expect them.
// The decisions (what the tool accepts, the loop guard, the resume text) are src/core.mjs, tested without an engine.

const TOOL = 'reset';

export const register: Register = (on, options) => {
  const settings = settingsOf(options);
  const turnStart = new Map<string, number>();

  // Resets are counted per project folder, so the loop guard holds across the new session each /clear begins.
  const cyclesKey = (cwd: string) => 'cycles:' + cwd;
  const pendingKey = (sessionId: string) => 'pending:' + sessionId;

  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: TOOL,
      isDeferred: false,
      description:
        'Reset this session IN PLACE at a safe break: when this turn ends its conversation is cleared, and one prompt brings it back ' +
        'with the handoff, the background work still running and the next step. FIRST write the handoff file THIS turn (' +
        settings.handoffFile +
        ' in the session folder): the exact next step first, then what is running and where each result lands, what is waiting on a ' +
        'person, and what changed. Then call this, and end the turn.',
      inputSchema: {
        type: 'object',
        properties: {
          handoff: {
            type: 'string',
            description:
              'Absolute path of the handoff written this turn (' + settings.handoffFile + ' in the session folder).',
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

  on('turn.start', async ($, e, next) => {
    turnStart.set(String(await $.session.id()), Date.now());
    return next(e);
  });

  on('tool.call', { tool: 'mcp__context-reset__reset' }, async ($, e: any) => {
    const sessionId = String(await $.session.id());
    const cwd = await $.session.cwd();
    const handoffPath = resolveIn(cwd, settings.handoffFile);
    const now = Date.now();
    const stat = await $.fs.stat(handoffPath).catch(() => null);
    const cycles = ((await $.store.get(cyclesKey(cwd))) as number[] | undefined) ?? [];
    const verdict = decide({
      input: e,
      handoffPath,
      stat,
      turnStart: turnStart.get(sessionId) ?? 0,
      cycles,
      now,
      settings,
      isOff: await $.fs.exists(resolveIn(cwd, settings.offFile)),
    });
    if ('deny' in verdict) return { deny: verdict.deny };
    await $.store.set(pendingKey(sessionId), { ...verdict.pending, cwd });
    return {
      result:
        'Reset queued: the conversation is cleared when this turn ends, then a prompt brings back ' +
        handoffPath +
        '. End your turn now.',
    };
  }).catch(() => ({ deny: 'context-reset: its guard failed, so nothing was queued.' }));

  on('turn.complete', async ($, e, next) => {
    const result = await next(e);
    const sessionId = String(await $.session.id());
    const pending: any = await $.store.get(pendingKey(sessionId));
    if (!isDue(pending, Date.now())) return result;
    await $.store.set(pendingKey(sessionId), { ...pending, cleared: true });
    const now = Date.now();
    const cycles = recentOf(((await $.store.get(cyclesKey(pending.cwd))) as number[] | undefined) ?? [], now);
    await $.store.set(cyclesKey(pending.cwd), [...cycles, now]);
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
    const text = resumeTextOf(pending, settings);
    $.clock.after(500, () => {
      void $.prompt.submit({ text });
    });
    return result;
  });
};
