import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULTS,
  HOUR,
  MINUTE,
  STALE_MS,
  cappedUntil,
  decide,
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
  const p = decide(good({ input: { ...good().input, remoteControl: true } })).pending;
  const text = resumeTextOf(p, settingsOf({ resumeNote: 'Run make bootstrap first.' }));
  assert.match(text, /^CONTEXT RESET RESUME/);
  assert.ok(text.includes(`Read the handoff with the Read tool, all of it, before anything else: ${HANDOFF}`));
  assert.ok(text.includes('- b1: npm test, result in test.log'));
  assert.match(text, /Remote Control back on/);
  assert.ok(text.includes('Run make bootstrap first.'));
  assert.ok(text.trimEnd().endsWith('Then continue: Run the failing test again'));
  assert.doesNotMatch(resumeTextOf(decide(good()).pending, settings), /Remote Control/);
});
