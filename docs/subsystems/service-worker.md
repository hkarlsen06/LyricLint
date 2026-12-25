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
- A navigation waits `headerWaitMs` (3 s) for response headers. If the network is still silent and
  this path has a cached copy, the copy answers. An answer inside the limit always wins. Without a
  copy of that page the navigation keeps waiting: only a real failure shows the `/` shell. The limit
  covers headers only, so a body that stalls after them still stalls the page.
- An answer that arrives after the copy was shown still refreshes the snapshot, under the same
  conditions as any navigation (`response.ok`, a page of ours). The worker first caches the hashed
  scripts and styles the new markup names, because no page loads them; if one is unavailable the old
  copy stays.
  Without that, a late answer from a newer deploy would leave offline a page with no chunks.
- The snapshot is one copy per URL: lookups ignore `Vary`, a page is keyed by its path whatever
  its query string, and nothing whose content type contradicts its extension (`.js`, `.css`,
  `.wasm`) is written, at install or on sight.
- No `skipWaiting`: activation deletes the previous snapshot, so it waits until no page from the
  previous version is open. `clients.claim` on activate is safe for the same reason: by then no
  page belongs to another version. The worker's version decides nothing
  about freshness; it is only how good the offline copy is.
- The precache is `/`, `/workbench/`, static files, and non-wasm immutable assets; install copies
  immutable assets forward from the previous cache, and misses reuse the HTTP cache; rules pages
  join the snapshot by being read. Install never fetches the Harper wasm: it joins the snapshot when the workbench
  loads it, and an update copies it forward only if the previous cache holds the same hashed URL.
  Marketing `.gif`/`.webm` loops stay excluded; landing stills remain
  cached so offline home content stays visible. Docs stills (`docs-*`) are excluded from install;
  a docs page joins the snapshot by being read (`docs.md`). The worker owns that static-file
  filter itself, over `$app/manifest`'s `assets`, because SvelteKit 3 removed `serviceWorker.files`.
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
- Pinned in `e2e/lyriclint.spec.ts` (`offline reopen`, the silent link, precache scope + read-admission);
  the waiting-update and version-poll paths are verified by hand.
