# Security

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private reporting: on this repository's **Security** tab,
choose **Report a vulnerability**. Say what you found, how to reproduce it, and what it lets someone do.

You can expect an answer that the report was received, and then a fix or an explanation.

## What the plugin does, and what it never does

| It does | It never does |
| --- | --- |
| Register one tool in the session it runs in | Read or send the conversation anywhere |
| Read the handoff file's time of writing, and whether the off switch exists | Read the handoff's contents (the session does, with its own Read tool) |
| Run `/clear` in that session, after its own turn has ended | Run a shell command, start a process, or reach the network |
| Submit one resume prompt to that session | Act on another session's reset |
| Keep pending resets and reset times in Claude Code's plugin store | Hold a credential |

A way round any of these is a vulnerability.

## What is not a vulnerability

- **A session that resets when you did not want it to.** The session chooses; turn the plugin off with the off switch
  (`touch .claude/context-reset.off`) or uninstall it.
- **A handoff that leaves something out.** The handoff is the session's own writing; what it omits, the next context does
  not know.
