# CI and deployment

`.github/workflows/ci.yml` runs every gate at once and publishes only after all of them succeed.
The time from push to live site is the slowest gate plus the publication itself.

| Job | What it covers |
| --- | --- |
| `build` | The one site build, shared with E2E and the deploy |
| `checks` | Type checks, `perf:test`, oxlint, Prettier |
| `lint` | ESLint |
| `node tests` | The Vitest files that need no browser, release-script tests, then the Worker's type check and tests |
| `unit 1/3` to `3/3` | Every other Vitest project, in Chromium, sharded by file |
| `e2e chromium 1/6` to `6/6` | The `chromium` Playwright project |
| `e2e webkit 1/6` to `6/6` | The `mobile-webkit` Playwright project |
| `deploy` | Production pushes only |

A new PR commit cancels the superseded run. Production pushes have unique workflow concurrency
groups, so PR cancellation cannot interrupt a production gate. The deploy job retains its separate
serialized production concurrency group and checks that its revision is still the tip of `main`
before deploying, so a slower, superseded run cannot publish an older artifact afterward. A red
`deploy` reading "Only the latest CI run for this checked-out main revision may publish" is that
guard stopping a duplicate or superseded run; check that the newer run for the same SHA deployed.

## Jobs wait for each other, not for `needs:`

`needs:` starts a job only after its dependency finishes, and then adds a runner start and setup,
which cost 20 to 35 seconds each time. Instead, the E2E and deploy jobs start with everything else,
set themselves up, and poll the run's jobs through `scripts/ci-jobs.mjs`.

- E2E and `deploy` wait for `build`, then download its artifact.
- `deploy` also prepares and tests the Worker bundle. It then waits for every job in
  `RELEASE_GATES` before anything reaches Cloudflare. A gate that ends as anything but success
  fails the deploy at once. A superseded run stops waiting and releases the publication lock.
- `RELEASE_GATES` is what makes a job a gate. `scripts/ci-jobs.test.mjs` compares it with the
  workflow, so a job that is added, renamed or resharded without updating the list fails `node tests`.

Vitest runs the `server` project before the browser projects, so in a shared job the browser waits
for every Node file and then for its own startup. The `node tests` job takes all of `server`, and the
`unit` shards take everything else with `--project '!server'`.

GitHub's Free plan runs 20 jobs at once, and a production push uses all 20. Adding a job or shard
makes another one queue, so merge or remove one first.

To retry, use "Re-run failed jobs" or `bun run assistant:deploy`. Do not re-run `build` alone: that
replaces the artifact without testing it again.

## Run every gate without deploying

`bun run test:ci` pushes the current commit to a throwaway `ci/<sha>` branch, waits for the run,
prints the end of each failed job's log, and removes the branch. It exits nonzero unless every
release gate passed. Use it instead of the full local suite, which takes over ten minutes on a
four-core machine. The repository is public, so the commit is visible while the branch exists. The
run takes 19 of the 20 job slots, so a production push queues behind it.

Builds outside `main` get the stub assistant endpoint and no production variables.

## Build once, test, then deploy

The `build` job runs `bun run build` and uploads one `site.tzst`. It holds `.svelte-kit/output`,
which `vite preview` serves to Playwright, and `build/`, which `deploy` publishes.
`PLAYWRIGHT_PREBUILT=1` tells Playwright to start a fresh, strict-port preview server for that build;
it does not reuse an existing server, even outside CI. The ordinary local Playwright
command still builds automatically. `PORT` remains the explicit opt-in for an
externally managed server.

On production pushes, the build receives these GitHub Actions repository
variables:

- `PUBLIC_APPLE_MUSIC_TOKEN`
- `PUBLIC_ASSISTANT_ANSWERS_URL`
- `PUBLIC_TURNSTILE_SITE_KEY`

They are public browser configuration, not private credentials. A missing value
fails the production build before it can silently remove a configured feature.
The optional `PUBLIC_YOUTUBE_API_KEY` variable enables YouTube search inside the
audio picker when set.
Spotify stays unconfigured in production. PR validation builds do not inherit
production values, and Cloudflare's existing PR preview behavior is unchanged.
PR builds set `PUBLIC_ASSISTANT_ANSWERS_URL` to the stub
`https://assistant.test/v1/answers`, the same one the unit suite pins in
`vite.config.ts`. An empty value turns the assistant off, which hid its entry
points and failed the assistant E2E case on every PR while `main` passed. The
stub is never reached: the E2E case aborts its `/v1/answers` request.

The deploy job downloads that artifact from the same workflow run and uploads it with a pinned
Wrangler version after every gate succeeds. It never rebuilds the site.
Uploads replace the same named artifact on a job rerun; rerunning only deployment
can still download the artifact from the earlier successful build.
The Cloudflare Pages project is `lyriclint`, with branch `main`; its automatic
production builds remain disabled. The old deploy hook is no longer used.

Deployment requires the GitHub Actions variable `CLOUDFLARE_ACCOUNT_ID` and
secret `CLOUDFLARE_API_TOKEN`. The token must cover both publishers:

| Resource | Permission |
| --- | --- |
| Account hosting LyricLint | Cloudflare Pages: Edit |
| Account hosting LyricLint | Workers Scripts: Edit |

Scope the token to the account hosting LyricLint. Regular code releases preserve
the existing `api.lyriclint.com` custom domain. Their generated Wrangler config
omits `route`/`routes` and disables `workers.dev` and preview URLs, so publication
does not read or change zone routes. Creating or changing domains and routes is
a separate infrastructure operation with its own scoped authority.
When provisioning or rotating the token, grant both scopes in the Cloudflare
dashboard and store it as `CLOUDFLARE_API_TOKEN`. Editing an existing token's
permissions preserves its GitHub secret. Code changes do not grant permissions.
Local Wrangler OAuth cannot manage API tokens and must not be copied into CI.
Configuration is checked before publication.

The generated deployment config also removes `ASSISTANT_DISABLED` from source
vars and inherits that binding by name. Wrangler's strict inheritance rejects
an absent binding. This preserves the live operational kill switch: `--keep-vars`
alone would still overwrite it with the source value. The other source vars and
all quota, rate-limit, and analytics bindings remain configured as reviewed.
The release also inherits `ANTHROPIC_API_KEY` explicitly. A missing provider key
therefore fails the Worker upload before the current service is replaced.

To provision or rotate that key through CI, supply the temporary encrypted
GitHub Actions secret `ASSISTANT_ANTHROPIC_API_KEY`. The deploy job prepares the key
with `wrangler versions secret put` after every gate succeeds and before the coordinated publisher runs.
Preparing the secret creates a version without sending production traffic to it.
The publisher inherits the key into the compatible Worker release. Remove the
temporary GitHub secret after successful publication; Cloudflare retains the
Worker secret, so later releases need no GitHub copy of the provider key.

## Publish the assistant and site together

The serialized `deploy` job is the normal publisher for both the Worker and Pages.
It uses this sequence:

1. Read the live site's `/assistant-release.json`, which identifies its `revision`,
   `ruleSetVersion`, `corpusHash`, `clientCorpusHash: true` capability, and the
   `answersUrl` actually built into the browser. Production metadata must name
   `https://api.lyriclint.com/v1/answers`; another endpoint is rejected before
   publication. The tested artifact supplies the health-check target, so changing
   a repository variable after its build cannot make CI verify another Worker.
2. Load that exact revision's committed, reviewed corpus from Git and verify its
   version and hash. Prepare the Worker with the new corpus and the actual live
   site's corpus, deduplicating an unchanged pair. The previous Git commit is not
   a substitute: failed or superseded releases might never have reached Pages.
3. Run Worker type checking and tests against this final prepared bundle before
   deploying it, then wait for every release gate. Any preparation, validation or gate failure
   leaves production untouched.
4. Deploy the Worker and verify `/health` supports both exact version/hash pairs.
   Missing support, malformed health metadata, or a failed request blocks Pages.
5. Publish the exact Pages artifact that passed E2E, then verify its live release
   metadata. The prior site's corpus remains supported if Pages publication fails.

If the exact candidate is already live, a retry verifies health and release
metadata only. It does not redeploy the Worker or prune its retained corpus.
Both health and release probes use unique query strings, explicit `no-cache`
request headers, and `no-store` responses. Retries every second for up to a minute allow Worker and Pages
publication to propagate while retaining the exact compatibility checks.

The first release has one explicit bootstrap exception for the verified live site
that predates `/assistant-release.json`: revision
`0982b7a205ebce2a57ebcfa6357a91a89cfc418d`, ruleset `2026.09.10.0`, corpus
`5b8a4913bae061c26eb8fff9b9ac1b3569bb394f89a09017fbb2c12e36d07d6d`.
It is recognized only when `/_app/version.json` returns the exact build version
`1789066083892`. Missing metadata is not general permission to guess a previous
corpus. An unknown or older site fails closed.

Each browser request sends its ruleset version and `clientCorpusHash`. The Worker
uses the matching bundled corpus for the prompt, prompt cache, and citation
validation. Hashless legacy requests can use only an explicitly retained legacy
corpus; they never select the newest corpus merely because its ruleset version
matches. Unknown pairs remain `ruleset_mismatch` errors before provider work.
This supports the new and actual previous live site across rollout and failed
publication. It does not promise compatibility with arbitrarily old open tabs;
those retain their question and receive the reload recovery message.

Pushing a release to `main` starts the complete pipeline. If publication needs a
retry, `bun run assistant:deploy` at the root or `bun run deploy` inside
`services/rules-assistant` requests the CI deployment retry through authenticated
`gh`; neither command publishes a Worker from the local tree. Raw Wrangler
production publication is outside this release protocol and is not a documented
recovery shortcut. Local development and explicitly separate staging remain available.
Use `gh auth login` for the local retry command: its `gh run watch` step does not
support fine-grained personal access tokens. The CI publisher uses its job's
`GITHUB_TOKEN`, with `contents: read` and `actions: read`; only the local retry
needs authority to rerun a job.

### Why a Pages-only health gate was insufficient

On September 10, the Worker activated at 18:47:36 UTC while E2E was still building
and checking the site; Pages completed at 18:50:40. Reloading during that interval
fetched the same old site against the new Worker. The old package deployment
command bypassed the root CI preflight, and even the guarded Worker-first sequence
left a gap between two incompatible publications. Waiting for Pages first would
reverse that gap. CI now owns both publications, and retaining the actual live
corpus preserves strict request validation while either site is being served.

Rotate the Apple developer token in the GitHub Actions repository variable and
ship a new revision to rebuild it into the tested artifact. Keep the Pages
production build variable synchronized if retaining the old hook for manual
recovery. The token's signing key remains outside this repository and CI.

## Read-only release verification

`bun run release:check` verifies that production serves the current local `HEAD` and that the
assistant supports that site's exact ruleset and corpus hash. It uses the publisher's existing
metadata parsers and cache-bypassing requests. It does not publish or retry a deployment.

Pass a full revision to verify a release from another checkout:

```bash
bun run release:check <40-character-revision>
```

An optional second argument selects a site URL. A mismatched revision, failed response, malformed
release or unsupported corpus exits nonzero.

`bun run perf:test` runs deterministic tests for the performance harnesses and maintenance scripts.
The `checks` job and the complete local `bun run test` chain both include it. These checks validate
measurement failures and output equivalence without imposing timing thresholds on shared CI runners.

## Caches

CI has no JavaScript dependency or lint cache. Restoring the Bun package cache took 8 to 18
seconds, and a clean `bun install` takes 2 to 6. The lint cache never hit, because its key hashed
files generated during the run. ESLint has its own job instead, so an uncached run is not on the critical path and
`svelte/no-unused-props`, which reads types from other files, always sees current ones.

The WebKit jobs cache the files that installing WebKit's Ubuntu packages leaves on the runner.
Unpacking 187 packages with `dpkg` took 16 seconds in every shard, in the slowest jobs of the run.
Restoring and extracting the archive takes about 6. `scripts/webkit-libraries.sh` archives what
changed under `/usr`, `/etc` and dpkg's database. The key holds the exact runner image and
Playwright versions, with no fallback key, because the archive is only right on the image it came
from. Playwright checks WebKit's libraries before launching it, so an incomplete archive fails the
job instead of skewing a test. On a miss the job installs with apt, and the last WebKit shard on
`main` saves a new archive, which takes 20 seconds. Packages therefore update when the runner image
does, about weekly.

That apt path keeps its own cache of about 140 MB of `.deb` files. Ubuntu's Azure mirror
normally sends them in two seconds. On 22 December it took 13 minutes in one job of run `51085467046`
and more than 8 in a job of the next run. The first runner fetched WebKit and the built site at full
speed, so only the mirror was slow. apt gives up on a stalled connection but not on a slow one, so a
job could use up its 15 minutes before testing anything.

`apt-get update` still runs, and apt checks each cached package against the current index, so an
outdated or damaged one is downloaded again. The key holds the runner image version, which changes
about weekly; until `main` saves a new entry, jobs start from the previous one. Only the first WebKit
shard on `main` saves, because a branch can read `main`'s cache but not another branch's.

## Browsers

Chromium jobs install only the headless shell. The runner image already has its system libraries,
so they skip `--with-deps` and its `apt-get update`. Local `bun run test:browsers` retains the full
browser for headed debugging.

Without a cached archive of its libraries, WebKit jobs install Ubuntu packages, which takes about 25
seconds. They first remove the runner's Google Chrome apt source, because an inconsistent Google package index
otherwise makes `apt-get update` fail with `Hash Sum mismatch` before tests start, as happened on
run `34383336325` and its retry. Ubuntu sources and package verification remain enabled. The
official Playwright image took longer to pull (33 seconds), and its tag has to follow every
Playwright upgrade; when it lagged, every run downloaded the browsers again.

The `mobile-webkit` project sets `workers: 1`, in CI and locally. WebKit renders in software across every core: on the same tests, four
workers finished no sooner than one, took over three times as long per test, and pushed slow cases
past their 30-second timeout. Chromium uses every core. Desktop-width cases in the WebKit project
render at 1x density, because the project's iPhone density draws a 1280px page at 3840px.

CI traces the first E2E retry rather than recording and discarding every green
first attempt. The two-retry policy is unchanged. This loses the original failing
attempt's trace when a flake disappears on retry; the first retry is still traced
even if it passes. Local runs retain their original-failure traces because they
normally have no retries.

Editing/persistence/linking functional cases use
the application's real reduced-motion preference, while normal startup, animation,
CSP, and desktop/mobile integration scenarios retain normal motion. Service
workers remain enabled for every case. Fixture text gets its own undo interval
through a Date-only clock adjustment; browser timers and rendering stay real.
Each shard uploads its retry traces when trace files exist, including recovered flakes;
clean first-attempt runs do not upload an empty debugging artifact.

### Chromium shards

`scripts/e2e-shard.mjs` picks each Chromium shard's tests and passes them with `--test-list`.
Playwright's `--shard` cuts the suite into consecutive runs of tests, which left the slow Musixmatch
and landing-page specs together: shards with equal test counts ran from 19 to 38 seconds. The script
lists every test, orders them by a hash of their full title, and deals them out one at a time.

Playwright skips a list line that matches nothing without complaint. The script therefore fails on a
title it cannot write in that format, such as one containing `›` or surrounding spaces. WebKit keeps
`--shard`, because its few long cases already spread evenly.

### Widths

Each E2E case costs a cold page load, about two seconds, so repeat one across widths only where the
layout differs. No breakpoint falls between 320px and 390px: cover a phone once, at the narrowest
width the case cares about, and a desktop once.

## Dependency updates and build work

Dependabot groups compatible minor/patch updates within each package ecosystem.
Major changes remain separate, and all existing manual-update exclusions stay in
place, including the intentional TypeScript split.

Phosphor icons use public `phosphor-svelte/lib/*Icon` subpaths. Direct imports
avoid compiling the full icon catalog before tree shaking. Production builds
also skip gzip-size reporting; dedicated size audits can still compress emitted files.

## Vitest 5 browser compatibility

The shared DOM Testing Library setup allows five seconds for `findBy*` and
`waitFor` assertions. Cold lazy component imports can exceed its one-second
default on CI; successful assertions still resolve as soon as the UI is ready.
Keep waiting for the actual loaded controls before checking focus or geometry.

Keep dependencies reached only through lazy surfaces in `optimizeDeps.include`
when Vite's initial scan misses them. Opening the lazy drafts menu once discovered
its icon dependency during CI and triggered dependency re-optimization.
Already mounted components retained the old Svelte runtime while lazy components
loaded the new one, causing `effect_orphan`, failed imports, and iframe timeouts.
Pre-bundling the lazy drafts-menu and audio-picker icon subpaths alongside CodeMirror
search prevents the mid-test reload; the browser tests retain their existing
behavioral assertions.

The browser suite disables the runner UI because its scaled iframe places some
component controls under the runner's resize divider, intercepting native clicks.
Tests still use Playwright and the same desktop and phone browser instances.

SvelteKit must preload a dependency that is first visited through a dynamic import and later through
a static import. Losing that preload adds an avoidable network dependency at startup. SvelteKit
3.5.0 fixed this upstream, so the repository no longer patches it. `module-preloads.test.ts` runs the
installed traversal over shared dependencies and cycles.

The editor preload helper reads the emitted chunk graph and inserts only missing hints into
the prerendered workbench, after Kit's hints and before inline styles. It does not hard-code
hashed filenames or preload optional dynamic dependencies.

`browserKitDefines` in `vite.config.ts` decodes SvelteKit's JSON literals in
Vitest's browser runtime globals while preserving Vite's compile-time expressions.
Vitest 5 otherwise assigns encoded strings directly: the empty base path becomes
quote characters and the `false` hash-routing flag becomes truthy. The existing
navigation assertions exercise the correct URLs.
