# The marketing site: the landing composition, its shots and loops, the palette, the brand

Touches: `src/routes/(site)/+page.svelte`, `src/routes/(site)/+layout.svelte`,
`src/lib/ui/styles/site.css`, `src/lib/ui/layout/AppWordmark.svelte`,
`src/lib/ui/styles/global.css`, `src/lib/ui/styles/workbench.css`,
`scripts/render-workbench-shot.mjs`,
`scripts/render-motion.mjs`, `scripts/render-mobile-loop.mjs`, `scripts/key-overlay.mjs`,
`scripts/render-all.mjs`, `scripts/shot-scene.mjs`,
`src/lib/ui/layout/NavigationSplash.svelte`, `src/lib/ui/layout/BootScreen.svelte`,
`src/lib/ui/layout/workbench-navigation.ts`,
`scripts/player-shot-scene.mjs`, `scripts/hero-shot-scene.mjs`, `scripts/shot-lyrics.mjs`,
`scripts/fixtures/city-lights.json`, `scripts/fixtures/city-lights.jpg`,
`scripts/write-shot-dimensions.mjs`, `src/lib/assets/shot-dimensions.json`,
`src/lib/assets/hero-tutorial.json`, `src/lib/ui/site/DemoCaptions.svelte`, `src/lib/ui/site/demo-captions.ts`,
`src/lib/ui/site/autoplay-in-view.ts`,
`src/lib/ui/layout/AppWordmark.svelte`, `src/lib/assets/lyriclint-mark.svg`

## The rules

- Shared design foundations load at the root; the app layout loads workbench styles,
  the site layout loads site/reference styles, and only the homepage loads landing styles.
  Keep shared wordmark, diagnostic, overlay, assistant, touch-target and motion rules available
  without opening the workbench. Route CSS loads synchronously before its surface renders.
  Stylesheets smaller than 50,000 UTF-16 code units are embedded by SvelteKit in the
  prerendered HTML; larger sheets retain normal blocking links.
  The guide uses ordinary document scrolling with a sticky site header and a desktop sidebar.
  Phones keep that header while article routes offer ordinary return links above the reader.
  Fragment headings clear the header; the former pane glass and floating bottom navigation
  are retired. Other mobile site pages retain their normal nonsticky header.
- Internal navigation to a different pathname starts a root-owned wordmark splash
  as route loading starts, including history traversal and different pages of the same dynamic
  route. Browsing within `/guidelines/`, including topic/check links and their Back/Forward
  history, skips the splash because the guide remains mounted; so does browsing between
  `/docs/` pages, whose frame and sidebar stay mounted. Entering or leaving either section
  still uses it. Query and fragment changes within a page do not start it. The destination loads
  concurrently and releases the splash on navigation completion. The workbench's editor code is
  requested with the route, not after it mounts. The workbench additionally
  waits for editor readiness, storage/editor failure, or its another-tab notice. Release waits
  visually for the spring and radial explosion to finish, including fast cached navigations.
  New input dismisses it immediately; a superseding route owns its own readiness wait.
  View Transitions handles page-to-splash and splash-to-destination separately; update callbacks
  wait only for Svelte's DOM flush, never for a download. The route commits only after the entry
  callback mounts the cover, preventing a cached page from flashing before the splash.
  Downloads continue while that callback runs. Skipped callbacks read the latest
  requested visibility so explicit dismissal cannot restore a stale splash. Unsupported browsers
  use the CSS sequence without snapshots; reduced motion skips transitions, the minimum hold,
  and the explosion while keeping the mark and waveform static. Direct visits and reloads do
  not show it. `BootScreen.svelte` restores the sequence removed in `456a34c8` without its
  reading delay: a 380ms pull to 1.22, 420ms collapse, and a 420ms radial reveal at the
  bracket collision. The pull animates a registered custom property on the main thread, so
  it starts only after the entry view transition has finished (`start` on `BootScreen`);
  under the crossfade it dropped every other frame. Until then the wordmark holds open.
  The shockwave's first frame sets `data-blasting` and dispatches `bootBlastEvent`; the
  workspace's row entrance (`shell.md`) waits for it so the lyrics reveal as the mask opens.
  A slower destination uses the shared waiting wave after the collapse, then explodes on readiness.
- The landing page is a composition read once: claim and proof in one screen, `--lp-display`
  is its own marketing ramp, section headings stand alone (no eyebrows), runs of facts are
  one bordered object with hairlines inside, the measure goes on the heading itself. The
  hero's backdrop is bare canvas (no grid, no pattern, no glow), the shot sits flat with the amber bloom behind it (no tilt), and the
  floating marks are two corrections (a flagged form wearing the editor's wavy underline,
  over the form the linter writes), `aria-hidden`, confined away from the headline band and
  the shot.
- Every product shot is generated (`render-workbench-shot.mjs` / `render-motion.mjs` over
  shared scene helpers: the still and the loop must not drift). Detail transcriptions are
  invented; the hero uses the author-authorized City Lights lyrics and artwork from
  `scripts/fixtures/`, shared through `hero-shot-scene.mjs`. Its scripted transcription and
  review sequence uses real workbench controls; only the capture provider clock is simulated.
  The finished document holds before a normal loop cut, without undoing the transcription.
- Loops are frames encoded by a **real** ffmpeg (Playwright's bundled one decodes almost
  nothing), run with `node` not `bun`, with our own drawn cursor (`pointer-events: none` is
  load-bearing. Anything hittable under it dismisses the surface being filmed). Crops are
  the union across time; the caret is parked at the top first. Capture keeps its 60fps scene clock;
  shipped WebM loops sample every other frame at 30fps, preserving scene and subtitle timing.
- Product loops use an overlaid image until the video has a decoded frame. The hero
  image shows the same song populated in Review, deliberately distinct from the video
  opening on a blank draft. It shares the video's dimensions, has responsive candidates and
  high fetch priority; its loop selects a single source on first playback, using the 1280-pixel
  variant below 30rem. Failed playback keeps the still instead of trying the other rendition.
  Detail images also have responsive width candidates; they and the Discord
  iframe are lazy. Videos have no native poster (which would duplicate the responsive
  download) and use `preload="none"`. Explicit video dimensions reserve the frame;
  the generators refresh `shot-dimensions.json` from the encoded files via ffprobe, and the
  page consumes it for image/video dimensions and responsive width descriptors.
  `autoplayInView` (`autoplay-in-view.ts`, shared with the docs' figures) decodes the image
  only on arrival, rewinds on both edges, and keeps reduced-motion readers on the still. Landing video e2e checks pin the handoff and geometry.
- Harper loops/shots must keep their scene honest: lyric documents read as run-on sentences,
  and past Harper's length threshold a document-wide `Readability` finding plus `dedup: true`
  swallowed everything. The provider de-dups *after* filtering, pinned against real WASM in
  `harper.test.ts`; the filming script asserts exactly one finding.
- The live demo treats canceled Harper initialization as retryable on a subsequent lyric edit.
  Cancellation never immediately retries in a departing page. Genuine engine failures still
  disable grammar checking for that demo instance; native checks continue in both cases.
- `.site` pins the workbench's own dark scheme value for value, a complete palette, because
  derived tokens inherit substituted values (`--color-control: var(--color-surface)` resolves
  at `:root`). `site-palette.test.ts` walks the derivation graph and strips comments first.
  `--color-chrome` re-anchors, and the bulk strip's chrome fill is what separates it from the
  canvas below; it has no border. Do not remove the fill. The noise film is anti-banding, not decoration.
- The app is named for what a reader does there: `Check lyrics` in the header, `Check your lyrics`
  on every button that opens it. Most readers land on a guide page from a search, and the header is
  all that tells them what LyricLint is. Do not return it to `App` or `Open the workbench`.
  Reference copy says what `LyricLint` does and leaves `workbench` to the docs.
- No page sets a minimum width. A phone zoomed to 200% for larger text is about 206 CSS pixels
  wide, and the old `20rem` floor cut every page in half there. `e2e/lyriclint.spec.ts`
  (*pages reflow in a phone window zoomed…*) pins it.
- On a phone the site header loses fill and border below `46rem`; on a laptop it is sticky
  chrome whose height must equal the workbench toolbar's (pinned in `e2e/lyriclint.spec.ts`)
  and whose gutter is the prose gutter. The nav is chrome and does not underline.
  `theme-color` and the top of the page are one decision (`theme-color.test.ts`).
- The demo editor is as tall as its verse: `autoHeight`; the host
  owns no size and paints nothing; the prerendered stand-in must be the shape the editor
  will be; `autoHeightTheme` wins specificity via `&.cm-editor`.
- The wordmark is one rig driven by `--wm-open` alone (a registered `@property`); nothing
  else transitions (`AppWordmark.svelte.test.ts` asserts it). The landing page parks it open
  (`animated={false}`); the prop is `entrance`, never `intro` (a Svelte mount option). The
  press latches; only a mouse leaving releases. The toolbar handoff spends `--wm-in` as a
  width against the live `--wm-width` sum. Everything is `em`; `ch` is exact because it is
  monospaced.
- The favicon uses the full bracketed wave in white on a dark yellow
  (`#a87500`) rounded square, with heavier strokes for tab sizes. Generate both PNG favicons and the Apple
  touch icon from that SVG using a sized wrapper, never by rewriting SVG attributes.
  Safari verification requires clearing website data; normal reloads retain cached icons.
