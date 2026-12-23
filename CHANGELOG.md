# Changelog

## 1.2.3 (2026-12-22)

- What a reset reopens at is read at the resumed session's first request. It was read at the end of its first turn, with all
  that turn's work on top: sessions that open at 88k tokens were booked at 152k to 474k, so every reset looked too dear, the
  advice never came, sessions ran longer, and the figure rose again. Figures kept under the old rule are left behind.
- The advice is said where another Stop hook speaks first: it goes with that hook's words. It used to be dropped, so a
  project whose own hook sends most turns on never saw it.
- Where resets in the folder were measured, one turn is enough to weigh by, instead of three.

## 1.2.2 (2026-12-02)

- A reload in the middle of a turn no longer refuses the handoff. The turn's start, its model requests and whether the
  session was already advised were kept in the module, which a reload of the plugin's code (saving its settings does one)
  starts over; every handoff was then refused as not written this turn, the turn's requests were under-counted, and the
  advice could come twice. They are now kept in the session's state, which a reload leaves in place.
- A subagent's run no longer restarts the turn. Every hook hears a subagent's turn start, and one started after the handoff
  was written made the handoff look older than the turn. Only the main loop's turn counts now, and only its end clears the
  context.

## 1.2.1 (2026-12-02)

- Paths stay in the session's folder after a `cd`. The handoff, the off switch and the loop guard were read against the
  directory the session's shell was in at that moment, so after a `cd` the tool asked for a handoff somewhere other than the
  file its description named, missed an off switch in the session's folder, and counted resets from zero. They are now read
  against the session's project root (where it started, or where `/cd` took it), with the shell's directory only on a build
  that has no root.
- README: the install's "options not set yet" message is expected; the ways to set options (`/plugin configure`, `--config`
  at install, `claude plugin configure --values-stdin`), replacing a pointer to `/config`; what paths are relative to.

## 1.2.0 (2026-12-02)

- Several roles in one folder. New setting **More handoff files** (`handoffs`): extra handoff files, each with its own resume
  line, as `path => resume line` separated by `;`. A session resets from whichever it wrote this turn, and resumes with that
  file's line. The tool's description, its refusals and the advice name every file.
- The loop guard counts resets per handoff file, so sessions in one folder with handoffs of their own do not hold each other
  back. Resets counted by an earlier version are not carried over: the guard starts empty once.
- A reset's resume line is fixed when it is queued, from the handoff it names.

## 1.1.0 (2026-12-02)

- The session is told when a reset pays. At the end of a turn the plugin weighs the re-reading a reset saves over the calls
  ahead against the cost of reopening, all measured in the session and the folder. It also waits when a later break would be
  cheaper per call. When a reset pays, it says so once that turn, with the numbers; the session still picks the safe break.
  No `CLAUDE.md` line is needed any more.
- New setting: **Say when a reset pays** (`advise`, on by default).

## 1.0.0 (2026-12-02)

The first public release.

- The `reset` tool: a session clears its own context at a safe break and resumes from the handoff it wrote this turn.
- Refusals that say what to do instead: a handoff not written this turn, a handoff elsewhere, no next step, no background
  list, the off switch, and the loop guard (after 3 resets in an hour, the next waits until the newest is 20 minutes old).
- The resume prompt names the handoff, every background job still running, the next step, and, when asked, turning Remote
  Control back on.
- Settings: the handoff file, the off switch file, the loop guard's count and spacing, and a line added to every resume.
- Measured savings over 37 days and 2,116 resets, with the data and the script that draws the charts.
