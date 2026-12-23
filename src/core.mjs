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
  advise: true,
  handoffs: Object.freeze([]),
});

// The break-even. A reset costs one cache write of the context the session reopens at (the base prompt, the resume, the
// handoff), priced at WRITE_X cache reads: a cache write is 1.25x the base input price and a cache read 0.1x. Every later
// call then reads `after` tokens instead of the whole conversation.
export const WRITE_X = 12.5;
// Until a reset in this folder has been measured, the reopened context is the session's smallest measured context plus this
// much for the handoff and the resume prompt.
export const HANDOFF_TOKENS = 3000;
// Advice needs this many measured turns behind it: the calls per turn and the growth per call are medians over them.
export const MIN_TURNS = 3;
export const KEEP_TURNS = 20;
export const KEEP_REOPENS = 5;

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
    advise: options.advise === false || options.advise === 'false' ? false : DEFAULTS.advise,
    handoffs: extraHandoffsOf(options.handoffs),
  };
}

// More handoff files, for a folder where sessions in different roles work side by side and each keeps its own handoff and
// its own way of starting. Written as `path => resume line`, the entries separated by `;` or new lines; a path with no
// `=>` adds no line to its resume. An entry with no path is skipped.
export function extraHandoffsOf(text) {
  if (typeof text !== 'string') return [];
  const out = [];
  for (const entry of text.split(/[;\n]/)) {
    const at = entry.indexOf('=>');
    const file = (at < 0 ? entry : entry.slice(0, at)).trim();
    if (!file) continue;
    out.push({ file, note: at < 0 ? '' : entry.slice(at + 2).trim() });
  }
  return out;
}

// Every handoff a session in this folder may reset from, absolute, each with the line its resume adds: the main handoff
// file with resumeNote first, then the extra ones. A path named twice keeps its first entry.
export function handoffsIn(cwd, settings) {
  const all = [{ file: settings.handoffFile, note: settings.resumeNote }, ...(settings.handoffs || [])];
  const seen = new Set();
  const out = [];
  for (const h of all) {
    const path = resolveIn(cwd, h.file);
    if (seen.has(path)) continue;
    seen.add(path);
    out.push({ path, note: h.note || '' });
  }
  return out;
}

// The handoff a call names, when it is one of this folder's; null otherwise.
export function handoffOf(input, handoffs) {
  const named = input && typeof input.handoff === 'string' ? input.handoff.trim() : '';
  return (named && handoffs.find((h) => h.path === named)) || null;
}

// The handoff files, said in a sentence: one path, or each path with what its resume adds.
export function handoffListOf(handoffs) {
  if (handoffs.length === 1) return handoffs[0].path;
  return 'one of ' + handoffs.map((h) => h.path + (h.note ? ` (resumes with: ${h.note})` : '')).join('; ');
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
//   handoffs    the handoff files of this folder (handoffsIn); a lone handoffPath stands for one with resumeNote
//   stat        the named handoff's { mtimeMs }, or null when it does not exist
//   cycles      when earlier resets from that handoff ran (ms)
//   turnStart   when the current turn began (ms), 0 when unknown
//   isOff       whether the off switch file exists
export function decide({ input, handoffs, handoffPath, stat, turnStart, cycles, now, settings, isOff }) {
  const list = handoffs || [{ path: handoffPath, note: settings.resumeNote }];
  if (isOff) return { deny: `context-reset is switched off: delete ${settings.offFile} to switch it back on.` };
  if (!input || typeof input !== 'object') return { deny: 'no input.' };
  if (typeof input.handoff !== 'string' || !input.handoff.trim()) {
    return { deny: `no handoff: pass the path of the handoff you wrote this turn (${handoffListOf(list)}).` };
  }
  const picked = handoffOf(input, list);
  if (!picked) {
    return list.length === 1
      ? { deny: `the handoff is ${list[0].path} and nothing else: write the handoff there, then pass that path.` }
      : { deny: `the handoff is ${handoffListOf(list)}, and nothing else: write yours there, then pass that path.` };
  }
  handoffPath = picked.path;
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
      note: picked.note,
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
  const note = typeof pending.note === 'string' ? pending.note : settings.resumeNote;
  if (note) lines.push(note);
  lines.push(`Then continue: ${pending.next}`);
  return lines.join('\n');
}

// ---------- When a reset pays ----------
//
// The session decides whether it is at a safe break; the plugin decides whether a reset there would pay. A reset pays when
// the tokens it stops re-reading over the calls ahead exceed what it costs to rewrite the reopened context once. It waits
// when resetting at the next break would cost less per call. Nothing here is a fixed context level: every input is measured
// in this session (calls per turn, growth per call) or in this folder (the context a reset reopens at).

const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const k = (n) => Math.round((n || 0) / 1000) + 'k';
const big = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : k(n));

// A measured turn added to a session's history, keeping the newest KEEP_TURNS. A turn with no context reading is dropped.
export function recordTurn(history, { calls, ctx }) {
  const turns = Array.isArray(history) ? history : [];
  if (!(Number.isFinite(ctx) && ctx > 0)) return turns;
  return [...turns, { calls: Math.max(1, Math.floor(Number(calls) || 1)), ctx }].slice(-KEEP_TURNS);
}

// A measured reopening added to a folder's list, keeping the newest KEEP_REOPENS.
export function recordReopen(reopens, ctx) {
  const list = Array.isArray(reopens) ? reopens : [];
  return Number.isFinite(ctx) && ctx > 0 ? [...list, ctx].slice(-KEEP_REOPENS) : list;
}

// What the history says: the calls a turn takes (the horizon to the next break), the context added per call, and the context
// a reset reopens at. A drop in context (a compaction, a /clear) is not growth and is skipped.
export function measuresOf(history, reopens) {
  const turns = Array.isArray(history) ? history : [];
  const growths = [];
  for (let i = 1; i < turns.length; i++) {
    const added = turns[i].ctx - turns[i - 1].ctx;
    if (added >= 0) growths.push(added / turns[i].calls);
  }
  const floor = turns.length ? Math.min(...turns.map((t) => t.ctx)) : null;
  const measured = median(Array.isArray(reopens) ? reopens : []);
  return {
    turns: turns.length,
    callsAhead: median(turns.map((t) => t.calls)),
    growth: median(growths),
    after: measured ?? (floor == null ? null : floor + HANDOFF_TOKENS),
    afterMeasured: measured != null,
  };
}

// The projection. E is the context a reset stops re-reading; saved is E over the calls ahead; cost is the reopened context
// written once. With growth g per call, a cycle that resets at E dead tokens costs E/2 + cost*g/E per call, so resetting now
// beats resetting at the next break iff E*(E + g*H) >= 2*cost*g.
export function planOf({ ctxTokens, after, callsAhead, growth }) {
  const E = Math.max(0, (ctxTokens || 0) - (after || 0));
  const H = callsAhead || 0;
  const cost = (after || 0) * WRITE_X;
  const saved = E * H;
  const g = Number.isFinite(growth) && growth > 0 ? growth : null;
  const waitBeats = g != null && E > 0 && E * (E + g * H) < 2 * cost * g;
  const why = [];
  if (saved <= cost) why.push(`not worth it yet: ${big(saved)} saved over ${H} calls vs ${big(cost)} to reopen`);
  if (waitBeats)
    why.push(`the next break is cheaper: ${k(E)} of old context grows about ${Math.round(g)} tokens a call`);
  return { E, saved, cost, net: saved - cost, waitBeats, go: why.length === 0, why };
}

// Whether to tell the session, at the end of a turn, that a reset would pay now. Returns { advice } or { why }.
export function adviceOf({ ctxTokens, history, reopens, handoffs, handoffPath, settings, isOff, pending, capped }) {
  const where = handoffListOf(handoffs || [{ path: handoffPath, note: settings.resumeNote }]);
  if (!settings.advise) return { why: 'advice is switched off in the settings' };
  if (isOff) return { why: 'the off switch is on' };
  if (pending) return { why: 'a reset is already queued' };
  if (capped) return { why: 'the loop guard holds' };
  const m = measuresOf(history, reopens);
  // (Where resets here were measured, one turn is enough to weigh by: a long first turn can pass the point on its own.)
  const need = m.afterMeasured ? 1 : MIN_TURNS;
  if (m.turns < need || m.after == null || !m.callsAhead) {
    return { why: `${m.turns} of ${need} turns measured` };
  }
  const plan = planOf({ ctxTokens, after: m.after, callsAhead: m.callsAhead, growth: m.growth });
  if (!plan.go) return { why: plan.why.join('; '), plan };
  return {
    plan,
    advice:
      `CONTEXT RESET: a reset pays now. This context is ${k(ctxTokens)} tokens and a fresh one opens at about ` +
      `${k(m.after)}${m.afterMeasured ? ' (measured at earlier resets here)' : ''}; over the ${m.callsAhead} calls a turn ` +
      `takes in this session it saves ${big(plan.saved)} tokens of re-reading against ${big(plan.cost)} to reopen. ` +
      `If this is a safe break (nothing you need is only in your head, no change is half-made), write the handoff to ` +
      `${where} now, call the reset tool, and end your turn. If it is not, end your turn as you were going to: ` +
      `this comes back at a later turn end while a reset still pays.`,
  };
}
