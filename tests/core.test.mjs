import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULTS,
  HOUR,
  MINUTE,
  STALE_MS,
  cappedUntil,
  decide,
  extraHandoffsOf,
  handoffsIn,
  isDue,
  recentOf,
  resolveIn,
  resumeTextOf,
  settingsOf,
} from '../src/core.mjs';

const NOW = Date.parse('2026-12-02T12:00:00Z');
const HANDOFF = '/work/project/.claude/HANDOFF.md';
const settings = settingsOf({});

const good = (over = {}) => ({
  input: { handoff: HANDOFF, next: 'Run the failing test again', background: ['b1: npm test, result in test.log'] },
  handoffPath: HANDOFF,
  stat: { mtimeMs: NOW - 5_000 },
  turnStart: NOW - 60_000,
  cycles: [],
  now: NOW,
  settings,
  isOff: false,
  ...over,
});

test('settings: defaults fill what the person left unset, and bad values fall back', () => {
  assert.deepEqual(settingsOf({}), { ...DEFAULTS });
  const s = settingsOf({
    handoffFile: '  notes/next.md ',
    maxPerHour: 0,
    minSpacingMinutes: -4,
    resumeNote: ' Run make bootstrap. ',
  });
  assert.equal(s.handoffFile, 'notes/next.md');
  assert.equal(s.maxPerHour, DEFAULTS.maxPerHour);
  assert.equal(s.minSpacingMinutes, DEFAULTS.minSpacingMinutes);
  assert.equal(s.resumeNote, 'Run make bootstrap.');
  assert.equal(settingsOf({ minSpacingMinutes: 0 }).minSpacingMinutes, 0);
});

test('paths: a relative handoff resolves inside the session folder, an absolute one stands', () => {
  assert.equal(resolveIn('/work/project/', '.claude/HANDOFF.md'), HANDOFF);
  assert.equal(resolveIn('/work/project', './a/../.claude/HANDOFF.md'), HANDOFF);
  assert.equal(resolveIn('/work/project', '/tmp/h.md'), '/tmp/h.md');
});

test('a handoff written this turn, with a next step and a background list, queues a reset', () => {
  const v = decide(good());
  assert.ok(v.pending, JSON.stringify(v));
  assert.equal(v.pending.handoff, HANDOFF);
  assert.equal(v.pending.next, 'Run the failing test again');
  assert.deepEqual(v.pending.background, ['b1: npm test, result in test.log']);
  assert.equal(v.pending.cleared, false);
  assert.equal(v.pending.remoteControl, false);
  assert.equal(v.pending.at, NOW);
});

test('every refusal names its reason and what to do instead', () => {
  const cases = [
    [{ isOff: true }, /switched off/],
    [{ input: { ...good().input, handoff: '' } }, /no handoff/],
    [{ input: { ...good().input, handoff: '/elsewhere/h.md' } }, /nothing else/],
    [{ input: { ...good().input, next: '  ' } }, /no next step/],
    [{ input: { ...good().input, background: undefined } }, /no background list/],
    [{ stat: null }, /there is no handoff/],
    [{ stat: { mtimeMs: NOW - 120_000 } }, /not written this turn/],
    [{ turnStart: 0 }, /not written this turn/],
  ];
  for (const [over, pattern] of cases) {
    const v = decide(good(over));
    assert.ok(v.deny, `expected a refusal for ${JSON.stringify(over)}`);
    assert.match(v.deny, pattern);
  }
});

test('more handoff files: written as path => resume line, separated by ; or new lines', () => {
  assert.deepEqual(extraHandoffsOf(' review/HANDOFF.md => review first ;\nnotes/b.md\n; => orphan line ;'), [
    { file: 'review/HANDOFF.md', note: 'review first' },
    { file: 'notes/b.md', note: '' },
  ]);
  assert.deepEqual(extraHandoffsOf(undefined), []);
  assert.deepEqual(settingsOf({ handoffs: 'a.md => go' }).handoffs, [{ file: 'a.md', note: 'go' }]);
});

test('the handoffs of a folder: the main one with resumeNote first, then the extra ones, each path once', () => {
  const s = settingsOf({
    resumeNote: 'Run start.',
    handoffs: 'review/H.md => review first; .claude/HANDOFF.md => dup',
  });
  assert.deepEqual(handoffsIn('/work/project', s), [
    { path: HANDOFF, note: 'Run start.' },
    { path: '/work/project/review/H.md', note: 'review first' },
  ]);
});

test('two roles in one folder: each resets from its own handoff, and resumes with its own line', () => {
  const s = settingsOf({ resumeNote: 'Run start.', handoffs: 'review/H.md => review first' });
  const handoffs = handoffsIn('/work/project', s);
  const other = '/work/project/review/H.md';
  const mine = decide(
    good({ settings: s, handoffs, handoffPath: undefined, input: { ...good().input, handoff: other } }),
  );
  assert.ok(mine.pending, JSON.stringify(mine));
  assert.equal(mine.pending.handoff, other);
  const text = resumeTextOf(mine.pending, s);
  assert.match(text, /review first/);
  assert.doesNotMatch(text, /Run start\./);
  const main = decide(good({ settings: s, handoffs, handoffPath: undefined }));
  assert.equal(main.pending.handoff, HANDOFF);
  assert.match(resumeTextOf(main.pending, s), /Run start\./);
  assert.doesNotMatch(resumeTextOf(main.pending, s), /review first/);
  const elsewhere = decide(good({ settings: s, handoffs, input: { ...good().input, handoff: '/work/project/x.md' } }));
  assert.match(elsewhere.deny, /one of .*HANDOFF\.md.*review\/H\.md \(resumes with: review first\)/);
});

test('a reset queued before this version (no note of its own) still resumes with resumeNote', () => {
  const { note, ...old } = decide(good()).pending;
  assert.match(
    resumeTextOf(old, settingsOf({ resumeNote: 'Run make bootstrap first.' })),
    /Run make bootstrap first\./,
  );
});

test('an empty background list is accepted, and said as none on resume', () => {
  const v = decide(good({ input: { ...good().input, background: [] } }));
  assert.ok(v.pending);
  assert.match(resumeTextOf(v.pending, settings), /\n- none\n/);
});

test('loop guard: three resets in the hour hold the fourth until the newest is 20 minutes old', () => {
  const cycles = [NOW - 50 * MINUTE, NOW - 30 * MINUTE, NOW - 5 * MINUTE];
  const until = cappedUntil(cycles, NOW, settings);
  assert.equal(until, NOW + 15 * MINUTE);
  const v = decide(good({ cycles }));
  assert.match(v.deny, /3 resets in the last hour/);
  assert.match(v.deny, /\(900 s\)/);
  assert.equal(cappedUntil(cycles, NOW + 15 * MINUTE, settings), null, 'allowed again at the spacing');
});

test('loop guard: resets older than an hour do not count, and two in an hour never hold', () => {
  assert.deepEqual(recentOf([NOW - HOUR - 1, NOW - 10, NaN, 'x'], NOW), [NOW - 10]);
  assert.equal(cappedUntil([NOW - 2 * MINUTE, NOW - MINUTE], NOW, settings), null);
  assert.equal(cappedUntil([NOW - 2 * HOUR, NOW - 90 * MINUTE, NOW - 61 * MINUTE], NOW, settings), null);
});

test('loop guard follows the settings', () => {
  const strict = settingsOf({ maxPerHour: 1, minSpacingMinutes: 45 });
  assert.equal(cappedUntil([NOW - 10 * MINUTE], NOW, strict), NOW + 35 * MINUTE);
});

test('a queued reset runs only while fresh and not yet cleared', () => {
  const p = decide(good()).pending;
  assert.equal(isDue(p, NOW + 1_000), true);
  assert.equal(isDue({ ...p, cleared: true }, NOW + 1_000), false);
  assert.equal(isDue(p, NOW + STALE_MS), false);
  assert.equal(isDue(null, NOW), false);
});

test('the resume prompt names the handoff, each job, the next step, and Remote Control only when asked', () => {
  // The resume line is fixed when the reset is queued, from the handoff it names.
  const s = settingsOf({ resumeNote: 'Run make bootstrap first.' });
  const p = decide(good({ settings: s, input: { ...good().input, remoteControl: true } })).pending;
  const text = resumeTextOf(p, s);
  assert.match(text, /^CONTEXT RESET RESUME/);
  assert.ok(text.includes(`Read the handoff with the Read tool, all of it, before anything else: ${HANDOFF}`));
  assert.ok(text.includes('- b1: npm test, result in test.log'));
  assert.match(text, /Remote Control back on/);
  assert.ok(text.includes('Run make bootstrap first.'));
  assert.ok(text.trimEnd().endsWith('Then continue: Run the failing test again'));
  assert.doesNotMatch(resumeTextOf(decide(good()).pending, settings), /Remote Control/);
});

// ---------- When a reset pays ----------

import {
  HANDOFF_TOKENS,
  KEEP_TURNS,
  MIN_TURNS,
  WRITE_X,
  adviceOf,
  measuresOf,
  planOf,
  recordReopen,
  recordTurn,
} from '../src/core.mjs';

test('advice is on by default and can be switched off in the settings', () => {
  assert.equal(settingsOf({}).advise, true);
  assert.equal(settingsOf({ advise: false }).advise, false);
  assert.equal(settingsOf({ advise: 'false' }).advise, false);
});

test('a large context pays: the re-reading saved over the calls ahead outweighs reopening', () => {
  const p = planOf({ ctxTokens: 300_000, after: 40_000, callsAhead: 20, growth: 2_000 });
  assert.equal(p.E, 260_000);
  assert.equal(p.saved, 5_200_000);
  assert.equal(p.cost, 40_000 * WRITE_X);
  assert.equal(p.go, true);
});

test('a small context does not pay: reopening costs more than it saves', () => {
  const p = planOf({ ctxTokens: 60_000, after: 40_000, callsAhead: 5, growth: 2_000 });
  assert.equal(p.go, false);
  assert.match(p.why.join(' '), /not worth it yet/);
});

test('when the next break is cheaper per call, it waits even though a reset would pay', () => {
  const now = planOf({ ctxTokens: 85_000, after: 40_000, callsAhead: 20, growth: 10_000 });
  assert.equal(now.saved > now.cost, true);
  assert.equal(now.go, true);
  const wait = planOf({ ctxTokens: 85_000, after: 40_000, callsAhead: 20, growth: 50_000 });
  assert.equal(wait.saved > wait.cost, true);
  assert.equal(wait.waitBeats, true);
  assert.equal(wait.go, false);
});

test('the measures: calls per turn, growth per call (a drop is skipped), and the context a reset reopens at', () => {
  const history = [
    { calls: 10, ctx: 50_000 },
    { calls: 10, ctx: 70_000 },
    { calls: 20, ctx: 110_000 },
    { calls: 5, ctx: 30_000 },
  ];
  const m = measuresOf(history, []);
  assert.equal(m.turns, 4);
  assert.equal(m.callsAhead, 10);
  assert.equal(m.growth, 2_000);
  assert.equal(m.after, 30_000 + HANDOFF_TOKENS);
  assert.equal(m.afterMeasured, false);
  const measured = measuresOf(history, [45_000, 55_000]);
  assert.equal(measured.after, 50_000);
  assert.equal(measured.afterMeasured, true);
});

test('a turn with no context reading is dropped, and history keeps the newest turns', () => {
  assert.deepEqual(recordTurn([], { calls: 3, ctx: 0 }), []);
  let h = [];
  for (let i = 1; i <= KEEP_TURNS + 5; i++) h = recordTurn(h, { calls: 1, ctx: i * 1000 });
  assert.equal(h.length, KEEP_TURNS);
  assert.equal(h[0].ctx, 6000);
  assert.deepEqual(recordReopen([1, 2, 3, 4, 5], 6), [2, 3, 4, 5, 6]);
});

const turns = (n, ctx = 40_000, step = 20_000, calls = 15) =>
  Array.from({ length: n }, (_, i) => ({ calls, ctx: ctx + i * step }));
const advice = (over = {}) => ({
  ctxTokens: 320_000,
  history: turns(6),
  reopens: [],
  handoffPath: HANDOFF,
  settings,
  isOff: false,
  pending: false,
  capped: false,
  ...over,
});

test('when a reset pays, the advice gives the numbers, the handoff path, and leaves the safe break to the session', () => {
  const v = adviceOf(advice());
  assert.ok(v.advice);
  assert.match(v.advice, /^CONTEXT RESET: a reset pays now/);
  assert.ok(v.advice.includes(HANDOFF));
  assert.match(v.advice, /safe break/);
  assert.match(v.advice, /If it is not, end your turn/);
});

test('no advice without enough measured turns, or while switched off, queued or held by the loop guard', () => {
  assert.match(adviceOf(advice({ history: turns(MIN_TURNS - 1) })).why, /turns measured/);
  assert.match(adviceOf(advice({ settings: settingsOf({ advise: false }) })).why, /switched off/);
  assert.match(adviceOf(advice({ isOff: true })).why, /off switch/);
  assert.match(adviceOf(advice({ pending: true })).why, /already queued/);
  assert.match(adviceOf(advice({ capped: true })).why, /loop guard/);
});

test('no advice while the context is still small', () => {
  const v = adviceOf(advice({ ctxTokens: 50_000 }));
  assert.equal(v.advice, undefined);
  assert.match(v.why, /not worth it yet/);
});

test('a session that ran far past its opening is told so, by what it opened at and not by what its first turn did', () => {
  // A real session: opened at 88k, its first turn 35 requests long, and no advice up to 520k tokens.
  const history = [
    [35, 381191],
    [5, 391821],
    [8, 404302],
    [6, 419560],
    [13, 467245],
    [6, 473235],
    [2, 474842],
    [3, 477243],
    [16, 519504],
  ].map(([calls, ctx]) => ({ calls, ctx }));
  const at = (n, reopens) => adviceOf(advice({ ctxTokens: history[n - 1].ctx, history: history.slice(0, n), reopens }));
  assert.ok(at(1, [91_000]).advice, 'after the first turn, where resets here were measured');
  assert.ok(at(9, [91_000]).advice);
  assert.match(at(9, [367_780, 473_986, 151_646, 309_893, 381_191]).why, /not worth it yet/);
});
