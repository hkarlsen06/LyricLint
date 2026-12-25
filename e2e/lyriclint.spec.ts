import { execFileSync } from 'node:child_process';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { corpusMetadata } from '../services/rules-assistant/generated/rules-context-meta.js';
import { musixmatchCorpusMetadata } from '../services/rules-assistant/generated/musixmatch-context-meta.js';
import {
	heroCaptions,
	heroPlaybackRate,
	playerCaptions
} from '../src/lib/ui/site/demo-captions.js';
import { docsPages as docsCatalog } from '../src/lib/docs/catalog.js';

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

/**
 * The page-side globals these probes hang on `window`. They exist only inside a
 * `page.evaluate` callback, written by one of them and read by the next; the
 * type is erased before the callback is serialised into the browser.
 */
interface ProbeWindow extends Window {
	__csp?: string[];
	__errorPageDocument?: string;
}

function editor(page: Page): Locator {
	return page.getByRole('textbox', { name: 'Lyrics editor' });
}

/**
 * Read the canonical document from CodeMirror state. DOM text is unusable for
 * byte-exact assertions: it flattens line breaks and includes decoration
 * widgets such as diagnostic badges.
 */
function docText(page: Page): Promise<string | null> {
	return page.evaluate(() => {
		interface ContentHandle {
			view: { state: { doc: { toString(): string } } };
		}
		interface ContentElement extends Element {
			cmView?: ContentHandle;
			cmTile?: ContentHandle;
		}
		const content = document.querySelector<ContentElement>('.cm-content');
		// Return null (instead of throwing) while the editor is still mounting,
		// e.g. immediately after a reload, so expect.poll keeps retrying.
		const handle = content?.cmView ?? content?.cmTile;
		return handle ? handle.view.state.doc.toString() : null;
	});
}

async function expectDocText(page: Page, expected: string): Promise<void> {
	await expect.poll(() => docText(page)).toBe(expected);
}

async function openWorkspace(page: Page): Promise<void> {
	await page.goto('/workbench/');
	await expect(editor(page)).toBeVisible();
}

async function replaceDocument(page: Page, text: string): Promise<void> {
	const textbox = editor(page);
	await textbox.click();
	await textbox.press(`${mod}+A`);
	await textbox.fill(text);
	await expectDocText(page, text);
}

async function waitForSaved(page: Page): Promise<void> {
	// The healthy save states draw nothing, so the wording is only in the
	// accessible name.
	await expect(page.getByLabel('Autosave status')).toHaveAttribute('aria-label', /Saved locally/u);
}

async function expectSocialPreview(page: Page): Promise<void> {
	await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
		'content',
		'https://lyriclint.com/social-preview.png'
	);
	await expect(page.locator('meta[property="og:image:width"]')).toHaveAttribute('content', '1200');
	await expect(page.locator('meta[property="og:image:height"]')).toHaveAttribute('content', '630');
	await expect(page.locator('meta[property="og:image:alt"]')).toHaveAttribute(
		'content',
		/LyricLint/u
	);
	await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
		'content',
		'summary_large_image'
	);
	await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
		'content',
		'https://lyriclint.com/social-preview.png'
	);
}

test('the homepage and workbench align the wordmark and link it home', async ({ page }) => {
	await page.goto('/');

	// The nav has the docs, one guide destination and the app, separate from
	// the brand: no `About` beside a wordmark that links the same page, and
	// the app named for what a reader does there. Re-adding a second way home is
	// the regression.
	const nav = page.getByRole('navigation', { name: 'Site' });
	await expect(nav.getByRole('link')).toHaveText(['Docs', 'Guide', 'Check lyrics']);
	const siteWordmark = page.locator('.site-header .app-wordmark');
	const siteHeader = page.locator('.site-header');
	await expect(siteWordmark).toHaveAttribute('data-state', 'static');
	await expect(siteWordmark).toHaveCSS('transition-property', 'none');
	await expect(siteHeader).not.toHaveAttribute('data-scrolled');
	const borderAtRest = await siteHeader.evaluate(
		(element) => getComputedStyle(element).borderBottomColor
	);
	const siteHeaderBox = await siteHeader.boundingBox();
	const siteWordmarkBox = await siteWordmark.boundingBox();

	// The masthead's contents align with the page container, not the viewport:
	// the brand shares a left edge with the headline and every paragraph.
	const heroInner = page.locator('.lp-hero__inner');
	const heroInnerBox = await heroInner.boundingBox();
	const heroGutter = await heroInner.evaluate((element) =>
		Number.parseFloat(getComputedStyle(element).paddingLeft)
	);

	// The transparent border is present at rest so the band never moves; only
	// its paint arrives once content starts travelling underneath the sticky
	// masthead.
	await page.evaluate(() => window.scrollTo(0, 40));
	await expect(siteHeader).toHaveAttribute('data-scrolled', 'true');
	await expect
		.poll(() => siteHeader.evaluate((element) => getComputedStyle(element).borderBottomColor))
		.not.toBe(borderAtRest);
	expect((await siteHeader.boundingBox())?.height).toBe(siteHeaderBox?.height);

	await page.getByRole('link', { name: 'Check your lyrics' }).first().click();
	await expect(editor(page)).toBeVisible();
	const toolbarBox = await page.locator('.document-toolbar').boundingBox();

	expect(siteHeaderBox).not.toBeNull();
	expect(siteWordmarkBox).not.toBeNull();
	expect(heroInnerBox).not.toBeNull();
	expect(toolbarBox).not.toBeNull();
	// The band is still exactly the workbench toolbar's height, so arriving at
	// the tool reads as the same window rather than a second product.
	expect(siteHeaderBox!.height).toBe(toolbarBox!.height);
	expect(siteWordmarkBox!.x).toBeCloseTo(heroInnerBox!.x + heroGutter, 1);

	await page.getByRole('link', { name: 'LyricLint home' }).click();
	await expect(page).toHaveURL(/\/$/u);
});

test('marketing home opens the canonical workbench', async ({ page }) => {
	await page.goto('/');

	await expect(
		page.getByRole('heading', { name: 'Catch Genius formatting problems before you submit.' })
	).toBeVisible();
	// The title the page actually ships. It was shortened in 220ded2 and this
	// assertion was not, so it had been failing since.
	await expect(page).toHaveTitle('Free lyric formatter for Genius transcriptions · LyricLint');
	await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /Genius/u);
	await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
	await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
		'href',
		'https://lyriclint.com/'
	);
	await expectSocialPreview(page);
	await expect
		.poll(async () =>
			(await page.locator('script[type="application/ld+json"]').allTextContents()).some((json) =>
				json.includes('"@type":"WebApplication"')
			)
		)
		.toBe(true);
	await page.getByRole('link', { name: 'Check your lyrics' }).first().click();

	await expect(page).toHaveURL(/\/workbench\/$/u);
	await expect(editor(page)).toBeVisible();
	await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
	await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
		'href',
		'https://lyriclint.com/workbench/'
	);
	await expect(page.locator('main.workspace h1')).toHaveText('LyricLint transcription workbench');
});

test('the landing page activates its real editor only near the live demo', async ({ page }) => {
	await page.goto('/');

	const fallback = page.locator('.site-demo__fallback');
	await expect(fallback).toBeVisible();
	await expect(editor(page)).toHaveCount(0);

	// Reaching the prerendered stand-in crosses the component's look-ahead
	// boundary. CodeMirror replaces the same-shaped text rather than joining the
	// first navigation, and the fallback retires once the real editor is ready.
	await fallback.scrollIntoViewIfNeeded();
	await expect(editor(page)).toBeVisible();
	await expect(fallback).toHaveCount(0);
});

test('the landing demo explains the header prerequisite before assigning voices', async ({
	page
}) => {
	for (const width of [1440, 900]) {
		await page.setViewportSize({ width, height: 1000 });
		await page.goto('/');
		const demo = page.locator('.lp-demo');
		await demo.scrollIntoViewIfNeeded();
		await expect(editor(page)).toBeVisible();
		await expect.poll(() => docText(page)).toMatch(/^Verse 1:/u);

		const heading = await demo.getByRole('heading').boundingBox();
		const frame = await demo.locator('.site-demo__editor').boundingBox();
		if (width === 1440) expect(Math.abs(heading!.y - frame!.y)).toBeLessThan(1);
		else expect(heading!.y).toBeGreaterThan(frame!.y + frame!.height);
		// The hint and picker take the same path at every width.
		if (width !== 1440) continue;

		// The initial selection explains its prerequisite without moving the copy.
		// Repairing the header then enables the ordinary performer picker.
		const word = await demo
			.locator('.cm-line')
			.nth(1)
			.evaluate((line) => {
				const text = line.firstChild!;
				const start = text.textContent!.indexOf('counted');
				const range = document.createRange();
				range.setStart(text, start);
				range.setEnd(text, start + 'counted'.length);
				const rect = range.getBoundingClientRect();
				return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
			});
		await page.mouse.dblclick(word.x, word.y);
		const tooltip = page.locator('.control-tooltip');
		await expect(tooltip).toHaveText('Fix the section header first to tag performers.');
		await expect(page.getByRole('status')).toHaveText(
			'Fix the section header first to tag performers.'
		);
		await expect(page.getByRole('dialog', { name: 'Assign performers' })).toHaveCount(0);
		const afterHint = await demo.getByRole('heading').boundingBox();
		expect(afterHint!.y).toBe(heading!.y);
		await page.keyboard.press('Escape');
		await expect(tooltip).toHaveCount(0);
		await editor(page).press('ArrowLeft');
		await demo.locator('[data-ll-diagnostic-range]').first().hover();
		await page.getByRole('button', { name: 'Use [Verse 1]', exact: true }).click();
		await expect.poll(() => docText(page)).toMatch(/^\[Verse 1\]/u);
		await page.mouse.dblclick(word.x, word.y);
		await expect(tooltip).toHaveCount(0);
		const picker = page.getByRole('dialog', { name: 'Assign performers' });
		await expect(picker).toBeVisible();
		await picker.getByRole('button', { name: 'Avery', exact: true }).click();
		await picker.getByRole('button', { name: 'Next', exact: true }).click();
		await picker.getByRole('button', { name: 'Blair', exact: true }).click();
		await picker.getByRole('button', { name: 'Apply', exact: true }).click();
		await expect(picker).toHaveCount(0);
		await expect.poll(() => docText(page)).toContain('<i>counted</i>');
		await expect.poll(() => docText(page)).toContain('Avery');
		await expect.poll(() => docText(page)).toContain('Blair');
	}
});

test('the landing demo keeps accepted and ignored findings dismissed while editing', async ({
	page
}) => {
	await page.goto('/');
	const demo = page.locator('.lp-demo');
	await demo.scrollIntoViewIfNeeded();
	await expect(editor(page)).toBeVisible();
	const lyrics =
		"[Verse]\nI counted every sign on the way\n\n[Hallway]\nYou said we'd drive until the radio gave out (Yeah)";
	await replaceDocument(page, lyrics);
	await demo.getByRole('heading').click();

	const findings = demo.locator('[data-ll-diagnostic-range]');
	await expect(findings).toHaveCount(1);
	await expect(findings).toHaveText('Hallway');
	await findings.hover();
	await page.getByRole('button', { name: "It's correct", exact: true }).click();
	await expect(page.locator('.popover')).toHaveCount(0);
	await expect(findings).toHaveCount(0);
	await expectDocText(page, lyrics);

	// Moving the accepted header and introducing a fresh finding proves that a
	// subsequent lint pass retains the decision while still checking other text.
	const edited = lyrics
		.replace('counted every', 'counted nearly every')
		.replace('(Yeah)', '(yeah)');
	await replaceDocument(page, edited);
	await demo.getByRole('heading').click();
	await expect(findings).toHaveCount(1);
	await expect(findings).toHaveText('yeah');
	await findings.hover();
	await page.getByRole('button', { name: 'Ignore', exact: true }).click();
	await expect(page.locator('.popover')).toHaveCount(0);
	await expect(findings).toHaveCount(0);
	await expectDocText(page, edited);
});

test('a landing video keeps its still until its first frame is ready', async ({ page }) => {
	let releaseVideo!: () => void;
	const videoReleased = new Promise<void>((resolve) => {
		releaseVideo = resolve;
	});
	await page.route('**/workbench.webm', async (route) => {
		await videoReleased;
		await route.continue();
	});

	await page.goto('/', { waitUntil: 'domcontentloaded' });

	const frame = page.locator('.lp-shot__frame').first();
	await frame.scrollIntoViewIfNeeded();
	const poster = frame.locator('.lp-shot__poster');
	await expect(poster).toBeVisible();
	await expect(poster).toHaveAttribute('fetchpriority', 'high');
	await expect(frame.locator('video')).not.toHaveAttribute('poster');
	await page.evaluate(() => document.fonts.ready);
	const before = await frame.boundingBox();
	await expect(frame).not.toHaveAttribute('data-video-ready', '');

	releaseVideo();
	await expect(frame).toHaveAttribute('data-video-ready', '');
	await expect(poster).toHaveCSS('opacity', '0');
	expect(await frame.boundingBox()).toEqual(before);
});

test('a failed mobile hero keeps its still without downloading the desktop video', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const requested: string[] = [];
	await page.route(/\/workbench(?:-mobile)?\.webm$/, async (route) => {
		requested.push(new URL(route.request().url()).pathname);
		await route.abort('failed');
	});
	await page.goto('/');
	const frame = page.locator('.lp-hero .lp-shot__frame');
	const video = frame.locator('video');
	await frame.scrollIntoViewIfNeeded();
	await expect(video).toHaveAttribute('src', /\/workbench-mobile\.webm$/);
	await expect
		.poll(() => video.evaluate((element: HTMLVideoElement) => element.error?.code))
		.toBe(4);
	await expect(frame).not.toHaveAttribute('data-video-ready', '');
	await expect(frame.locator('.lp-shot__poster')).toHaveCSS('opacity', '1');
	expect(requested).toEqual(['/workbench-mobile.webm']);
});

// Each viewport is an independent media lifecycle with its own page and decoder.
for (const width of [390, 1280]) {
	test(`landing video frames keep their dimensions through loading at ${width}px`, async ({
		page
	}) => {
		await page.setViewportSize({ width, height: 844 });
		await page.goto('/');
		await page.evaluate(() => document.fonts.ready);
		const player = page.locator('.lp-player');
		await expect(player.locator('figcaption')).toHaveCount(0);
		await expect(player).not.toContainText('F7');
		await expect(player).toContainText('tap Space as each line starts');
		const playerFrame = await player.locator('.lp-shot__frame').boundingBox();
		const playerCopy = await player.locator('.lp-split__copy').boundingBox();
		if (width >= 1280) {
			expect(playerFrame!.y + playerFrame!.height / 2).toBeCloseTo(
				playerCopy!.y + playerCopy!.height / 2,
				0
			);
		} else {
			expect(playerFrame!.x).toBeGreaterThanOrEqual(0);
			expect(playerFrame!.x + playerFrame!.width).toBeLessThanOrEqual(width);
			expect(playerCopy!.y).toBeGreaterThanOrEqual(playerFrame!.y + playerFrame!.height);
		}
		for (const scene of ['player', 'song']) {
			await expect(page.locator(`video[src$="workbench-${scene}.webm"]`)).toHaveCount(1);
			await expect(page.locator(`img[src$="workbench-${scene}.webp"]`)).toHaveAttribute(
				'loading',
				'lazy'
			);
		}
		for (const frame of await page.locator('.lp-shot__frame').all()) {
			const before = await frame.boundingBox();
			await frame.scrollIntoViewIfNeeded();
			await expect(frame).toHaveAttribute('data-video-ready', '');
			const detailPoster = frame.locator('img[src*="workbench-"]');
			if (await detailPoster.count()) {
				const candidateWidth = width === 390 ? 400 : 640;
				await expect
					.poll(() => detailPoster.evaluate((image: HTMLImageElement) => image.currentSrc))
					.toMatch(
						new RegExp(`workbench-(player|song|performers|harper)-${candidateWidth}\\.webp$`)
					);
			}
			const video = frame.locator('video');
			if (await video.getAttribute('data-mobile-src')) {
				await expect(video).toHaveAttribute(
					'src',
					width === 390 ? /\/workbench-mobile\.webm$/ : /\/workbench\.webm$/
				);
			}
			const dimensions = await video.evaluate((element: HTMLVideoElement) => ({
				actual: [element.videoWidth, element.videoHeight],
				declared: [element.width, element.height]
			}));
			expect(dimensions.actual[0] / dimensions.actual[1]).toBeCloseTo(
				dimensions.declared[0] / dimensions.declared[1],
				5
			);
			const after = await frame.boundingBox();
			expect(after!.width).toBeCloseTo(before!.width, 1);
			expect(after!.height).toBeCloseTo(before!.height, 1);
		}
	});
}

test('demo subtitles follow spoken beats inside the video header at 390px', async ({ page }) => {
	test.setTimeout(60_000);
	await page.setViewportSize({ width: 390, height: 1000 });
	await page.goto('/');
	await page.evaluate(() => document.fonts.ready);
	for (const [selector, cues, headerCenter, rate] of [
		['.lp-hero video', heroCaptions, 28 / 1280, heroPlaybackRate],
		['.lp-player video', playerCaptions, 22 / 688, 1]
	] as const) {
		const video = page.locator(selector);
		const frame = video.locator('xpath=ancestor::*[contains(@class, "lp-shot__frame")]');
		await frame.scrollIntoViewIfNeeded();
		await expect(frame).toHaveAttribute('data-video-ready', '');
		expect(await video.evaluate((element: HTMLVideoElement) => element.playbackRate)).toBe(rate);
		await video.evaluate((element: HTMLVideoElement) => element.pause());
		const before = await frame.boundingBox();
		const caption = frame.locator('.demo-captions__current');
		await expect(frame.locator('.demo-captions__measure')).toHaveCount(0);
		// Watch a real cue boundary too: frame scheduling must continue after play.
		await video.evaluate(async (element: HTMLVideoElement, time) => {
			element.currentTime = time;
			await element.play();
		}, cues[0].start + 0.1);
		await expect(caption).toHaveText(cues[1].text);
		await video.evaluate((element: HTMLVideoElement) => element.pause());
		// Backwards seek to the opening also exercises the viewport/loop reset.
		for (const cue of [...cues, cues[0]]) {
			await video.evaluate((element: HTMLVideoElement, time) => {
				element.currentTime = time;
			}, cue.start + 0.1);
			await expect(caption).toHaveText(cue.text);
			await expect(caption).toBeVisible();
			// Measure the same rendered state in one browser call. The native cue
			// and visibility assertions above still wait for the real media events.
			const geometry = await frame.evaluate((element) => {
				const caption = element.querySelector('.demo-captions__current');
				const video = element.querySelector('video');
				if (!caption || !video) throw new Error('Missing caption or demonstration video');
				const box = (node: Element) => {
					const { x, y, width, height } = node.getBoundingClientRect();
					return { x, y, width, height };
				};
				const style = getComputedStyle(caption);
				return {
					frame: box(element),
					text: box(caption),
					footage: box(video),
					maxHeight:
						2 * parseFloat(style.lineHeight) +
						parseFloat(style.paddingTop) +
						parseFloat(style.paddingBottom)
				};
			});
			expect(geometry.frame).toEqual(before);
			const { text, footage, maxHeight } = geometry;
			expect(text.y).toBeGreaterThanOrEqual(footage.y);
			expect(text.y + text.height / 2).toBeCloseTo(
				footage.y + Math.max(footage.width * headerCenter, text.height / 2),
				0
			);
			expect(text.height).toBeLessThanOrEqual(maxHeight + 1);
			expect(text.x + text.width / 2).toBeCloseTo(footage.x + footage.width / 2, 0);
			expect(before!.height - footage.height).toBeLessThan(3);
			expect(text.x).toBeGreaterThanOrEqual(before!.x);
			expect(text.x + text.width).toBeLessThanOrEqual(before!.x + before!.width);
		}
	}
});

test('player demonstrations keep their screenshots for reduced motion', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/');
	for (const caption of await page.locator('.demo-captions').all()) {
		await expect(caption).toBeHidden();
	}
	for (const scene of ['player', 'song']) {
		const video = page.locator(`video[src$="workbench-${scene}.webm"]`);
		const frame = video.locator('..');
		await frame.scrollIntoViewIfNeeded();
		const still = frame.locator('img');
		await expect(still).toBeVisible();
		await expect(still).toHaveCSS('opacity', '1');
		await expect
			.poll(() => still.evaluate((image: HTMLImageElement) => image.naturalWidth))
			.toBeGreaterThan(0);
		await expect(video).toHaveAttribute('preload', 'none');
		await expect(video).not.toHaveAttribute('poster');
		await expect(frame).not.toHaveAttribute('data-video-ready');
		expect(await video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(true);
	}
});

test('the unified guide has one entrance and exposes check metadata and language semantics', async ({
	page
}) => {
	await page.goto('/guidelines/');
	await expect(page).toHaveTitle('Transcription guide · LyricLint');
	await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
		'href',
		'https://lyriclint.com/guidelines/'
	);
	await expectSocialPreview(page);
	await expect
		.poll(() => page.locator('script[type="application/ld+json"]').textContent())
		.toContain('"@type":"CollectionPage"');
	await expect(page.getByRole('navigation', { name: 'Site' }).getByRole('link')).toHaveText([
		'Docs',
		'Guide',
		'Check lyrics'
	]);
	await expect(page.getByRole('heading', { name: 'Browse by topic', exact: true })).toHaveCount(1);
	await expect(
		page.getByRole('region', { name: 'Common questions', exact: true }).getByRole('link')
	).toHaveText([
		'How do I label song sections?',
		'How do I credit different singers?',
		'What if I cannot hear a word?',
		'How do I write ad-libs?'
	]);
	await expect(page.locator('a[href^="/rules/"]')).toHaveCount(0);
	await expect(page.locator('.reference-filters')).toBeHidden();

	await page.goto('/guidelines/checks/spelling-arabic-common/');
	// The page is named for what the rule catches rather than for the one
	// misspelling its reviewed example happens to carry, and the index row that
	// opens it says the same words. The message is still on the page, under the
	// example that produces it.
	await expect(page).toHaveTitle('A non-standard Arabic spelling · LyricLint');
	await expect(page.locator('main h1')).toHaveText('A non-standard Arabic spelling');
	// Scoped to the element rather than by text: the same words are in the
	// paragraph and in the `<strong>` inside it, so a bare `getByText` resolves
	// two nodes and fails strict mode.
	await expect(page.locator('p.site-aside strong')).toContainText(
		'The standard Arabic spelling of “لاكن”'
	);
	await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
		'href',
		'https://lyriclint.com/guidelines/checks/spelling-arabic-common/'
	);
	await expect
		.poll(() => page.locator('script[type="application/ld+json"]').textContent())
		.toContain('"@type":"TechArticle"');
	await expect(page.locator('pre[lang="ar"][dir="rtl"]')).toHaveCount(2);

	// A rule page names the convention behind it in the guidance catalog, and
	// the press lands the topic page on the entry itself, the reverse of the
	// entry's own "Checked by" ids, derived from the same mapping.
	await page.goto('/guidelines/checks/numbers-spell-out/');
	await page
		.locator('main.site-split__page')
		.getByRole('link', { name: 'Spell numbers out' })
		.click();
	await expect(page).toHaveURL(/\/guidelines\/numbers\/#spelled-out$/u);
	await expect(page.locator('#spelled-out')).toHaveText('Spell numbers out');
});

test('legacy rule URLs redirect into the guide without losing search or fragments', async ({
	page
}) => {
	await page.goto('/rules/?q=two%20singers#old-position');
	await expect(page).toHaveURL(/\/guidelines\/\?q=two(?:%20|\+)singers#old-position$/u);
	await expect(page.getByRole('searchbox', { name: 'What are you working on?' })).toHaveValue(
		'two singers'
	);
	await page.goto('/rules/#section');
	await expect(page).toHaveURL(/\/guidelines\/#section$/u);
	await expect(page.locator('#section')).toBeAttached();
	await expect(
		page
			.getByRole('navigation', { name: 'Browse reference topics' })
			.getByRole('link', { name: /^Section headers and performers/u })
	).toBeInViewport();
	for (const width of [1280, 390]) {
		await page.setViewportSize({ width, height: 720 });
		await page.goto('/rules/#harper');
		await expect(page).toHaveURL(/\/guidelines\/#harper$/u);
		await expect(page.locator('#harper summary')).toBeInViewport();
		await page.locator('#harper summary').click();
		await expect(page.locator('#harper')).toHaveAttribute('open');
	}
});

test('shared reference search finds warning text and preserves URL state', async ({ page }) => {
	await page.goto('/guidelines/');
	const search = page.getByRole('searchbox', { name: 'What are you working on?' });
	const rows = page.locator('.reference-result');
	await expect(page.getByRole('navigation', { name: 'Browse reference topics' })).toBeVisible();
	await expect(rows).toHaveCount(0);
	await search.fill('definately');
	await page.getByRole('button', { name: /^Filters/ }).click();
	await page.getByRole('combobox', { name: 'Show', exact: true }).click();
	await page.getByRole('option', { name: 'LyricLint checks', exact: true }).click();
	await expect(rows).toHaveCount(1);
	await expect(rows.first()).toContainText('A common English misspelling');
	await expect(rows.first().locator('.reference-description')).toBeVisible();
	// The unfiltered list can also open on one matching row, whose link lacks the scope.
	await rows.first().locator(':scope > a[href*="scope=rules"]').click();
	await expect(page).toHaveURL(
		/\/guidelines\/checks\/spelling-english-common\/\?q=definately&scope=rules$/u
	);
	await expect(page.locator('main mark.site-hit').first()).toHaveText('definately');
	await expect(page.locator('.site-sample--invalid pre')).toHaveText(
		'[Verse]\nI will definately stay'
	);
	await page.reload();
	await expect(search).toHaveValue('definately');
	await expect(page.locator('#reference-content')).toHaveText('LyricLint checks');
	await page.goBack();
	await expect(search).toHaveValue('definately');
	await expect(page).toHaveURL(/\/guidelines\/\?q=definately&scope=rules$/u);
	await expect(page.locator('#reference-content')).toHaveText('LyricLint checks');

	await search.fill('languages');
	await rows
		.filter({ hasText: 'A header outside Norwegian conventions' })
		.locator(':scope > a')
		.click();
	const cited = page.locator('.source-reference a mark.site-hit');
	await expect(cited.first()).toHaveText('Languages');
	const [marked, prose] = await Promise.all([
		cited.first().evaluate((node) => getComputedStyle(node).color),
		page
			.locator('main p')
			.first()
			.evaluate((node) => getComputedStyle(node).color)
	]);
	expect(marked).toBe(prose);
	await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
	await expect(page.locator('main mark.site-hit')).toHaveCount(0);
});

test('natural questions and typos find conventions with their checks', async ({ page }) => {
	await page.goto('/guidelines/?q=two%20singers');
	const search = page.getByRole('searchbox', { name: 'What are you working on?' });
	await expect(search).toHaveValue('two singers');
	const answer = page.locator('.reference-results > li').filter({
		has: page.locator('.reference-result-title', {
			hasText: 'Name artists in headers when voices differ'
		})
	});
	await expect(answer).toBeVisible();
	await answer.locator('.reference-related summary').click();
	await expect(answer.locator('.reference-related')).toHaveAttribute('open');
	await answer.locator('.reference-related a').first().click();
	await expect(page).toHaveURL(/\/guidelines\/checks\/[^/]+\/\?q=two\+singers$/u);
	await expect(search).toHaveValue('two singers');
	await page.locator('main a[href*="/guidelines/"]').first().click();
	await expect(page).toHaveURL(/\/guidelines\/.*\?q=two\+singers#/u);
	await expect(search).toHaveValue('two singers');
	await search.fill('perfomer');
	await expect(page.locator('.reference-result').first()).toBeVisible();
	await expect(
		page.locator('.reference-result', { hasText: 'Similar spelling' }).first()
	).toBeVisible();
});

test('the spelling topic lists the standardized spellings, and the finder searches them', async ({
	page
}) => {
	// The table is drawn from the same `ruleLookupTable` the rule page loads
	// (one data source, two surfaces), so the row count is the reviewed table's
	// own, not a hand-written excerpt that would go stale beside it.
	await page.goto('/guidelines/spelling/');
	const rows = page.locator('.rules__lookup-row');
	await expect(rows.first()).toBeAttached();
	expect(await rows.count()).toBeGreaterThan(20);

	// Lookup terms find the sourced spelling table without replacing the article.
	const search = page.getByRole('searchbox', { name: 'What are you working on?' });
	await search.fill('whoa');
	await expect(
		page.locator('.reference-result > a[href$="#standardized-spellings"]')
	).toBeVisible();
	await expect(page.locator('main mark.site-hit').first()).toBeAttached();

	// The landmark states its standing beside the entries', which it did not
	// for a while: the table led the catalog's first topic under a lede
	// promising every convention names its tier and its source, and was the one
	// section naming neither. The tier and the citation come off the landmark's
	// own record, so what is checked here is that the section draws them.
	const landmark = page.locator('.guidelines__landmark .guidelines__entry-heading');
	await expect(landmark.locator('.site-meta')).toContainText('Genius staff guidance');
	await expect(landmark.locator('.site-meta a[href="https://genius.com/9298624"]')).toHaveCount(1);

	// Check titles remain compact; occurrence-specific explanations open with their input.
	await search.fill('');
	const orthography = page.locator('.guidelines__entry:has(#standard-orthography)');
	await expect(orthography.getByRole('heading', { name: 'What LyricLint checks' })).toBeAttached();
	const disclosures = orthography.locator('.guidelines__checks details');
	await expect(disclosures).toHaveCount(9);
	const english = disclosures.filter({
		has: page.locator('summary', { hasText: 'A common English misspelling' })
	});
	await expect(english).not.toHaveAttribute('open');
	await expect(english.locator('.site-sample').first()).toBeHidden();
	await english.locator('summary').click();
	await expect(english.locator('.site-sample--invalid pre')).toHaveText(
		'[Verse]\nI will definately stay'
	);
	await expect(english.locator('.site-sample--valid pre')).toHaveText(
		'[Verse]\nI will definitely stay'
	);
	const check = english.getByRole('link', {
		name: 'See trigger and fix: A common English misspelling',
		exact: true
	});
	await expect(check).not.toHaveAttribute('target');
	await expect(check).toHaveAttribute('href', /\/guidelines\/checks\/spelling-english-common\/$/u);
	await expect(english.locator('p').first()).toContainText('definitely');
});

test('the assistant release manifest identifies the built website and citation corpus', async ({
	request
}) => {
	const response = await request.get('/assistant-release.json');
	expect(response.ok()).toBe(true);
	expect(response.headers()['content-type']).toContain('application/json');
	expect(await response.json()).toEqual({
		revision:
			process.env.RELEASE_REVISION ??
			execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
		...corpusMetadata,
		clientCorpusHash: true,
		answersUrl: expect.any(String),
		profileCorpora: [
			{ profile: 'genius', ...corpusMetadata },
			{ profile: 'musixmatch', ...musixmatchCorpusMetadata }
		]
	});
});

test('sitemap lists every public page including the workbench', async ({ request }) => {
	const sitemapResponse = await request.get('/sitemap.xml');
	expect(sitemapResponse.ok()).toBe(true);
	expect(sitemapResponse.headers()['content-type']).toMatch(/(?:application|text)\/xml/u);

	const sitemap = await sitemapResponse.text();
	// The home page, the rule index, and one page per rule, so this number moves
	// by one every time a rule ships. It read 52 against 55 rules for three
	// releases, which is what a bare figure with nothing saying what it counts
	// costs; the arithmetic is written out so the next mismatch is legible.
	const rulePages =
		sitemap.match(/<loc>https:\/\/lyriclint\.com\/guidelines\/checks\/[^/]+\/<\/loc>/gu) ?? [];
	expect(rulePages).toHaveLength(86);
	// One page per guidance topic, this number moves when `guidanceTopicTitles`
	// gains a topic with entries, which docs/guidelines.md tells the contributor.
	// Then the complete guide, the optional essentials and the Musixmatch guide.
	const guidelinePages =
		sitemap.match(/<loc>https:\/\/lyriclint\.com\/guidelines\/[^/]+\/<\/loc>/gu) ?? [];
	expect(guidelinePages).toHaveLength(13);
	for (const route of ['all', 'essentials', 'musixmatch']) {
		expect(sitemap).toContain(`<loc>https://lyriclint.com/guidelines/${route}/</loc>`);
	}
	const musixmatchTopics =
		sitemap.match(/<loc>https:\/\/lyriclint\.com\/guidelines\/musixmatch\/[^/]+\/<\/loc>/gu) ?? [];
	expect(musixmatchTopics).toHaveLength(10);
	// One page per docs catalog entry, plus the docs index.
	const docsPages = sitemap.match(/<loc>https:\/\/lyriclint\.com\/docs\/[^/]+\/<\/loc>/gu) ?? [];
	expect(docsPages).toHaveLength(docsCatalog.length);
	expect(sitemap).toContain('<loc>https://lyriclint.com/docs/</loc>');
	// Plus home, about, workbench, unified guide, privacy and docs index.
	expect(sitemap.match(/<url>/gu)).toHaveLength(
		rulePages.length + guidelinePages.length + musixmatchTopics.length + docsPages.length + 6
	);
	expect(sitemap).toContain('<loc>https://lyriclint.com/</loc>');
	expect(sitemap).toContain('<loc>https://lyriclint.com/about/</loc>');
	expect(sitemap).not.toContain('/rules/');
	expect(sitemap).toContain('<loc>https://lyriclint.com/guidelines/</loc>');
	expect(sitemap).toContain('<loc>https://lyriclint.com/guidelines/punctuation/</loc>');
	expect(sitemap).toContain('<loc>https://lyriclint.com/privacy/</loc>');
	expect(sitemap).toContain(
		'<loc>https://lyriclint.com/guidelines/checks/spelling-arabic-common/</loc>'
	);
	expect(sitemap).toContain('<loc>https://lyriclint.com/workbench/</loc>');
	expect(sitemap).not.toContain('/lint/');

	const robots = await (await request.get('/robots.txt')).text();
	expect(robots).toContain('Sitemap: https://lyriclint.com/sitemap.xml');
});

/**
 * The Content-Security-Policy, pinned where it can actually fail.
 *
 * Every page is prerendered, so the policy rides in a `<meta http-equiv>` that
 * SvelteKit writes from `csp` in `vite.config.ts`, and the three grants below
 * are the ones whose loss looks exactly like working code. A missing
 * `wasm-unsafe-eval` or `worker-src blob:` takes Harper out silently, leaving a
 * workbench that lints natively and simply never proofreads; and a `style-src`
 * that grows a hash makes the browser ignore the `unsafe-inline` beside it,
 * which unstyles CodeMirror, every Svelte transition and the boot screen at
 * once. None of that is a build error.
 *
 * The negative half matters as much: an assertion that the app draws is not
 * evidence that the policy is enforced rather than absent, so this also refuses
 * a foreign script, image, frame and object and checks the browser said so.
 */
test('the prerendered policy admits the workbench and refuses everything else', async ({
	page
}) => {
	const violations: string[] = [];
	await page.addInitScript(() => {
		(window as ProbeWindow).__csp = [];
		document.addEventListener('securitypolicyviolation', (event) => {
			(window as ProbeWindow).__csp?.push(`${event.effectiveDirective} <- ${event.blockedURI}`);
		});
	});
	page.on('pageerror', (error) => violations.push(`pageerror: ${error.message}`));

	await openWorkspace(page);

	const policy = await page
		.locator('meta[http-equiv="content-security-policy"]')
		.getAttribute('content');
	expect(policy).toBeTruthy();
	const csp = policy ?? '';

	// Harper: a same-origin wasm compiled inside a worker built from a blob.
	expect(csp).toContain("'wasm-unsafe-eval'");
	expect(csp).toMatch(/worker-src[^;]*blob:/u);
	// Nothing here evals JavaScript, and `wasm-unsafe-eval` is deliberately the
	// narrower grant rather than a step towards the wider one.
	expect(csp).not.toContain("'unsafe-eval'");

	// CodeMirror's StyleModule, Svelte's transitions and the boot screen's style
	// attribute are all inline and none can be hashed under a meta policy, and a
	// hash in this directive is what would switch `unsafe-inline` off.
	const styleSrc = /style-src ([^;]*)/u.exec(csp)?.[1] ?? '';
	expect(styleSrc).toContain("'unsafe-inline'");
	expect(styleSrc).not.toMatch(/sha(?:256|384|512)-/u);

	// The hydration script is admitted by hash, never by loosening the directive.
	const scriptSrc = /script-src ([^;]*)/u.exec(csp)?.[1] ?? '';
	expect(scriptSrc).toMatch(/sha256-/u);
	expect(scriptSrc).not.toContain("'unsafe-inline'");

	// `frame-ancestors` is one of three directives a meta policy ignores, so it
	// belongs in `static/_headers` and must not be written here as a no-op.
	expect(csp).not.toContain('frame-ancestors');

	// The workbench came up and nothing was refused bringing it up.
	await expect(page.getByRole('textbox', { name: 'Lyrics editor' })).toBeVisible();
	expect(await page.evaluate(() => (window as ProbeWindow).__csp)).toEqual([]);

	// Preview has no Cloudflare edge injection. Exercise both analytics grants
	// with local responses so this checks CSP without sending real telemetry.
	await page.route('https://static.cloudflareinsights.com/beacon.min.js', (route) =>
		route.fulfill({ contentType: 'application/javascript', body: '/* analytics probe */' })
	);
	await page.route('https://cloudflareinsights.com/cdn-cgi/rum', (route) =>
		route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } })
	);
	await page.evaluate(async () => {
		await new Promise<void>((resolve, reject) => {
			const script = document.createElement('script');
			script.src = 'https://static.cloudflareinsights.com/beacon.min.js';
			script.onload = () => resolve();
			script.onerror = () => reject(new Error('Analytics script blocked'));
			document.head.append(script);
		});
		const response = await fetch('https://cloudflareinsights.com/cdn-cgi/rum', {
			method: 'POST',
			body: '{}'
		});
		if (!response.ok) throw new Error('Analytics report failed');
	});
	expect(await page.evaluate(() => (window as ProbeWindow).__csp)).toEqual([]);

	// And the policy is enforced rather than merely present.
	await page.evaluate(() => {
		const img = document.createElement('img');
		img.src = 'https://example.com/blocked.png';
		document.body.append(img);
		const script = document.createElement('script');
		script.src = 'https://example.com/blocked.js';
		document.head.append(script);
		const frame = document.createElement('iframe');
		frame.src = 'https://example.com/';
		document.body.append(frame);
		const object = document.createElement('object');
		object.data = 'https://example.com/blocked.swf';
		document.body.append(object);
	});
	await expect
		.poll(() => page.evaluate(() => (window as ProbeWindow).__csp))
		.toEqual(
			expect.arrayContaining([
				expect.stringContaining('script-src'),
				expect.stringContaining('img-src'),
				expect.stringContaining('frame-src'),
				expect.stringContaining('object-src')
			])
		);
	expect(violations).toEqual([]);
});

test.describe('document editing', () => {
	// Startup animation, CSP, and offline behavior retain ordinary preferences in
	// their integration cases. These assertions cover the ready document's actions.
	test.use({ reducedMotion: 'reduce' });

	test('paste → lint → safe fix updates the canonical editor text', async ({ page }) => {
		await openWorkspace(page);
		await replaceDocument(page, '[Chorus: Blair]\nImma stay');

		const diagnostic = page.getByRole('button', {
			name: /^Go to Use “I'ma” instead of “Imma”/u
		});
		await expect(diagnostic).toBeVisible();
		await page.getByRole('button', { name: "Replace with I'ma" }).click();

		await expectDocText(page, "[Chorus: Blair]\nI'ma stay");
		await expect(diagnostic).toHaveCount(0);
	});

	test('performer assignment is applied and undone as one atomic edit', async ({ page }) => {
		await openWorkspace(page);
		await replaceDocument(page, '[Verse]\nHello world');

		await page.getByRole('tab', { name: 'Performers' }).click();
		await page.getByRole('textbox', { name: 'Add performer' }).fill('Blair');
		await page.getByRole('button', { name: 'Add', exact: true }).click();

		const textbox = editor(page);
		await textbox.click();
		await textbox.press('End');
		await textbox.press('Home');
		await textbox.press('Shift+End');
		await textbox.press('Alt+p');

		// A dialog, not a toolbar: the surface contains Tab (dialog-conventional),
		// where a toolbar promises that Tab exits.
		const picker = page.getByRole('dialog', { name: 'Assign performers' });
		await expect(picker).toBeVisible();
		await picker.getByRole('button', { name: 'Blair' }).click();
		await picker.getByRole('button', { name: 'Apply' }).click();
		await expectDocText(page, '[Verse: Blair]\nHello world');

		await textbox.press(`${mod}+z`);
		await expectDocText(page, '[Verse]\nHello world');
	});

	test('Copy lyrics writes byte-exact canonical text', async ({ page }) => {
		await openWorkspace(page);
		const canonical = '[Chorus: Blair & <i>Avery</i>]\nLead\n<i>Harmony</i>';
		await replaceDocument(page, canonical);

		await page.getByRole('button', { name: 'Copy lyrics' }).click();
		const clipboard = await page.evaluate(() => navigator.clipboard.readText());
		expect(clipboard).toBe(canonical);
	});

	test('reload recovers exact text and the caret, including the visibility flush path', async ({
		page
	}) => {
		await openWorkspace(page);
		const text = '[Verse]\nSilver moonlight';
		await replaceDocument(page, text);

		const textbox = editor(page);
		await textbox.press('End');
		for (let index = 0; index < 'moonlight'.length; index += 1) {
			await textbox.press('Shift+ArrowLeft');
		}
		await waitForSaved(page);
		await page.reload();
		await expectDocText(page, text);
		// The lyrics take the keyboard after a load, so the selection comes back
		// as its caret: a range there would put the first keystroke over a word.
		await expect(editor(page)).toBeFocused();
		await page.keyboard.type('pale ');
		await expectDocText(page, '[Verse]\nSilver pale moonlight');

		const flushText = '[Verse]\nSaved by visibility flush';
		await replaceDocument(page, flushText);
		await page.evaluate(() => {
			Object.defineProperty(document, 'visibilityState', {
				configurable: true,
				get: () => 'hidden'
			});
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await page.reload();
		await expectDocText(page, flushText);
	});

	test('ignored diagnostics survive a reload and can be restored', async ({ page }) => {
		await openWorkspace(page);
		await replaceDocument(page, '[Verse]\nImma go');
		const diagnostic = page.getByRole('button', {
			name: /^Go to Use “I'ma” instead of “Imma”/u
		});
		await expect(diagnostic).toBeVisible();

		// The expanded card's ignore control is labelled just “Ignore”; `exact`
		// keeps it apart from the “… ignored / Restore” toggle below the list.
		await page.getByRole('button', { name: 'Ignore', exact: true }).click();
		await expect(diagnostic).toHaveCount(0);
		// Persist the draft before reloading: this spec verifies the durable
		// ignores, not the unload flush path, so the document must survive.
		await waitForSaved(page);
		await page.reload();
		await expectDocText(page, '[Verse]\nImma go');
		await expect(diagnostic).toHaveCount(0);

		await page.getByRole('button', { name: /ignored/u }).click();
		await page.getByRole('button', { name: 'Restore', exact: true }).click();
		await expect(diagnostic).toBeVisible();
	});

	test('an edit after switching between two drafts remains revision-scoped and durable', async ({
		page
	}) => {
		await openWorkspace(page);
		await replaceDocument(page, '[Verse]\nFirst draft');
		await page.getByRole('textbox', { name: "'Scribe title" }).fill('First');
		await page.getByRole('textbox', { name: "'Scribe title" }).press('Enter');
		await editor(page).click();
		await waitForSaved(page);

		await page.getByRole('button', { name: "Open saved 'scribes", exact: true }).click();
		await page.getByRole('button', { name: "New 'scribe" }).click();
		await replaceDocument(page, '[Verse]\nSecond draft');
		await page.getByRole('textbox', { name: "'Scribe title" }).fill('Second');
		await page.getByRole('textbox', { name: "'Scribe title" }).press('Enter');
		await editor(page).click();
		await waitForSaved(page);

		// The row's own control leads with the draft's name; the commands beside it
		// carry that name too ("Rename First"), so anchor on the start of the label.
		await page.getByRole('button', { name: "Open saved 'scribes", exact: true }).click();
		await page.getByRole('button', { name: /^First/u }).click();
		await expectDocText(page, '[Verse]\nFirst draft');
		await page.getByRole('button', { name: "Open saved 'scribes", exact: true }).click();
		await page.getByRole('button', { name: /^Second/u }).click();
		await expectDocText(page, '[Verse]\nSecond draft');

		const durableEdit = '[Verse]\nEdited after switching twice';
		await replaceDocument(page, durableEdit);
		await waitForSaved(page);
		await page.reload();
		await expectDocText(page, durableEdit);
	});

	/**
	 * A `.sr-only` live region inside an expanded diagnostic card once scrolled the
	 * whole app shell away, toolbar and status bar off screen, with no scrollbar
	 * and no wheel gesture to bring them back. Two independent causes, both pinned
	 * here against a probe shaped like that live region rather than against whichever
	 * component currently ships one: an absolutely positioned box escaped the panel's
	 * scroll clipping and reported its offset down the list as shell-level scrollable
	 * overflow, and the shell hid that overflow instead of clipping it, so a stray
	 * `scrollIntoView` or focus call could move it.
	 */
	test('nothing in the panel can scroll the app shell', async ({ page }) => {
		await openWorkspace(page);
		await replaceDocument(page, '[Verse]\nImma stay');
		const toolbar = page.getByRole('button', { name: 'Copy lyrics' });
		await expect(toolbar).toBeInViewport();

		const metrics = await page.locator('.right-panel__body').evaluate((panel) => {
			const shellElement = document.querySelector('main.workspace') as HTMLElement;
			const probe = document.createElement('p');
			probe.className = 'sr-only';
			probe.textContent = 'probe';
			const spacer = document.createElement('div');
			spacer.style.height = '3000px';
			panel.append(spacer, probe);
			shellElement.scrollTop = 500;
			return {
				probeTop: probe.getBoundingClientRect().top,
				shellBottom: shellElement.getBoundingClientRect().bottom,
				scrollHeight: shellElement.scrollHeight,
				clientHeight: shellElement.clientHeight,
				scrollTop: shellElement.scrollTop
			};
		});

		// The probe resolves against the panel it lives in, so it stays inside the shell.
		expect(metrics.probeTop).toBeLessThanOrEqual(metrics.shellBottom);
		expect(metrics.scrollHeight).toBe(metrics.clientHeight);
		// And the shell has no scroll port at all, so even a direct write is refused.
		expect(metrics.scrollTop).toBe(0);
		await expect(toolbar).toBeInViewport();
	});
});

test.describe('phone', () => {
	// A phone is a coarse pointer *and* a small viewport, so the emulation has to
	// set both: `hasTouch` is what makes `(pointer: coarse)` match. Upright, the
	// workbench is served like anywhere else, stacked by the 68rem breakpoint,
	// not gated away.
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('supports both orientations without a desktop recommendation', async ({ page }) => {
		await page.goto('/workbench/');
		await expect(page.locator('main.workspace')).toBeVisible();
		await expect(page.getByRole('navigation', { name: 'Workbench views' })).toBeVisible();
		await page.setViewportSize({ width: 844, height: 390 });
		await expect(page.locator('main.workspace')).toBeVisible();
		await expect(editor(page)).toBeVisible();
		await expect(page.getByRole('heading', { name: 'LyricLint needs the tall side' })).toHaveCount(
			0
		);
		await expect(page.locator('.toast-region')).not.toContainText('quicker on a laptop');
	});
});

test('offline reopen from cache via the service worker', async ({ page, context }) => {
	await openWorkspace(page);
	const text = '[Verse]\nOffline again';
	await replaceDocument(page, text);
	await waitForSaved(page);

	// Wait until the service worker is active and controlling the page (it
	// calls clients.claim on activate) so the offline reload can be served
	// from the precache.
	await page.evaluate(() => navigator.serviceWorker.ready);
	await expect
		.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
		.toBe(true);

	await context.setOffline(true);
	await page.reload();
	await expect(editor(page)).toBeVisible();
	await expectDocText(page, text);
	await context.setOffline(false);
});

/**
 * A link that accepts the request and never answers does not error, so only the
 * worker's own limit gets the reader to the copy they already have. Playwright
 * cannot hold a navigation preload, so the silence comes from a real server.
 */
test('a silent link opens the cached page, and its late answer refreshes the copy', async ({
	page,
	context,
	baseURL
}) => {
	let silent = false;
	const held = new Map<string, ServerResponse>();
	const server = createServer(async (request, response) => {
		const url = request.url ?? '/';
		if (silent) {
			held.set(url, response);
			return;
		}
		const answer = await fetch(new URL(url, baseURL));
		response.writeHead(answer.status, {
			'content-type': answer.headers.get('content-type') ?? 'application/octet-stream'
		});
		response.end(Buffer.from(await answer.arrayBuffer()));
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	const cachedMarkup = (path: string) =>
		page.evaluate(async (key) => (await caches.match(key))?.text() ?? '', path);

	try {
		await page.goto(`${origin}/workbench/`);
		await page.evaluate(() => navigator.serviceWorker.ready);
		await expect
			.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
			.toBe(true);
		silent = true;

		// A page nobody has read has no copy, and silence is not a failure, so its
		// navigation goes on waiting instead of showing the front page. The two
		// waits overlap to keep the test short.
		const unread = await context.newPage();
		await Promise.all([
			page.goto(`${origin}/workbench/`, { waitUntil: 'commit' }),
			expect(
				unread.goto(`${origin}/guidelines/`, { waitUntil: 'commit', timeout: 4_500 })
			).rejects.toThrow(/Timeout/u)
		]);
		await unread.close();
		await expect(editor(page)).toBeVisible();

		// The late answer names a chunk the snapshot lacks, as after a deploy. It
		// must not replace a copy that works offline until that chunk is held.
		const chunk = '/_app/immutable/chunks/late-deploy.js';
		const fresh = (await cachedMarkup('/workbench/')).replace(
			'</head>',
			`<link rel="modulepreload" href="${chunk}"></head>`
		);
		held.get('/workbench/')?.writeHead(200, { 'content-type': 'text/html' }).end(fresh);
		await expect.poll(() => held.has(chunk)).toBe(true);
		expect(await cachedMarkup('/workbench/')).not.toContain(chunk);
		held.get(chunk)?.writeHead(200, { 'content-type': 'text/javascript' }).end('export {};');
		await expect.poll(() => cachedMarkup('/workbench/')).toContain(chunk);
	} finally {
		server.closeAllConnections();
		server.close();
	}
});

/**
 * The offline snapshot is the app, not the site: `/` and `/workbench/` are precached
 * and the 60 rule reference pages (most of the deploy by bytes, re-fetched
 * per visitor per deploy when they were precached) are not. A rules page joins
 * the snapshot by being read, which is the navigation strategy writing what it
 * serves. Both halves are pinned: re-adding the reference to the precache is
 * the specific cost regression, and losing the runtime write would quietly
 * shrink the offline promise to the two precached pages.
 */
test('the offline snapshot precaches the app and admits the guide when read', async ({
	page,
	context
}) => {
	await openWorkspace(page);
	await page.evaluate(() => navigator.serviceWorker.ready);
	await expect
		.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
		.toBe(true);

	const cachedPages = () =>
		page.evaluate(async () => {
			const paths: string[] = [];
			for (const name of await caches.keys()) {
				const cache = await caches.open(name);
				paths.push(...(await cache.keys()).map((request) => new URL(request.url).pathname));
			}
			return paths.filter((path) => !path.startsWith('/_app/'));
		});

	await expect.poll(cachedPages).toContain('/workbench/');
	expect(await cachedPages()).not.toContain('/workbench.png');
	expect(await cachedPages()).not.toContainEqual(expect.stringMatching(/\.webm$/u));
	expect(await cachedPages()).toContain('/workbench-640.webp');
	expect(await cachedPages()).not.toContainEqual(expect.stringMatching(/^\/guidelines\//u));
	expect(await cachedPages()).not.toContain('/assistant-release.json');

	// Even navigating to the release manifest must leave it out of the snapshot:
	// CI and future release checks need the origin's current identity.
	await page.goto('/assistant-release.json');
	expect(await cachedPages()).not.toContain('/assistant-release.json');

	// Opened with a search, and still one copy of the page, keyed by its path.
	await page.goto('/guidelines/?q=hook');
	await expect.poll(cachedPages).toContain('/guidelines/');
	expect(
		await page.evaluate(async () => {
			const searches: string[] = [];
			for (const name of await caches.keys()) {
				const cache = await caches.open(name);
				searches.push(...(await cache.keys()).map((request) => new URL(request.url).search));
			}
			return searches.filter(Boolean);
		})
	).toEqual([]);

	await context.setOffline(true);
	expect(
		await page.evaluate(async () => {
			try {
				await fetch('/assistant-release.json', { cache: 'no-store' });
				return true;
			} catch {
				return false;
			}
		})
	).toBe(false);
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Transcription guide' })).toBeVisible();
	await page.goto('/');
	for (const poster of await page.locator('.lp-shot__poster').all()) {
		await poster.scrollIntoViewIfNeeded();
		await expect
			.poll(() =>
				poster.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)
			)
			.toBe(true);
		await expect(poster).toHaveCSS('opacity', '1');
	}
	await context.setOffline(false);
});

/**
 * The wasm is most of the build, so install never fetches it. A deploy that leaves
 * it unchanged must not drop the copy a user already holds: it would be downloaded
 * again, and an offline session would have no grammar check until then.
 */
test('an update keeps a held Harper wasm, and never fetches one', async ({ context, baseURL }) => {
	// Two updates and one full engine load.
	test.slow();
	const wasm: string[] = [];
	let deploy = 0;
	const server = createServer(async (request, response) => {
		const url = request.url ?? '/';
		if (url.endsWith('.wasm')) wasm.push(url);
		const answer = await fetch(new URL(url, baseURL));
		let body = Buffer.from(await answer.arrayBuffer());
		// The same build under another version is a deploy with every hash unchanged.
		if (url === '/service-worker.js') {
			const { version } = await (await fetch(new URL('/_app/version.json', baseURL))).json();
			body = Buffer.from(body.toString().replaceAll(version, `${version}-${deploy}`));
		}
		response.setHeader(
			'content-type',
			answer.headers.get('content-type') ?? 'application/octet-stream'
		);
		// Kept out of the HTTP cache, which would hide a second download.
		if (url.endsWith('.wasm')) response.setHeader('cache-control', 'no-store');
		response.writeHead(answer.status);
		response.end(body);
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

	/** Install the next deploy, close every page, and open the one it then controls. */
	async function update(page: Page): Promise<void> {
		deploy += 1;
		await page.evaluate(async () => {
			const registration = await navigator.serviceWorker.getRegistration();
			await registration?.update();
		});
		await expect
			.poll(() =>
				page.evaluate(async () =>
					Boolean((await navigator.serviceWorker.getRegistration())?.waiting)
				)
			)
			.toBe(true);
		// The waiting worker takes over once no page of the previous version is open.
		await expect
			.poll(async () => {
				await page.goto('about:blank');
				await page.waitForTimeout(300);
				await page.goto(`${origin}/workbench/`);
				return page.evaluate(() => caches.keys());
			})
			.toEqual([expect.stringMatching(new RegExp(`-${deploy}$`, 'u'))]);
	}
	const heldWasm = (page: Page): Promise<number> =>
		page.evaluate(async () => {
			let held = 0;
			for (const name of await caches.keys()) {
				const requests = await (await caches.open(name)).keys();
				held += requests.filter(({ url }) => url.endsWith('.wasm')).length;
			}
			return held;
		});

	try {
		const page = await context.newPage();
		await page.goto(`${origin}/workbench/`);
		await page.evaluate(() => navigator.serviceWorker.ready);
		await expect
			.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
			.toBe(true);
		await update(page);
		expect(wasm).toEqual([]);
		expect(await heldWasm(page)).toBe(0);

		const finding = page.locator('[data-diagnostic-key*=".harper"]');
		await replaceDocument(page, '[Verse]\nWalking through the the city');
		await expect(finding.first()).toBeAttached();
		await expect.poll(() => heldWasm(page)).toBe(1);
		await waitForSaved(page);
		const fetched = wasm.length;

		await update(page);
		expect(await heldWasm(page)).toBe(1);
		await context.setOffline(true);
		await page.reload();
		await replaceDocument(page, '[Verse]\nWalking through the the town');
		await expect(page.locator('[data-diagnostic-key*=".harper"]').first()).toBeAttached();
		expect(wasm).toHaveLength(fetched);
	} finally {
		await context.setOffline(false);
		server.closeAllConnections();
		server.close();
	}
});

/**
 * The error page's way out has to be a new document.
 *
 * This screen is on the reader precisely because the client runtime failed, and
 * the failure is usually a rejected dynamic import, which the browser caches
 * against that module's URL, so a client-side navigation re-imports it and fails
 * instantly, forever. The button then does nothing on the one screen whose whole
 * job is offering a way out.
 *
 * Asserted as behaviour rather than as `data-sveltekit-reload`, because what has
 * to hold is that the document is replaced; the attribute is only how.
 */
test('the error page leaves by loading a new document, not by routing', async ({ page }) => {
	await page.goto('/this-route-does-not-exist/');
	await expect(
		page.getByRole('heading', { name: 'LyricLint could not open this page' })
	).toBeVisible();

	// Survives a client-side navigation; destroyed by a document load.
	await page.evaluate(() => {
		(window as ProbeWindow).__errorPageDocument = 'same document';
	});

	await page.getByRole('link', { name: 'Return to the workspace' }).click();
	await expect(editor(page)).toBeVisible();
	expect(await page.evaluate(() => (window as ProbeWindow).__errorPageDocument)).toBeUndefined();
});

test.describe('when the assistant view cannot be fetched', () => {
	// The worker would answer from its precache, past the route below.
	test.use({ serviceWorkers: 'block' });

	test('the next press asks for it again', async ({ page }) => {
		let failures = 0;
		page.on('console', (message) => {
			if (message.text().includes('assistant_host_import_failed')) failures += 1;
		});
		await page.goto('/guidelines/');
		await page.waitForLoadState('networkidle');
		await page.route('**/_app/immutable/**', (route) => route.abort());

		const ask = page.getByRole('button', { name: 'Ask a question', exact: true });
		await ask.click();
		await expect.poll(() => failures).toBe(1);
		// The count, not the dialog: a browser may keep a failed import cached, but
		// the press still has to reach it.
		await ask.click();
		await expect.poll(() => failures).toBe(2);
	});
});

/**
 * The site keeps the assistant as an answers-only dialog; the workbench puts
 * that same persisted conversation in its Assistant panel tab. No assistant
 * backend runs under this suite, so the request is blocked explicitly and the
 * failed turn gives both surfaces a transcript and a retry to render.
 */
test('the rules dialog and workbench tab share one persisted conversation', async ({ page }) => {
	await page.route('**/v1/answers', (route) => route.abort());
	await page.goto('/guidelines/');
	await page.getByRole('button', { name: 'Ask a question', exact: true }).click();
	const question = page.getByRole('dialog', { name: 'Ask LyricLint' }).getByLabel('Your question');
	await question.fill('When does a chorus need its own header?');
	await question.press('Enter');

	// One truthful name from both sections and the workbench: the same modal
	// opens from `/guidelines/` too, where `Ask the rules` was false on arrival.
	const dialog = page.getByRole('dialog', { name: 'Ask LyricLint' });
	await expect(dialog).toBeVisible();
	await expect(dialog.getByLabel('Conversation', { exact: true })).toContainText(
		'When does a chorus need its own header?'
	);
	await expect(dialog.getByLabel('Your question')).toBeVisible();
	await expect(dialog.getByRole('button', { name: 'Retry' })).toBeVisible();
	await expect(dialog.getByRole('button', { name: 'Allow' })).toHaveCount(0);

	// The same conversation survives a real navigation, but its workbench home
	// is the Assistant tab in the document dock.
	await openWorkspace(page);
	const tabs = page.getByRole('tablist', { name: 'Document panels' }).getByRole('tab');
	await expect(tabs).toHaveText([
		'Review',
		'Linking',
		'Assistant',
		'Performers',
		'Song',
		'Preferences'
	]);
	await page.getByRole('tab', { name: 'Assistant', exact: true }).click();

	const assistantPanel = page.getByRole('tabpanel', { name: 'Assistant' });
	await expect(assistantPanel.getByLabel('Conversation', { exact: true })).toContainText(
		'When does a chorus need its own header?'
	);
	await expect(assistantPanel.getByLabel('Your question')).toBeVisible();
	await expect(assistantPanel.getByRole('button', { name: 'Retry' })).toBeVisible();
	await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('pages reflow in a phone window zoomed to 200% for larger text', async ({ page }) => {
	await page.setViewportSize({ width: 206, height: 400 });
	for (const path of ['/', '/docs/', '/guidelines/checks/adlib-parentheses/', '/workbench/']) {
		await page.goto(path);
		await expect(page.locator('h1').first()).toBeAttached();
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
		).toBeLessThanOrEqual(0);
	}
});
