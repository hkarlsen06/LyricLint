# Performance harnesses

Use `workbench.mjs` for production-editor startup, paste-to-settled-diagnostics and separate main
and worker CPU profiles. See [Workbench](#workbench) for its
fixtures, completion evidence and exclusions. Native lint measurements below exclude Harper,
rendering, startup and networking. Neither harness alone ranks every operation in the project.

## Native comparisons

Build the same benchmark entry in each revision's checkout, after installing that revision's
locked dependencies. The builder stamps the source revision and whether the checkout is dirty:

```bash
bun scripts/performance/build-lint.ts /tmp/lint-before.mjs
# In the other revision's checkout:
bun scripts/performance/build-lint.ts /tmp/lint-after.mjs
node scripts/performance/compare-lint.mjs /tmp/lint-before.mjs /tmp/lint-after.mjs .audit/comparison.json
```

The comparator launches five fresh process pairs in alternating order. It verifies scenario and
fixture identity, runtime, completed work, diagnostic counts and complete document/diagnostic
hashes before summarizing medians and ranges of process medians. Both bundle files are hashed
before measurement and checked before and after every child run; revision and dirty-state metadata
must remain stable within each side. Nonzero exits, timeouts and
invalid or incompatible results fail the command. The report remains `complete: false` until
all pairs and summary validation succeed. Output parent directories must already exist.

For per-rule timings, pass `--rules` to the comparator. These instrumented timings include timer
overhead and are separate from uninstrumented end-to-end native-pass timings. Shared-helper gains
cannot be attributed independently to every caller. Build both bundles before measuring; run
comparisons without concurrent builds, browser suites or other benchmarks.

`scripts/benchmark-lint.ts` still runs directly with Bun and prints nine-batch distributions for
24-, 80- and 800-line typing revisions plus cache churn. Its fixture definitions live in
`lint-workloads.ts`. Direct runs are marked `unstamped`; use the builder for paired comparisons.

## Exact diagnostic comparisons

The differential entry compares the four text rules changed in the November 2026 optimization:
ad-libs, title case, censored masks and symbols. It is a scoped correctness sweep, not a performance
measurement or complete catalog audit. Compile the same entry against each source revision:

```bash
bun scripts/performance/build-lint.ts /tmp/check-before.mjs --differential
# In the other revision's checkout:
bun scripts/performance/build-lint.ts /tmp/check-after.mjs --differential
node scripts/performance/differential-lint.mjs /tmp/check-before.mjs /tmp/check-after.mjs
```

The driver checks complete ordered diagnostics and fixes across 24,000 deterministic generated
cases in English, French and Norwegian, including Unicode, markup and literal UTF-16 ranges.
A mismatch prints its input and exits nonzero. Detector equivalence is covered separately by
`src/lib/languages/statistical-detector.test.ts` against the original dependency.

## Verification

`bun run perf:test` exercises the tooling's failure paths in CI and the full local test chain.
It rejects mismatched outputs, incompatible fixtures and runtimes, missing work, stale rule
scopes, failed children and incomplete editor settlement. These are deterministic checks, not
speed thresholds. For published-release verification, use `bun run release:check` as described
in [deployment guidance](../../docs/ci.md).

## Lighthouse and browser vitals

Startup and interaction audits run against a production build served by `serve.mjs`, with `lighthouse.mjs` for page load and `browser-vitals.mjs` for interactions.

## Workbench

### Run

Build once, start a production preview, and run the harness without a concurrent build, test
suite or benchmark:

```bash
bun run build
bun run preview -- --host 127.0.0.1 --port 4188 --strictPort
```

In a second shell:

```bash
bun scripts/performance/workbench.mjs http://127.0.0.1:4188 .audit/workbench 5
```

The last argument is the number of fresh browser contexts. Five is the default. The harness
uses Chromium at 1350 by 940, English, normal motion and no CPU or network throttling. It rejects
a dev server and requires the built release manifest. Every sample and the separate profile
must identify the same release revision.

Each context measures navigation to a painted editable field, the first bulk insertion, and
two changed-text replacements. `editor.fill` is a browser bulk-input action, not a measurement
of system clipboard access. The first insertion includes lazy native and language initialization,
Harper's debounce, worker startup and WASM loading. Later replacements reuse those initialized
modules. Fresh contexts do not imply a cold operating-system or origin-server cache.

### What counts as settled

The timer starts at the browser's input event, before the editor processes it. Completion requires:

- Native rules are no longer pending.
- The observed Harper worker answers a `lint` request for the current operation.
- No worker RPC remains pending.
- Native and Harper diagnostic rows exist at the current fixture's exact offsets.
- Two animation frames have elapsed after the worker response and the diagnostic DOM has been
  quiet for at least 100 ms.

The fixture intentionally contains `tommorrow` for the native spelling rule and `sentnce` for
Harper. Each replacement shifts their offsets, preventing stale rows from satisfying the check.
The fixture, required findings and worker protocol are maintained together. A dependency change
that removes either finding fails the harness rather than yielding an apparently faster sample.

After recording the endpoint, the harness copies the editor's lyrics and checks them exactly.
This validation is outside the reported insertion time. Visual DOM text is not canonical lyric
text because fix previews and other widgets can add words. Browser and worker errors invalidate
samples. The report starts with `complete: false` and becomes complete only after all samples
and worker profiles succeed. Missing native findings, disabled Harper, absent worker replies or stale rows time out
and leave failure details in `report.json`. The wait is bounded at 60 seconds.

### CPU profiles

After the unprofiled samples, one additional fresh context repeats the scenario with Chromium's
sampling profiler enabled. CDP attaches to dedicated workers before their code runs. The run
writes `main.cpuprofile`, a profile for each worker, and per-target sampled self-time summaries.
Each invocation uses a unique `profiles-<runId>/` folder named in `report.json`, so captures from
a previous invocation cannot be mistaken for the current run.
It fails if no worker target is captured, so a main-thread-only trace cannot stand in for Harper.
The raw profiles can be opened in a compatible DevTools performance viewer.

`report.json` keeps profiled observations separate from reported wall-time samples. CPU summaries
exclude idle, root and unattributed program samples. They estimate sampled self CPU, not total
process CPU, wall latency, or additive end-to-end time. Worker and main-thread work can overlap.
Profiles include observer, automation and copy-validation overhead. Inspect raw stacks before
attributing a hot function to the application. The quiet-window duration is also part of the
reported wall endpoint, not application compute time.

### Coverage and checks

Coverage includes startup, native linting, the actual Harper RPC and worker, diagnostic merging,
and painted diagnostic presentation. It excludes media playback, remote assistant inference,
offline/service-worker lifecycle, compositor/GPU CPU attribution and field INP. Service workers
are blocked so each context exercises the supplied build rather than a retained offline shell.
Use the route audit and offline tests for those separate scenarios.

`workbench-observer.test.mjs` checks that missing replies, pending work, stale rows, absent input,
unpainted output and worker errors cannot count as success. It also verifies that sampled CPU
summaries exclude idle and unattributed time. A real production-build run is still required to
verify the current browser, fixture, Harper serialization protocol and worker profiling support.
