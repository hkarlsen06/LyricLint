import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import type { ResolvedConfig as VitestResolvedConfig } from 'vitest/node';
import type { Plugin } from 'vite';
import { playwright } from '@vitest/browser-playwright';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { editorPreloadPlugin, withEditorPreloads } from './src/lib/build/editor-preloads.js';
import { harperWasmPlugin } from './src/lib/build/harper-wasm.js';
import { legacyReferenceDestination } from './src/lib/reference/legacy-redirects.js';
import { legacyWorkbenchDestination } from './src/lib/workbench-redirect.js';

/**
 * One port for dev and preview: the Spotify redirect URI is matched as a whole
 * string and MusicKit tokens are kept per origin. Preview also inherits
 * `server.https`, which breaks Playwright's `http://127.0.0.1` base URL on a
 * machine with certs. Only dev falls forward when the port is taken.
 */
const DEV_PORT = 5173;

/**
 * The inline script at the top of `src/app.html`, which takes a hand-over
 * link's fragment out of the address before any other script runs. The meta
 * policy governs only what follows it, so this source matters the day the
 * policy becomes a header; computed from the file, it cannot drift from it.
 */
const handoffScriptSource = ((): `sha256-${string}` => {
	const html = readFileSync(new URL('./src/app.html', import.meta.url), 'utf8');
	const script = /<script>([\s\S]*?)<\/script>/u.exec(html)?.[1];
	if (script === undefined) throw new Error('src/app.html no longer carries its hand-over script.');
	return `sha256-${createHash('sha256').update(script).digest('base64')}`;
})();

// Chromium can report pointer:none after CDP touch emulation is disabled.
// Vitest isolates files with iframes but reuses their containing page, so a
// later desktop test can inherit that input state. Phone-only files explicitly
// enable touch before each test and can share an instance. Each mixed-input
// file gets its own instance so it always begins with a real fine pointer.
// `touch-emulation-policy.test.ts` fails when a file that emulates touch is in neither list.
// Rules: docs/subsystems/responsive.md
const phoneTestFiles = [
	'src/lib/editor/conversion-linked-phone.svelte.test.ts',
	'src/lib/editor/linked-scope-phone.svelte.test.ts',
	'src/lib/ui/layout/MobileCommands.svelte.test.ts',
	'src/lib/ui/layout/MobileMedia.svelte.test.ts',
	'src/lib/ui/layout/MobileWorkspace.svelte.test.ts'
];
const mixedInputTestFiles = [
	'src/lib/editor/conversion-sections.svelte.test.ts',
	'src/lib/editor/EditorPane.svelte.test.ts',
	'src/lib/editor/caret-layer.svelte.test.ts',
	'src/lib/editor/keyboard-commands.svelte.test.ts',
	'src/lib/ui/assistant/AssistantPanel.svelte.test.ts',
	'src/lib/ui/layout/DesktopMedia.svelte.test.ts',
	'src/lib/ui/layout/CompareDialog.svelte.test.ts',
	'src/lib/ui/layout/ExportDialog.svelte.test.ts',
	'src/lib/ui/layout/LanguagePicker.svelte.test.ts',
	'src/lib/ui/layout/ProfilePicker.svelte.test.ts',
	'src/lib/ui/media/MediaStrip.svelte.test.ts',
	'src/lib/ui/state/media-video-focus.svelte.test.ts'
];

/**
 * The dev server's certificate, when this machine has made one.
 *
 * `vite dev --host` on plain http is not a secure context anywhere but
 * `localhost`, so a phone on the LAN loses everything gated behind one, most
 * visibly the YouTube player, whose iframe inherits the parent page's
 * insecurity and cannot decrypt a DRM-protected track. `bun run certs` writes
 * the pair; a machine that has not run it still gets a working http dev server,
 * because a checkout should not require a certificate to boot.
 */
function devHttps(): { key: Buffer; cert: Buffer } | undefined {
	const key = 'certs/dev-key.pem';
	const cert = 'certs/dev-cert.pem';
	if (!existsSync(key) || !existsSync(cert)) return undefined;
	return { key: readFileSync(key), cert: readFileSync(cert) };
}

/**
 * Print the loopback literal where Vite would print `localhost`.
 *
 * The URL in the terminal is the one that gets clicked, so it has to be the one
 * that works, and `https://localhost:5173/` does not, for the one thing in this
 * application that leaves the origin. Spotify rejects the *name* `localhost` in
 * a redirect URI at any scheme (see `docs/subsystems/media-spotify.md`), so a dev session started from the printed URL fails its sign-in
 * with an error that blames TLS.
 *
 * Rewriting the printed URL rather than setting `server.host` is deliberate:
 * binding to `127.0.0.1` would take the LAN entry with it, and the phone on that
 * address is how the whole keyboard-inset and coarse-pointer story gets tested.
 * The server still listens on everything `--host` gave it; only the line that
 * names the local one changes.
 *
 * `resolvedUrls` is populated before `printUrls` runs, so mutating it here also
 * fixes what `--open` would launch.
 */
function loopbackLiteralUrls(): Plugin {
	return {
		name: 'lyriclint:loopback-literal-urls',
		configureServer(server) {
			const print = server.printUrls.bind(server);
			server.printUrls = () => {
				const urls = server.resolvedUrls;
				if (urls) {
					urls.local = urls.local.map((url) => url.replace('://localhost:', '://127.0.0.1:'));
				}
				print();
			};
		}
	};
}

/** Mirror the production Pages redirects before either local server serves static HTML. */
function migrationRedirects(): Plugin {
	const middleware: import('vite').Connect.NextHandleFunction = (request, response, next) => {
		const url = new URL(request.url ?? '/', 'http://localhost');
		const destination = legacyWorkbenchDestination(url) ?? legacyReferenceDestination(url);
		if (!destination) return next();
		response.writeHead(308, { Location: destination });
		response.end();
	};
	return {
		name: 'lyriclint:migration-redirects',
		configureServer(server) {
			server.middlewares.use(middleware);
		},
		configurePreviewServer(server) {
			server.middlewares.use(middleware);
		}
	};
}

/** Keep Vitest 5's runtime globals consistent with Vite's compiled literals. */
function browserKitDefines(): Plugin {
	return {
		name: 'lyriclint:browser-kit-defines',
		configResolved(config) {
			// SAFETY: Vitest adds its runtime defines in an earlier config hook;
			// the optional field is checked before use outside a browser test run.
			const test = config.test as typeof config.test &
				Partial<Pick<VitestResolvedConfig, 'defines'>>;
			if (!test?.browser?.enabled || !test.defines) return;
			// Vitest 5 hands browser workers Vite's raw replacement expressions.
			// Its runtime setup assigns them directly, so `false` becomes truthy
			// and the empty base path becomes two quote characters. Copy the map:
			// Vite still needs the original expressions for compile-time replacement.
			test.defines = { ...test.defines };
			for (const [key, value] of Object.entries(test.defines)) {
				if (!key.startsWith('__SVELTEKIT_')) continue;
				try {
					test.defines[key] = JSON.parse(value);
				} catch {
					// Expressions such as the dev payload remain Vite's responsibility.
				}
			}
		}
	};
}

export default defineConfig(({ mode }) => ({
	/**
	 * Name the proxied host, so the tailnet dev server answers it.
	 *
	 * Caddy on the VPS terminates TLS for `dev.lyriclint.com` and forwards here
	 * with that Host header intact. Vite refuses a Host it was not told about,
	 * as a DNS-rebinding defence, and answers 403 before any route runs, which
	 * reads as the dev server being down rather than being picky.
	 *
	 * The certificate pair `devHttps` looks for stays a local-machine concern:
	 * over the tailnet the proxy is what makes the origin secure, so the phone
	 * gets its secure context without this checkout owning a key.
	 */
	server: {
		port: DEV_PORT,
		https: devHttps(),
		allowedHosts: ['dev.lyriclint.com'],
		// Rule attachments resolve canonical facts from the generated assistant
		// corpus. SvelteKit's dev allowlist otherwise contains only `src`, so the
		// lazy JSON import is rejected even though it lives in this repository.
		fs: { allow: ['services/rules-assistant/generated'] }
	},
	/**
	 * `host: true` because Caddy reaches preview over the tailnet, and the dev
	 * script's `--host` flag does not carry over. `allowedHosts` and `https` are
	 * inherited from `server`; do not copy them here.
	 */
	preview: {
		port: DEV_PORT,
		// Caddy always targets this port. Falling forward would leave the public
		// dev URL on an older preview process with a stale build-asset index.
		strictPort: true,
		host: true
	},
	build: {
		reportCompressedSize: false,
		/**
		 * Inline Apple's badge, whatever its size.
		 *
		 * Vite inlines an asset as a data URI below `assetsInlineLimit`, which
		 * defaults to 4096 bytes; Apple's lockups are around 7.5KB each because
		 * Illustrator exported them, so they shipped as separate files and the badge
		 * visibly popped in a moment after a song attached. That request only starts
		 * when the element mounts, which is exactly the moment the user is looking at
		 * the row it appears in.
		 *
		 * The alternative of minifying the files is off the table: their guidelines
		 * say use their artwork unmodified, and inlining is byte-for-byte the same
		 * file. A function rather than a raised global limit, because everything else
		 * in the build should keep the default: this is one exception with a reason,
		 * not a new threshold.
		 */
		assetsInlineLimit: (filePath: string) =>
			filePath.includes('apple-music-listen-on') ? true : undefined
	},
	// `PUBLIC_` alongside Vite's own prefix, so `import.meta.env.PUBLIC_*` carries
	// the same variables SvelteKit's `$env/static/public` would, without the two
	// failure modes that module has here: it refuses to compile when a variable is
	// unset, and its dynamic twin reads `process` at module scope, which the
	// browser test environment does not have.
	envPrefix: ['VITE_', 'PUBLIC_'],
	// These dependencies first appear in lazy surfaces. Pre-bundle them so opening
	// search, the drafts menu or the audio picker cannot invalidate a live editor or browser test's
	// Svelte runtime. See docs/ci.md.
	optimizeDeps: {
		include: [
			'phosphor-svelte/lib/ArrowDownIcon',
			'@codemirror/search',
			'phosphor-svelte/lib/DownloadIcon',
			'phosphor-svelte/lib/EarIcon',
			'phosphor-svelte/lib/FileAudioIcon',
			'phosphor-svelte/lib/MusicNotesMinusIcon',
			'phosphor-svelte/lib/PencilIcon',
			'phosphor-svelte/lib/PlaylistIcon',
			'phosphor-svelte/lib/UsersIcon',
			'phosphor-svelte/lib/WaveformIcon'
		]
	},
	plugins: [
		migrationRedirects(),
		editorPreloadPlugin(),
		harperWasmPlugin(),
		sveltekit({
			// Fixture credentials and generated output stay outside deployment builds.
			...(mode === 'capture' ? { outDir: '.svelte-kit-capture' } : undefined),
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// Cloudflare Pages treats a static site without a top-level 404 page
			// as an SPA and rewrites unknown paths to index.html. A missing hashed
			// asset must remain a 404 rather than becoming 200 text/html.
			adapter: withEditorPreloads(
				adapter({
					fallback: '404.html',
					...(mode === 'capture' ? { pages: 'build-capture', assets: 'build-capture' } : undefined)
				})
			),
			// Deliver the route's small stylesheets with its prerendered HTML, avoiding
			// blocking CSS round trips on a cold mobile load. Kit preserves cascade
			// order and retains external assets for client-side navigation.
			inlineStyleThreshold: 50_000,
			/**
			 * The Content-Security-Policy, carried by SvelteKit rather than by
			 * `static/_headers`.
			 *
			 * Every page here is prerendered (`prerender = true` on the root layout),
			 * and a prerendered page carries an inline hydration `<script>`. Reaching
			 * for `script-src 'unsafe-inline'` to admit it would give up most of what a
			 * CSP is for, so `mode: 'hash'` is the answer instead: SvelteKit hashes its
			 * own inline script and adds the `sha256-` source itself, and it emits the
			 * whole policy as a `<meta http-equiv>` in each prerendered document. That
			 * travels with the markup, which matters here more than usual: the service
			 * worker serves navigations out of its own cache, where the headers are
			 * whatever was fetched at install, while a meta tag is part of the document
			 * being replayed.
			 *
			 * `mode` is stated rather than left at `'auto'` even though `'auto'` would
			 * resolve to the same thing: nonces on a prerendered page are insecure and
			 * SvelteKit forbids them, so the only mode this site can ever use is this
			 * one, and saying so keeps a future non-prerendered route from silently
			 * changing the mechanism.
			 *
			 * `frame-ancestors` lives in `static/_headers`, because it is one of the
			 * three directives (with `report-uri` and `sandbox`) a `<meta>` policy
			 * ignores, and SvelteKit drops it from the tag rather than emitting something
			 * that does nothing. That split is deliberate and is the whole of the
			 * hybrid: everything expressible in a document goes here, and the one
			 * directive that has to be a header goes there, beside the
			 * `X-Frame-Options: DENY` it restates in the modern spelling.
			 *
			 * The media sources and assistant contact third-party origins on a press.
			 * Cloudflare also injects its Web Analytics beacon at the edge on page load.
			 * A wildcard appears only where a vendor's own player spreads across
			 * subdomains we do not choose.
			 */
			csp: {
				mode: 'hash',
				directives: {
					// The floor. Everything not named below resolves to same-origin.
					'default-src': ['self'],

					// `wasm-unsafe-eval` is Harper: `harper.js` fetches a same-origin
					// hashed `.wasm` and runs `WebAssembly.instantiateStreaming`, which
					// Chromium checks against `script-src`. It is NOT `unsafe-eval`:
					// nothing in the bundle calls `eval` or `new Function`, and the
					// grammar checker is the only WebAssembly here.
					//
					// The first four hosts are scripts injected by a press:
					// Turnstile's challenge, YouTube's IFrame API, Spotify's Web
					// Playback SDK, and Apple's MusicKit. SvelteKit appends the
					// `sha256-` for its own inline hydration script; the one before it
					// is `src/app.html`'s.
					'script-src': [
						'self',
						'wasm-unsafe-eval',
						handoffScriptSource,
						'https://challenges.cloudflare.com',
						'https://www.youtube.com',
						'https://sdk.scdn.co',
						'https://js-cdn.music.apple.com',
						// Cloudflare Web Analytics, injected at the edge.
						'https://static.cloudflareinsights.com'
					],

					// Harper's `WorkerLinter` builds its worker from a `blob:` URL, since the
					// worker body is inlined in the package and blob-ified at runtime,
					// so there is no same-origin URL to name. A blob worker inherits
					// this document's policy, which is what lets its `.wasm` fetch pass
					// under `connect-src 'self'`.
					'worker-src': ['self', 'blob:'],

					// `unsafe-inline` is required and is the one real concession in this
					// policy, for three independent reasons that cannot be hashed:
					// CodeMirror injects `<style>` elements through `StyleModule` at
					// runtime, Svelte's transitions create `<style>` elements for their
					// keyframes, and the boot screen writes its timings as a `style`
					// attribute. Under a meta CSP there is no build step that could see
					// any of them.
					//
					// It is also load-bearing that this list carries no hash: a browser
					// ignores `unsafe-inline` the moment a hash or nonce joins the same
					// directive, and SvelteKit reads `unsafe-inline` here as its signal
					// to stop adding style hashes at all. Adding one back would silently
					// re-break every surface above.
					'style-src': ['self', 'unsafe-inline'],

					// `data:` is Vite's own inlining: the Apple Music badge lockups by
					// the exception in `build.assetsInlineLimit`, plus whatever else
					// falls under the default threshold. The three hosts are album art
					// and video stills.
					'img-src': [
						'self',
						'data:',
						'https://i.ytimg.com',
						'https://*.mzstatic.com',
						'https://*.scdn.co',
						'https://*.spotifycdn.com'
					],

					// Self-hosted in `static/fonts`, so no vendor and no `data:`.
					'font-src': ['self'],

					// `blob:` is a local audio file through `URL.createObjectURL`, and
					// is also how MusicKit feeds its media element. YouTube and Spotify
					// play inside their own frames and need nothing here.
					'media-src': ['self', 'blob:', 'https://*.apple.com', 'https://*.mzstatic.com'],

					'connect-src': [
						// The wasm asset, `_app/version.json`, and the service worker.
						'self',
						// Cloudflare Web Analytics beacon reports.
						'https://cloudflareinsights.com',
						// The rules assistant, a streaming NDJSON POST, not EventSource.
						'https://api.lyriclint.com',
						// YouTube Data API search, only after a press in the audio picker.
						'https://www.googleapis.com',
						// Spotify: the PKCE token exchange, then the Web API. The
						// wildcards are the Web Playback SDK's own traffic once it
						// connects: a websocket to `dealer.spotify.com` and calls to
						// `spclient` and `apresolve`, which this repository never names
						// and cannot narrow.
						'https://accounts.spotify.com',
						'https://api.spotify.com',
						'https://*.spotify.com',
						'wss://*.spotify.com',
						// Apple: the catalogue read this application makes, then
						// MusicKit's own: `amp-api`, the iTunes license hosts, metrics.
						'https://api.music.apple.com',
						'https://*.apple.com',
						// Artwork is fetched as well as drawn: `downloadImage` in
						// `ui/clipboard.ts` has to pull the bytes through `fetch` before
						// there is a blob to name, because `download` on an anchor is
						// ignored cross-origin. Without these, `Save artwork` degrades to
						// opening a tab every time.
						'https://*.mzstatic.com',
						'https://*.scdn.co',
						'https://*.spotifycdn.com',
						'https://i.ytimg.com',
						// Cloudflare's own recommendation for Turnstile.
						'https://challenges.cloudflare.com'
					],

					// The YouTube player, Turnstile's widget, and the Spotify SDK's DRM
					// frame. Apple signs in through a pop-up rather than a frame, but
					// MusicKit is the one remote source the deployed build ships and its
					// internals are not ours to enumerate.
					'frame-src': [
						'https://www.youtube-nocookie.com',
						'https://challenges.cloudflare.com',
						'https://sdk.scdn.co',
						'https://*.apple.com',
						// The Discord server widget on the landing page's community section.
						'https://discord.com'
					],

					// No plugins, ever.
					'object-src': ['none'],
					// A `<base>` injection cannot re-point every relative URL on the page.
					'base-uri': ['self'],
					// Nothing here posts anywhere; Spotify's authorize step is a
					// top-level redirect rather than a form.
					'form-action': ['self'],
					'manifest-src': ['self']
				}
			},
			// `register: false` because SvelteKit's own registration runs in dev too,
			// and this worker is cache-first over every same-origin GET, which on a
			// dev server means every Vite module request. Its miss path ends in a
			// throw, so a dev server that restarts, re-optimizes a dep, or invalidates
			// a module URL stops producing a retriable network error and starts
			// producing a rejected dynamic import. The browser caches that rejection
			// against the URL, SvelteKit renders `+error.svelte`, and the tab cannot
			// route out of it. It also serves `static/` cache-first, so an edited
			// asset goes on being the old one. The workbench registers it itself,
			// under `dev`, in the root layout. Which static files it precaches is
			// decided in `src/service-worker/index.ts`.
			serviceWorker: { register: false }
		}),
		loopbackLiteralUrls(),
		browserKitDefines()
	],
	test: {
		expect: { requireAssertions: true },
		/**
		 * Pin the Spotify client id so picker tests exercise the configured section and
		 * never depend on a developer's untracked env files.
		 */
		env: {
			PUBLIC_SPOTIFY_CLIENT_ID: 'test-client-id',
			// A real-shaped, unsigned JWT expiring in 2100. It has to parse and it has
			// to be in date, because `appleMusicConfigured` checks `exp` rather than
			// mere presence: a bare string here would turn the feature off for the
			// whole suite and every Apple Music assertion would pass by not drawing.
			PUBLIC_APPLE_MUSIC_TOKEN:
				'eyJhbGciOiJFUzI1NiIsImtpZCI6IlRFU1RLRVlJRCJ9.eyJpc3MiOiJURVNUVEVBTUlEIiwiaWF0IjowLCJleHAiOjQxMDI0NDQ4MDB9.testsignature',
			PUBLIC_YOUTUBE_API_KEY: '',
			// Empty for the same reason, and it matters more here: the suite runs as a
			// development build, so a developer's own dev-tab label would otherwise
			// rename every tab `DocumentTitle` asserts on. The test that covers the
			// label stubs it per render.
			PUBLIC_DEV_TAB_TITLE: '',
			// Pinned so the assistant surfaces draw for their tests regardless of
			// what a developer's env files say. The URL is never fetched (every
			// test injects its own `ask`) and the site key never renders a widget.
			PUBLIC_ASSISTANT_ANSWERS_URL: 'https://assistant.test/v1/answers',
			PUBLIC_TURNSTILE_SITE_KEY: 'test-site-key'
		},
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'client',
					browser: {
						enabled: true,
						// Vitest 5's runner UI scales the iframe and intercepts edge clicks.
						ui: false,
						provider: playwright(),
						instances: [
							{
								browser: 'chromium',
								headless: true,
								exclude: [...phoneTestFiles, ...mixedInputTestFiles]
							},
							{
								browser: 'chromium',
								headless: true,
								name: 'client-phone',
								include: phoneTestFiles
							},
							...mixedInputTestFiles.map((file) => ({
								browser: 'chromium' as const,
								headless: true,
								name: `client-${file.split('/').at(-1)!.replace('.svelte.test.ts', '')}`,
								include: [file]
							}))
						]
					},
					/**
					 * A safeguard on test files per browser instance, each of which reuses a pool of
					 * pages. When measured it cost and prevented nothing, so re-measure before
					 * trusting it.
					 */
					maxWorkers: 4,
					/**
					 * Vitest refuses differing `maxWorkers` within one group. The node project is
					 * group 0, so it fails faster and frees its memory before the browsers start.
					 */
					sequence: { groupOrder: 1 },
					// Loads the token stylesheet so computed-style assertions see the
					// real design system rather than CSS fallbacks.
					setupFiles: ['./vitest-setup-client.ts'],
					include: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			},

			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					// Group 0, so these run before the browser project; see the note on
					// `sequence.groupOrder` there. CI gets one worker per core, because a node
					// worker is cheap and these files are the bulk of the run. A developer's
					// Mac is shared with other agents' builds, so a run there takes four.
					maxWorkers: process.env.CI ? undefined : 4,
					sequence: { groupOrder: 0 },
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
}));
