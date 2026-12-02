# Changelog

## 1.0.0 (2026-12-02)

The first public release.

- The `reset` tool: a session clears its own context at a safe break and resumes from the handoff it wrote this turn.
- Refusals that say what to do instead: a handoff not written this turn, a handoff elsewhere, no next step, no background
  list, the off switch, and the loop guard (after 3 resets in an hour, the next waits until the newest is 20 minutes old).
- The resume prompt names the handoff, every background job still running, the next step, and, when asked, turning Remote
  Control back on.
- Settings: the handoff file, the off switch file, the loop guard's count and spacing, and a line added to every resume.
- Measured savings over 37 days and 2,116 resets, with the data and the script that draws the charts.
