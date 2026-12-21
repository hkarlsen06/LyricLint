# LyricLint

SvelteKit (Svelte 5 runes) workbench that lints Genius lyric transcriptions. Use bun, never npm.

This tree usually carries the user's uncommitted work. Never run `git checkout -- <file>` or `git restore <file>`, and never stash a file you did not fully write. Undo an experiment by reversing your own hunks. If work is lost, say so at once: the editor's undo buffer may hold the only copy.

Run the full suite with `bun run test:ci`: commit, and GitHub runs every gate in about two minutes without deploying. Its throwaway branch is public. Locally, run only the test files your change touches.

Run one browser suite at a time across all agents (`bun run test`, `bun run test:e2e`, any `*.svelte.test.ts`): concurrent runs exhaust the shared machine's memory. Put agent scratch output in `.audit/`; a stray file elsewhere fails other agents' runs.

Load a skill before the work it names: `lyriclint-subsystems` before changing code under `src/` (it routes to the `docs/subsystems/` contract for the area), `lyriclint-ui` before any UI change, `lyriclint-tooling` when a check, build or test misbehaves, `lyriclint-guidance-entries` when adding to the `/guidelines/` catalog.
