---
name: lyriclint-tooling
description: Explains LyricLint's build, test and lint quirks. Load when a check, build, install or test misbehaves, when running a single test file, or before bumping TypeScript, svelte-check or typescript-eslint.
---

# LyricLint tooling

Scripts live in `package.json`; `README.md` lists the dev commands. This skill holds what neither says.

- `bun run lint` is `prettier --check . && oxlint && eslint .` and prints little when clean. Read its exit code, not `tail`.
- `bun run assistant:test` installs the rules-assistant service's own dependencies. Service scripts fail in a fresh worktree until it has run.
- One test file: `bun run test:unit -- --run <path>`. `*.svelte.test.ts` runs in the browser projects (`client`, `client-phone`); every other `src/**/*.test.ts` runs in Node (`server`). Add `--project server` to skip browser startup.
- After pulling, run `bun install`. An error such as `Could not resolve 'node:module'` or "Tsconfig not found" means `node_modules` or `.svelte-kit` lags the lockfile.
- There is no `svelte.config.js`. Kit options (adapter, `serviceWorker`, prerender) live in the `sveltekit({...})` call in `vite.config.ts`. Library imports use `#lib/...` (package.json `imports`), never `$lib`.
- A build needs git. Prerendering `/assistant-release.json` runs `git rev-parse HEAD`; outside a checkout set `RELEASE_REVISION=<full sha>`.
- `PORT=<n>` makes Playwright reuse a running server. Point it only at `bun run preview` of a fresh build: `vite dev` hydrates late and reloads under parallel edits, so dev-server runs and screenshots are not repeatable. To compare a style-only refactor, diff production previews of a HEAD `git worktree` and the working tree.
- Agent scratch output goes in `.audit/`. A scratch script that must resolve a repo dependency (a Playwright probe) is named `.probe-*` and sits beside the files it imports. Git, `prettier --check .` and `prose-em-dash.test.ts` skip both; a stray file anywhere else fails other agents' runs.
- A full run that fails to import random browser-suite files is usually memory pressure. Kill stray dev and preview servers and rerun the named files before calling it a regression.
- `vitest-browser-svelte` is the only component renderer. `render`, `rerender` and `unmount` are asynchronous; await them, including in shared setup helpers. `@testing-library/dom` stays as the query layer beside it (`vitest-setup-client.ts` configures it).

## Two TypeScripts

`typescript` stays on 6 and `@typescript/native` is 7, aliased (`npm:typescript@7`). This is the arrangement svelte-check documents. TS 7 ships no JS compiler API, so svelte-check refuses to start and typescript-eslint throws on a plain bump. `bun run check` opts in with `--tsgo`; `bun run lint` does not.

- `--tsgo` writes transpiled Svelte to the gitignored `.svelte-kit/.svelte-check`, reports a smaller file count (a reporting difference, not a coverage gap), and inherits `--incremental`'s limit: a Svelte file outside `src/` is not properly checked. Every `.svelte` file here lives under `src/`.
- Dependabot skips both halves for the root package, so bump TS 7 by hand alongside svelte-check.
- `services/rules-assistant` runs TS 7 directly. The root's `node_modules/.bin/tsc` is TS 7, and `check` ends with `tsc -p src/service-worker` because SvelteKit 3 needs the worker outside the root tsconfig.
- When svelte-check supports TS 7, this collapses to one dependency and the flag goes away.
