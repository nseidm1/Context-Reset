import { expect, mock, test } from 'claude-code/testing';

// Loads hooks/register.ts in the engine itself (its import of src/core.mjs included) and calls the tool it registers.
// Nothing stands beneath a test's hooks, so the test answers for the engine: the session, its folder, the files, the store.

const CWD = '/work/project';
const HANDOFF = CWD + '/.claude/HANDOFF.md';

function engine(on: any, files: Record<string, { mtimeMs: number }>) {
  mock.store(on);
  on('session.id', () => ({ value: 'session-1' }));
  on('session.cwd', () => ({ value: CWD }));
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
