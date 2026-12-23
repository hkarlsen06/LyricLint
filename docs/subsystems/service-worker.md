# The service worker: an offline snapshot that never stands between the user and the network

Touches: `src/service-worker/` (the worker and its own `tsconfig.json`), `src/routes/+layout.svelte`,
`src/routes/+error.svelte`, `vite.config.ts` (`serviceWorker`)

## The rules

- Three strategies, chosen by what a URL can promise; **anything matching none is not
  intercepted at all**. Failing open is the rule the dev incident taught. Hashed build
  assets: cache-first forever, cached on sight (the self-heal that lets an old worker serve
  a newer deploy). Navigations: network-first with preload, falling back to the cached copy
  then the `/` shell; a 5xx is an outage, a 404 is answered truthfully. Static/prerendered:
  this version's snapshot, written only at install or by a navigation landing fresh markup.
- The snapshot is one copy per URL: lookups ignore `Vary`, a page is keyed by its path whatever
  its query string, and nothing whose content type contradicts its extension (`.js`, `.css`,
  `.wasm`) is written, at install or on sight.
- No `skipWaiting`: activation deletes the previous snapshot, so it waits until no page from the
  previous version is open. `clients.claim` on activate is safe for the same reason: by then no
  page belongs to another version. The worker's version decides nothing
  about freshness; it is only how good the offline copy is.
- The precache is `/`, `/workbench/`, static files, and non-wasm immutable assets; install copies
  immutable assets forward from the previous cache, and misses reuse the HTTP cache; rules pages
  join the snapshot by being read. The Harper wasm and marketing `.gif`/`.webm` loops stay excluded; landing stills remain
  cached so offline home content stays visible. Docs stills (`docs-*`) are excluded from install;
  a docs page joins the snapshot by being read (`docs.md`). The worker owns that static-file
  filter itself, over `$app/manifest`'s `assets`, because SvelteKit 3 removed `serviceWorker.files`.
- The clues word list (`lexicon.*.txt`) is left out of the install like the wasm. It is cached on
  sight, and unlike the wasm an install copies a held one forward, without ever fetching it.
- `/lint/` remains a permanent compatibility redirect but is not a second offline shell; installed
  apps and new snapshots enter through the canonical `/workbench/` page.
- Registration is app code, not `kit.serviceWorker.register`: registered under `!dev` as a
  **classic** worker, **unregistered under `dev`** (an installed worker controls `localhost` until
  something takes it off). The error page's links carry `data-sveltekit-reload`.
- SvelteKit's version check (on focus, on becoming visible, and hourly by default) + `beforeNavigate`
  turn the first navigation after a deploy into a full-page load: silent on purpose, upgrade on a
  gesture, never mid-session.
  Neither cache layer may pin `_app/version.json`: it must keep matching none of the
  worker's strategies.
- `/assistant-release.json` identifies the deployed website for assistant rollouts. It always
  bypasses the worker, including navigations, and `static/_headers` marks it `no-store`.
- Pinned in `e2e/lyriclint.spec.ts` (`offline reopen`, precache scope + read-admission);
  the waiting-update and version-poll paths are verified by hand.
