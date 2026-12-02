# Contributing

Thank you for looking. This page says how to set up, what the conventions are, and what a change has to come with.

## Setting up

```bash
git clone https://github.com/nseidm1/Context-Reset.git
cd Context-Reset
npm test
```

The plugin has no dependencies and no build step: Claude Code loads `hooks/register.ts` as it is. There is one development
dependency, Prettier, which formats the code (`npm install`, then `npm run format`).

With Claude Code installed:

```bash
claude plugin validate .     # the manifest and the module, read as the engine will read them
claude plugin test .         # tests/engine.test.ts, inside the engine's own test kit
claude --plugin-dir .        # a session with the plugin loaded from this folder; edits reload it
```

## Repository layout

| Path | What it holds |
| --- | --- |
| `.claude-plugin/` | The plugin's manifest (`plugin.json`, its settings included) and the marketplace file that makes this repository installable |
| `hooks/` | The hooks module: the events it listens to, and what it does on each |
| `src/core.mjs` | Every decision, as plain functions: what the tool accepts, the loop guard, the resume prompt |
| `tests/` | `core.test.mjs` (plain Node) and `engine.test.ts` (Claude Code's test kit) |
| `data/`, `assets/`, `tools/` | The measured savings, the charts drawn from them, and the script that draws them |
| `docs/` | How it works |

## What a change comes with

1. **A check that fails without it,** in `tests/core.test.mjs`. A decision belongs in `src/core.mjs`, where it can be tested
   without an engine; `hooks/register.ts` should stay a thin layer over it.
2. **`npm test` and `npm run format:check` passing,** and `claude plugin validate .` if you have Claude Code.
3. **A measurement, for a change that claims to save more.** Context size before and after a reset, over real sessions.
