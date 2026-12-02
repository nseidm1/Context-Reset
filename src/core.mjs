// The decisions behind a context reset, with no engine in them: what the reset tool accepts, when the loop guard
// refuses, and the prompt that resumes the session. The hooks module (hooks/register.ts) asks these and does what
// they say; the tests (tests/core.test.mjs) hold them to it with plain Node.

export const HOUR = 60 * 60 * 1000;
export const MINUTE = 60 * 1000;

// A queued reset that has not run within this long is dropped: the turn it was queued in has long ended.
export const STALE_MS = 30 * MINUTE;

export const DEFAULTS = Object.freeze({
  handoffFile: '.claude/HANDOFF.md',
  offFile: '.claude/context-reset.off',
  maxPerHour: 3,
  minSpacingMinutes: 20,
  resumeNote: '',
});

// The settings the person chose (plugin userConfig), each checked and filled from DEFAULTS.
export function settingsOf(options = {}) {
  const text = (v, d) => (typeof v === 'string' && v.trim() ? v.trim() : d);
  const count = (v, d, min) => (Number.isFinite(Number(v)) && Number(v) >= min ? Math.floor(Number(v)) : d);
  return {
    handoffFile: text(options.handoffFile, DEFAULTS.handoffFile),
    offFile: text(options.offFile, DEFAULTS.offFile),
    maxPerHour: count(options.maxPerHour, DEFAULTS.maxPerHour, 1),
    minSpacingMinutes: count(options.minSpacingMinutes, DEFAULTS.minSpacingMinutes, 0),
    resumeNote: typeof options.resumeNote === 'string' ? options.resumeNote.trim() : DEFAULTS.resumeNote,
  };
}

// An absolute path for a file named relative to the session's folder.
export function resolveIn(cwd, file) {
  if (file.startsWith('/')) return normalize(file);
  return normalize(String(cwd).replace(/\/+$/, '') + '/' + file);
}

function normalize(path) {
  const out = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return '/' + out.join('/');
}

// The resets of the last hour, oldest first.
export function recentOf(cycles, now) {
  return (Array.isArray(cycles) ? cycles : []).filter((t) => Number.isFinite(t) && now - t < HOUR);
}

// The loop guard. A bad handoff could make a session reset itself over and over. So after maxPerHour resets in an
// hour, the next one waits until the newest is minSpacingMinutes old; once it is, a reset is always allowed again.
export function cappedUntil(cycles, now, settings) {
  const recent = recentOf(cycles, now);
  if (recent.length < settings.maxPerHour) return null;
  const until = Math.max(...recent) + settings.minSpacingMinutes * MINUTE;
  return now < until ? until : null;
}

// Whether the reset tool may queue a reset. Every refusal says what to do instead.
//   input       what the model passed: { handoff, next, background }
//   handoffPath the handoff file this session uses, absolute
//   stat        the handoff's { mtimeMs }, or null when it does not exist
//   turnStart   when the current turn began (ms), 0 when unknown
//   cycles      when earlier resets ran (ms)
//   isOff       whether the off switch file exists
export function decide({ input, handoffPath, stat, turnStart, cycles, now, settings, isOff }) {
  if (isOff) return { deny: `context-reset is switched off: delete ${settings.offFile} to switch it back on.` };
  if (!input || typeof input !== 'object') return { deny: 'no input.' };
  if (typeof input.handoff !== 'string' || !input.handoff.trim()) {
    return { deny: `no handoff: pass the path of the handoff you wrote this turn (${handoffPath}).` };
  }
  if (input.handoff.trim() !== handoffPath) {
    return { deny: `the handoff is ${handoffPath} and nothing else: write the handoff there, then pass that path.` };
  }
  if (typeof input.next !== 'string' || !input.next.trim()) {
    return { deny: 'no next step: say exactly what the session does first after the reset.' };
  }
  if (!Array.isArray(input.background)) {
    return { deny: 'no background list: pass every background task and agent still running ([] when none).' };
  }
  if (!stat) return { deny: `there is no handoff at ${handoffPath}: write it first, then call this again.` };
  if (!turnStart || !(stat.mtimeMs >= turnStart)) {
    return { deny: `the handoff at ${handoffPath} was not written this turn: rewrite it now, then call this again.` };
  }
  const until = cappedUntil(cycles, now, settings);
  if (until) {
    const seconds = Math.ceil((until - now) / 1000);
    return {
      deny:
        `${recentOf(cycles, now).length} resets in the last hour, the newest under ${settings.minSpacingMinutes} min old: ` +
        `keep this context until ${new Date(until).toISOString().slice(11, 19)}Z (${seconds} s). The cap stops a bad handoff looping.`,
    };
  }
  return {
    pending: {
      handoff: handoffPath,
      next: input.next.trim(),
      background: input.background.map((b) => String(b)),
      remoteControl: input.remoteControl === true,
      at: now,
      cleared: false,
    },
  };
}

// Whether a queued reset is still this session's to run when its turn ends.
export function isDue(pending, now) {
  return !!pending && pending.cleared === false && now - pending.at < STALE_MS;
}

// The one prompt that brings the session back after /clear.
export function resumeTextOf(pending, settings) {
  const background = pending.background.length ? pending.background.map((b) => `- ${b}`).join('\n') : '- none';
  const lines = [
    'CONTEXT RESET RESUME. This is the same session: its conversation was cleared at a safe break the session chose itself.',
  ];
  if (pending.remoteControl) {
    lines.push(
      'First turn Remote Control back on for this session (the /clear turned it off), so the people following it from their phone still can.',
    );
  }
  lines.push(
    `Read the handoff with the Read tool, all of it, before anything else: ${pending.handoff}`,
    'Background work still running when the context was cleared. It survived the /clear and its notices still arrive here: expect them, and do not start any of it again.',
    background,
  );
  if (settings.resumeNote) lines.push(settings.resumeNote);
  lines.push(`Then continue: ${pending.next}`);
  return lines.join('\n');
}
