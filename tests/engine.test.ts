import { expect, mock, test } from 'claude-code/testing';

// Loads hooks/register.ts in the engine itself (its import of src/core.mjs included) and calls the tool it registers.
// Nothing stands beneath a test's hooks, so the test answers for the engine: the session, its folder, the files, the store.

const CWD = '/work/project';
const HANDOFF = CWD + '/.claude/HANDOFF.md';

// `shell` is where the session's shell is now; the session's root stays CWD unless `root` is false (a build without one).
function engine(on: any, files: Record<string, { mtimeMs: number }>, shell = CWD, root = true) {
  mock.store(on);
  on('session.id', () => ({ value: 'session-1' }));
  on('session.cwd', () => ({ value: shell }));
  if (root) on('session.root', () => ({ value: CWD }));
  else
    on('session.root', () => {
      throw new Error('no session.root on this build');
    });
  on('fs.exists', (_: unknown, e: any) => ({ value: Object.hasOwn(files, String(e.path)) }));
  on('fs.stat', (_: unknown, e: any) => {
    const f = files[String(e.path)];
    if (!f) throw new Error('ENOENT');
    return { value: { kind: 'file', size: 1, mtimeMs: f.mtimeMs, isLink: false } };
  });
}

test('the reset tool refuses a call with no handoff, and says what to do', async ($, on) => {
  engine(on, {});
  const result: any = await $.tool.call({
    tool: 'mcp__context-reset__reset',
    handoff: '',
    next: 'Carry on',
    background: [],
  } as any);
  expect(String(result.deny ?? result.text)).toContain('no handoff');
});

test('the reset tool refuses a handoff that does not exist', async ($, on) => {
  engine(on, {});
  const result: any = await $.tool.call({
    tool: 'mcp__context-reset__reset',
    handoff: HANDOFF,
    next: 'Carry on',
    background: [],
  } as any);
  expect(String(result.deny ?? result.text)).toMatch(/there is no handoff|not written this turn/);
});

test('the off switch refuses every reset', async ($, on) => {
  engine(on, { [CWD + '/.claude/context-reset.off']: { mtimeMs: 0 }, [HANDOFF]: { mtimeMs: Date.now() } });
  const result: any = await $.tool.call({
    tool: 'mcp__context-reset__reset',
    handoff: HANDOFF,
    next: 'Carry on',
    background: [],
  } as any);
  expect(String(result.deny ?? result.text)).toContain('switched off');
});

// Two roles in one folder: the main handoff and one more, each with its own resume line.
const SHARED = { options: { resumeNote: 'Run start.', handoffs: 'review/H.md => review first' } };
const EXTRA = CWD + '/review/H.md';

test(
  'with more handoff files, a path that is none of them is refused, and every one is named',
  SHARED,
  async ($, on) => {
    engine(on, {});
    const result: any = await $.tool.call({
      tool: 'mcp__context-reset__reset',
      handoff: CWD + '/elsewhere.md',
      next: 'Carry on',
      background: [],
    } as any);
    const text = String(result.deny ?? result.text);
    expect(text).toContain(HANDOFF);
    expect(text).toContain(EXTRA + ' (resumes with: review first)');
  },
);

test('the extra handoff a call names is the file that is checked', SHARED, async ($, on) => {
  engine(on, { [HANDOFF]: { mtimeMs: Date.now() } });
  const result: any = await $.tool.call({
    tool: 'mcp__context-reset__reset',
    handoff: EXTRA,
    next: 'Carry on',
    background: [],
  } as any);
  expect(String(result.deny ?? result.text)).toContain('there is no handoff at ' + EXTRA);
});

// A `cd` in the session's shell moves $.session.cwd() but not the session's folder.
const SHELL = CWD + '/packages/app';

test('after a cd in the shell, the handoff is still the one in the session folder', async ($, on) => {
  engine(on, {}, SHELL);
  const result: any = await $.tool.call({
    tool: 'mcp__context-reset__reset',
    handoff: SHELL + '/.claude/HANDOFF.md',
    next: 'Carry on',
    background: [],
  } as any);
  const text = String(result.deny ?? result.text);
  expect(text).toContain(HANDOFF);
  expect(text).not.toContain(SHELL);
});

test('after a cd in the shell, the off switch in the session folder still refuses', async ($, on) => {
  engine(on, { [CWD + '/.claude/context-reset.off']: { mtimeMs: 0 }, [HANDOFF]: { mtimeMs: Date.now() } }, SHELL);
  const result: any = await $.tool.call({
    tool: 'mcp__context-reset__reset',
    handoff: HANDOFF,
    next: 'Carry on',
    background: [],
  } as any);
  expect(String(result.deny ?? result.text)).toContain('switched off');
});

test('on a build without a session root, the folder the session runs in is used', async ($, on) => {
  engine(on, {}, SHELL, false);
  const result: any = await $.tool.call({
    tool: 'mcp__context-reset__reset',
    handoff: CWD + '/elsewhere.md',
    next: 'Carry on',
    background: [],
  } as any);
  expect(String(result.deny ?? result.text)).toContain(SHELL + '/.claude/HANDOFF.md');
});
