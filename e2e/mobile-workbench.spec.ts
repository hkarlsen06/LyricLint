import { enableMusixmatchTools, importPrimary, exportOutput } from './format-fixture.js';
import { expect, test, type Page } from '@playwright/test';

// Functional cases need the ready workspace. Keep the complete animated startup
// and recovery journey below under the ordinary browser preferences.
test.use({ reducedMotion: 'reduce' });

const lyricsEditor = (page: Page) => page.getByRole('textbox', { name: 'Lyrics editor' });
const mobileNavigation = (page: Page) => page.getByRole('navigation', { name: 'Workbench views' });

async function openWorkspace(page: Page): Promise<void> {
	await page.goto('/workbench/');
	await expect(lyricsEditor(page)).toBeVisible();
	await expect(mobileNavigation(page)).toBeVisible();
	await expect(page.locator('.boot-screen')).not.toBeVisible();
}

async function expectLyrics(page: Page, text: string): Promise<void> {
	await expect
		.poll(() =>
			page.evaluate(() => {
				type Handle = { view: { state: { doc: { toString(): string } } } };
				const content = document.querySelector<HTMLElement & { cmView?: Handle; cmTile?: Handle }>(
					'.cm-content'
				);
				return (content?.cmView ?? content?.cmTile)?.view.state.doc.toString();
			})
		)
		.toBe(text);
}

async function replaceLyrics(page: Page, text: string): Promise<void> {
	await lyricsEditor(page).fill(text);
	await expectLyrics(page, text);
}

test('phone independent export preserves multilingual lyrics and retained annotations through reload', async ({
	page
}) => {
	await openWorkspace(page);
	await enableMusixmatchTools(page);
	const source = '[Verse]\n[مرحبا](123) — café\n\n[Chorus]\n夜の光 🎵';
	const plain = 'مرحبا — café\n\n夜の光 🎵';
	await replaceLyrics(page, source);
	for (let index = 0; index < 3; index++) {
		await exportOutput(page, 'Musixmatch', plain);
		await expectLyrics(page, source);
	}
	await page.reload();
	await expectLyrics(page, source);
	await exportOutput(page, 'Musixmatch', plain);
});

test('hidden Song clear preserves a saved primary and native history', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await openWorkspace(page);
	const source = '[Verse: Åsa]\nA [café](123456) 星\n\n[Chorus: Bjørn]\nWe sing שלום';
	const plain = 'A café 星\n\nWe sing שלום';
	await importPrimary(page, source);
	await mobileNavigation(page).getByRole('button', { name: 'Tools', exact: true }).click();
	await page.getByRole('tab', { name: 'Song', exact: true }).click();
	await expect(lyricsEditor(page)).not.toBeVisible();

	await expectLyrics(page, plain);
	await page.getByRole('button', { name: 'Clear this transcription…', exact: true }).click();
	await page.getByRole('button', { name: 'Delete lyrics and details', exact: true }).click();
	await expectLyrics(page, '');
	await expect(page.locator('.profile-picker')).toHaveText('Musixmatch');
	await expect(page.getByRole('button', { name: 'Switch to Genius' })).toHaveCount(0);
	async function history(name: 'Undo' | 'Redo') {
		await page.getByRole('button', { name: 'Document', exact: true }).click();
		await page.locator('.document-toolbar').getByRole('button', { name, exact: true }).click();
		await page.keyboard.press('Escape');
	}
	await history('Undo');
	await expectLyrics(page, plain);
	await history('Redo');
	await expectLyrics(page, '');
	await history('Undo');
	await exportOutput(page, 'Genius', source);
	await expectLyrics(page, plain);
	expect(errors).toEqual([]);
});

test.describe('normal-motion integration', () => {
	test.use({ reducedMotion: 'no-preference' });

	test('phone writing keeps the document through tools, rotation, and recovery', async ({
		page
	}) => {
		await openWorkspace(page);
		const navigation = mobileNavigation(page);
		await expect(navigation.getByRole('button', { name: 'Write', exact: true })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		const canonical = '[Verse]\nSilver moonlight';
		await replaceLyrics(page, canonical);

		// Keep an identity probe: switching views must preserve the editor and its undo history.
		await lyricsEditor(page).evaluate((element) => {
			(element as HTMLElement & { mobileIdentityProbe?: boolean }).mobileIdentityProbe = true;
		});
		await navigation.getByRole('button', { name: 'Tools', exact: true }).click();
		await expect(lyricsEditor(page)).not.toBeVisible();
		await navigation.getByRole('button', { name: 'Write', exact: true }).click();
		expect(
			await lyricsEditor(page).evaluate(
				(element) =>
					(element as HTMLElement & { mobileIdentityProbe?: boolean }).mobileIdentityProbe
			)
		).toBe(true);
		await expectLyrics(page, canonical);

		await page.setViewportSize({ width: 844, height: 390 });
		await expect(lyricsEditor(page)).toBeVisible();
		await expect(page.getByText(/turn your phone|rotate your phone/iu)).toHaveCount(0);
		await expect
			.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
			.toBe(true);
		await page.setViewportSize({ width: 390, height: 844 });

		await expect(page.getByLabel('Autosave status')).toHaveAttribute(
			'aria-label',
			/Saved locally/u
		);
		await page.reload();
		await expectLyrics(page, canonical);
		await expect(mobileNavigation(page)).toBeVisible();
	});
});

test('phone review fixes a finding beside its lyric passage and returns to writing', async ({
	page
}) => {
	await openWorkspace(page);
	await replaceLyrics(page, '[Verse]\nImma go');
	const navigation = mobileNavigation(page);
	await navigation.getByRole('button', { name: /^Review/u }).click();
	const finding = page.getByRole('button', { name: /^Go to Use “I'ma” instead of “Imma”/u });
	await expect(finding).toBeVisible();
	await finding.click();
	await expect(lyricsEditor(page)).toBeVisible();
	await page.getByRole('button', { name: 'All findings', exact: true }).click();
	await expect(lyricsEditor(page)).not.toBeVisible();
	await finding.click();
	await page.getByRole('button', { name: /^(Replace with|Use) I'ma$/u }).click();
	// The fix leaves its receipt under the lyrics, with the line and its own Undo.
	const receipt = page.getByRole('group', { name: 'Last fix', exact: true });
	await expect(receipt).toBeVisible();
	await expect(
		receipt.getByRole('button', { name: 'Show changed line 2', exact: true })
	).toBeVisible();
	await navigation.getByRole('button', { name: 'Write', exact: true }).click();
	await expect(lyricsEditor(page)).toContainText("I'ma go");
	// WebKit cannot grant Playwright clipboard permissions. Intercept only the
	// write boundary to verify the real Copy control exports canonical lyrics.
	await page.evaluate(() => {
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: {
				writeText: async (text: string) => {
					document.documentElement.dataset.copiedLyrics = text;
				}
			}
		});
	});
	await page.getByRole('button', { name: 'Copy lyrics' }).click();
	await expect(page.locator('html')).toHaveAttribute('data-copied-lyrics', "[Verse]\nI'ma go");
	// The receipt offers Undo too, so the Document menu's is named by its menu.
	await page.getByRole('button', { name: 'Document', exact: true }).click();
	await page
		.locator('#document-commands')
		.getByRole('button', { name: 'Undo', exact: true })
		.click();
	await expectLyrics(page, '[Verse]\nImma go');
	await expect(receipt).toHaveCount(0);
});

test('tapping an underlined phone finding opens its Review decision and returns to writing', async ({
	page
}) => {
	await openWorkspace(page);
	await replaceLyrics(page, '[Verse]\nImma go\nImma stay');
	const underline = lyricsEditor(page).locator('.ll-diagnostic-range').filter({ hasText: 'Imma' });
	await expect(underline).toHaveCount(2);
	await underline.last().tap();
	await expect(mobileNavigation(page).getByRole('button', { name: /^Review/u })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(lyricsEditor(page)).toBeVisible();
	await expect(lyricsEditor(page)).not.toBeFocused();
	// The tapped place opens inside the decision that holds it.
	await expect(page.locator('.diagnostic-list')).toContainText('Place 2 of 2');
	await expect(page.getByRole('button', { name: 'All findings', exact: true })).toBeVisible();
	await expect(page.locator('.popover')).not.toBeVisible();
	await expect(page.locator('.ll-diagnostic-cluster-menu:visible')).toHaveCount(0);
	const fix = page.getByRole('button', { name: /^(Replace with|Use) I'ma$/u });
	await expect(fix).toBeInViewport();
	await fix.tap();
	await mobileNavigation(page).getByRole('button', { name: 'Write', exact: true }).tap();
	await expectLyrics(page, "[Verse]\nImma go\nI'ma stay");
	await expect(page.locator('.diagnostic-list')).not.toBeVisible();
});

test('a related chorus tap keeps that occurrence as the mobile linking source', async ({
	page
}) => {
	await openWorkspace(page);
	const lyrics =
		'[Chorus]\nHold on tight\n\n[Verse]\nWalk with me\n\n[Chorus]\nHold on tight\n\n[Bridge]\nStay a while\n\n[Chorus]\nHold on tight';
	await replaceLyrics(page, lyrics);
	await lyricsEditor(page).blur();
	const header = lyricsEditor(page).locator(
		'.ll-diagnostic-range[aria-label*="Link these repeats"]'
	);
	await expect(header.last()).toBeVisible();
	await header.last().tap();
	await expect(page.getByRole('button', { name: 'All findings', exact: true })).toBeVisible();
	await expect
		.poll(() =>
			page.evaluate(() => {
				type Handle = {
					view: {
						state: {
							selection: { main: { from: number } };
							doc: { lineAt(pos: number): { number: number } };
						};
					};
				};
				const content = document.querySelector<HTMLElement & { cmView?: Handle; cmTile?: Handle }>(
					'.cm-content'
				);
				const state = (content?.cmView ?? content?.cmTile)?.view.state;
				return state?.doc.lineAt(state.selection.main.from).number;
			})
		)
		.toBe(13);
	const card = page.locator('.diagnostic-card--expanded');
	await expect(card).toContainText('Line 13');

	// The review opens over the view the phone is on: the whole screen, with
	// Review still the current view behind it.
	const manage = page.getByRole('button', { name: 'Manage linking', exact: true });
	const reviewView = mobileNavigation(page).getByRole('button', { name: /^Review/u });
	const review = page.getByRole('dialog');
	await manage.tap();
	await expect(review).toBeVisible();
	expect(await review.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() });
	await expect(reviewView).toHaveAttribute('aria-pressed', 'true');
	await expect(review.getByRole('heading', { level: 2 })).toHaveText('Link 3 choruses');
	await expect(review.getByRole('checkbox', { name: /^Chorus 3 line 13/u })).toBeChecked();

	// Link the tapped copy to the second one and leave the first out, so the
	// finding stays, anchored on a first copy that belongs to no link.
	await review.getByRole('checkbox', { name: /^Chorus 1/u }).tap();
	const link = review.getByRole('button', { name: 'Link 2 choruses', exact: true });
	await expect(link).toBeInViewport();
	await link.tap();
	await expect(review).toBeHidden();
	await expectLyrics(page, lyrics);
	await expect(lyricsEditor(page).locator('.ll-section-link-marker')).toHaveCount(2);
	await expect(reviewView).toHaveAttribute('aria-pressed', 'true');
	await expect(manage).toBeFocused();
	await expect(card).toContainText('Line 13');

	// Asked for again from the same occurrence, the review manages the link that
	// copy is in and names it, instead of offering to set one up from the first.
	await manage.tap();
	await expect(review.getByRole('heading', { level: 2 })).toHaveText('Linked choruses');
	await expect(
		review.getByRole('switch', { name: 'Edit Chorus 3 only', exact: true })
	).toBeVisible();
	await expect(review.getByRole('checkbox', { name: /^Chorus 1/u })).not.toBeChecked();
	await review.getByRole('button', { name: 'Close', exact: true }).tap();
	await expect(review).toBeHidden();
	await expect(manage).toBeFocused();
	await expect(reviewView).toHaveAttribute('aria-pressed', 'true');
	await expectLyrics(page, lyrics);
});

// Linking removes the finding that opened the review; focus must not fall into the lyrics and raise the keyboard.
test('linking from a phone Review finding keeps focus out of the lyrics', async ({ page }) => {
	await openWorkspace(page);
	await replaceLyrics(
		page,
		'[Chorus]\nHold on tight\n\n[Verse]\nWalk with me\n\n[Chorus]\nHold on tight'
	);
	await lyricsEditor(page).blur();
	await lyricsEditor(page)
		.locator('.ll-diagnostic-range[aria-label*="Link these repeats"]')
		.last()
		.tap();
	await page.getByRole('button', { name: 'Manage linking', exact: true }).tap();
	await page
		.getByRole('dialog')
		.getByRole('button', { name: 'Link 2 choruses', exact: true })
		.tap();
	await expect(lyricsEditor(page).locator('.ll-section-link-marker')).toHaveCount(2);
	await expect(lyricsEditor(page)).not.toBeFocused();
	await expect(mobileNavigation(page).getByRole('button', { name: /^Review/u })).toBeFocused();
});

test('phone Linking preserves variations and previews one correction before applying', async ({
	page
}) => {
	await openWorkspace(page);
	const original =
		'[Chorus 1]\nHold on tight\nCarry me home\n\n[Verse]\nWalk with me\n\n[Chorus 2]\nHold on tighht\nCarry me home (Oh)';
	await replaceLyrics(page, original);
	await mobileNavigation(page).getByRole('button', { name: 'Tools', exact: true }).tap();
	await page.getByRole('tab', { name: 'Linking', exact: true }).tap();
	const panel = page.getByRole('tabpanel', { name: 'Linking', exact: true });
	await panel.getByRole('button', { name: 'Review and link Chorus 1 & 2', exact: true }).tap();
	// On a phone the review takes the whole screen.
	const review = page.getByRole('dialog');
	await expect(review).toBeVisible();
	expect(await review.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() });
	await expect(review.getByRole('checkbox', { name: /^Chorus 2/u })).toBeChecked();
	// Both differing lines are already shown with each wording, and none is chosen.
	await expect(review.locator('.line--differs')).toHaveCount(2);
	await expect(review.locator('[data-use][aria-pressed="true"]')).toHaveCount(0);
	await expect(review.getByRole('radio')).toHaveCount(0);
	const link = review.getByRole('button', { name: 'Link 2 choruses', exact: true });
	await expect(link).toBeInViewport();
	await link.tap();
	await expect(review).toBeHidden();
	await expectLyrics(page, original);
	await panel.getByRole('button', { name: 'Manage Chorus 1 & 2', exact: true }).tap();
	await expect(review.getByRole('heading', { level: 2 })).toHaveText('Linked choruses');
	await expect(review.locator('.line--differs')).toHaveCount(2);
	const wordingChoice = review.getByRole('button', {
		name: 'Use Chorus 1 wording for line 1',
		exact: true
	});
	await page.evaluate(() => document.fonts.ready.then(() => undefined));
	await wordingChoice.scrollIntoViewIfNeeded();
	const positions = () =>
		review.locator('.wording').evaluateAll((elements) =>
			elements.map((element) => {
				const rect = element.getBoundingClientRect();
				return [rect.x, rect.y, rect.width, rect.height];
			})
		);
	const beforeChoice = await positions();
	expect(beforeChoice).toHaveLength(4);
	await wordingChoice.tap();
	await expect(review.getByRole('deletion')).toHaveText('tighht');
	expect(await positions()).toEqual(beforeChoice);
	// The choice is only staged: nothing is written until the action is pressed.
	await expectLyrics(page, original);
	const apply = review.getByRole('button', { name: 'Change 1 line', exact: true });
	await expect(apply).toBeInViewport();
	await apply.tap();
	await expect(review).toBeHidden();
	await expectLyrics(page, original.replace('tighht', 'tight'));
	// Linking keeps the changed line findable. Its button returns to Write and
	// focuses the Write control instead of opening the typing keyboard.
	const outcome = panel.getByRole('group', { name: 'Last link change' });
	await expect(outcome.getByText('Changed 1 line.', { exact: true })).toBeVisible();
	await expect(outcome.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
	await outcome.getByRole('button', { name: 'Show changed line 9', exact: true }).tap();
	await expect(
		mobileNavigation(page).getByRole('button', { name: 'Write', exact: true })
	).toBeFocused();
	await expect(lyricsEditor(page)).toBeVisible();
	await expect(lyricsEditor(page)).not.toBeFocused();
	await page.getByRole('button', { name: 'Document', exact: true }).tap();
	await page.locator('#document-commands').getByRole('button', { name: 'Undo', exact: true }).tap();
	await expectLyrics(page, original);
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
		.toBe(true);
});

test('tapping a phone issue count opens the first finding in Review without a floating menu', async ({
	page
}) => {
	await openWorkspace(page);
	await replaceLyrics(page, '[Verse]\nShe said “hello”');
	const badge = lyricsEditor(page).locator('.ll-diagnostic-badge');
	await expect(badge).toHaveCount(1);
	await badge.tap();
	await expect(mobileNavigation(page).getByRole('button', { name: /^Review/u })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(page.locator('.diagnostic-list')).toContainText('opening curly double quote');
	await expect(page.locator('.diagnostic-list')).toContainText('Line 2');
	await expect(page.locator('.popover')).not.toBeVisible();
	await expect(page.locator('.ll-diagnostic-cluster-menu:visible')).toHaveCount(0);
	await expect(lyricsEditor(page)).not.toBeFocused();
	await page.getByRole('button', { name: 'Next decision', exact: true }).tap();
	await expect(page.locator('.diagnostic-list')).toContainText('closing curly double quote');
	await mobileNavigation(page).getByRole('button', { name: 'Write', exact: true }).tap();
	await expectLyrics(page, '[Verse]\nShe said “hello”');
});

/** A real decodable file keeps this flow independent of catalogue accounts and network media. */
function silentWave(): Buffer {
	const samples = 8_000 * 30;
	const wave = Buffer.alloc(44 + samples * 2);
	wave.write('RIFF');
	wave.writeUInt32LE(wave.length - 8, 4);
	wave.write('WAVEfmt ', 8);
	wave.writeUInt32LE(16, 16);
	wave.writeUInt16LE(1, 20);
	wave.writeUInt16LE(1, 22);
	wave.writeUInt32LE(8_000, 24);
	wave.writeUInt32LE(16_000, 28);
	wave.writeUInt16LE(2, 32);
	wave.writeUInt16LE(16, 34);
	wave.write('data', 36);
	wave.writeUInt32LE(samples * 2, 40);
	return wave;
}

test('phone playback survives view changes and playback taps preserve writing focus', async ({
	page
}) => {
	await openWorkspace(page);
	await replaceLyrics(page, '[Verse]\nSilver moonlight');
	const navigation = mobileNavigation(page);
	await page.getByRole('button', { name: 'Add audio source' }).click();
	const fileChooser = page.waitForEvent('filechooser');
	await page.getByRole('button', { name: 'Choose a file…' }).click();
	await (
		await fileChooser
	).setFiles({ name: 'Moonlight.wav', mimeType: 'audio/wav', buffer: silentWave() });
	await navigation.getByRole('button', { name: 'Write', exact: true }).click();
	const play = page.getByRole('button', { name: 'Play', exact: true });
	await expect(play).toBeEnabled();
	await lyricsEditor(page).click();
	await play.tap();
	await expect(lyricsEditor(page)).toBeFocused();
	await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
	await navigation.getByRole('button', { name: /^Review/u }).click();
	await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Pause', exact: true }).tap();
	await navigation.getByRole('button', { name: 'Write', exact: true }).click();
	await expectLyrics(page, '[Verse]\nSilver moonlight');
});

test('phone review steps through a decision’s places and sets one aside', async ({ page }) => {
	await openWorkspace(page);
	await replaceLyrics(page, '[Verse]\nImma go\nImma stay');
	await mobileNavigation(page)
		.getByRole('button', { name: /^Review/u })
		.click();
	const findings = page.getByRole('button', {
		name: `Go to Use “I'ma” instead of “Imma”.`,
		exact: true
	});
	// Two places that ask the same question are one row.
	await expect(findings).toHaveCount(1);
	await expect(page.locator('.diagnostic-list')).toContainText('2 places');
	await findings.click();
	await expect(page.locator('.diagnostic-list')).toContainText('Place 1 of 2, line 2');
	await page.getByRole('button', { name: 'Next place', exact: true }).click();
	await expect(page.locator('.diagnostic-list')).toContainText('Place 2 of 2, line 3');
	await page.getByRole('button', { name: 'Previous place', exact: true }).click();
	await expect(page.locator('.diagnostic-list')).toContainText('Place 1 of 2');
	await page.getByRole('button', { name: 'Ignore', exact: true }).click();
	// The row stays open on the place that is left.
	await expect(page.locator('.diagnostic-list')).toContainText('Line 3');
	await page.getByRole('button', { name: 'All findings', exact: true }).click();
	await expect(findings).toHaveCount(1);
	await mobileNavigation(page).getByRole('button', { name: 'Write', exact: true }).click();
	await expectLyrics(page, '[Verse]\nImma go\nImma stay');
});

test('the way out of a phone finding stays in view while the finding scrolls', async ({ page }) => {
	await openWorkspace(page);
	await replaceLyrics(page, 'Verse 1:\nI dont know where im going');
	await mobileNavigation(page)
		.getByRole('button', { name: /^Review/u })
		.click();
	await page.getByRole('button', { name: /^Go to “dont”/u }).click();
	const back = page.getByRole('button', { name: 'All findings', exact: true });
	const next = page.getByRole('button', { name: 'Next decision', exact: true });
	const previous = page.getByRole('button', { name: 'Previous decision', exact: true });
	for (const step of [previous, next, next]) {
		if (await step.isDisabled()) continue;
		await step.click();
		await expect(back).toBeInViewport({ ratio: 1 });
		await expect(next).toBeInViewport({ ratio: 1 });
	}
	// The end of a long explanation is reached with the row still pinned.
	await page.locator('.diagnostic-card--expanded .diagnostic-actions').scrollIntoViewIfNeeded();
	await expect(back).toBeInViewport({ ratio: 1 });
	await expect(next).toBeInViewport({ ratio: 1 });
	// Setting the last one aside shows the sentence that says so, clear of the row.
	const ignore = page.getByRole('button', { name: 'Ignore', exact: true });
	for (let left = await page.locator('.diagnostic-list > li').count(); left > 0; left--) {
		await ignore.click();
		await expect(page.locator('.diagnostic-list > li')).toHaveCount(left - 1);
	}
	const done = await page.getByText('All findings set aside', { exact: true }).boundingBox();
	const row = await back.boundingBox();
	expect(done!.y).toBeGreaterThanOrEqual(row!.y + row!.height);
});

test('phone language search keeps the touch font and target floor', async ({ page }) => {
	await openWorkspace(page);
	await page.getByRole('button', { name: 'Document', exact: true }).click();
	await page.getByRole('button', { name: 'Document language: English' }).click();
	const search = page.getByPlaceholder('Search languages');
	await expect(search).toBeVisible();
	const metrics = await search.evaluate((element) => ({
		fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
		height: element.getBoundingClientRect().height
	}));
	expect(metrics.fontSize).toBeGreaterThanOrEqual(16);
	expect(metrics.height).toBeGreaterThanOrEqual(44);
	await search.fill('Danish');
	await expect(page.getByRole('button', { name: /Danish/ })).toBeVisible();
});

test('touch selection stays available for editing until Assign voices is requested', async ({
	page
}) => {
	await openWorkspace(page);
	await replaceLyrics(page, '[Verse]\nHello world');
	const selection = { anchor: 8, head: 19 };
	// Linux WebKit cannot drag native iOS selection handles. Dispatch the same
	// CodeMirror selection transaction while retaining the real coarse-pointer
	// environment; the explicit action below is an actual touchscreen tap.
	await lyricsEditor(page).evaluate((element, range) => {
		type Handle = {
			view: { dispatch(spec: { selection: typeof range; userEvent: string }): void };
		};
		const content = element as HTMLElement & { cmView?: Handle; cmTile?: Handle };
		(content.cmView ?? content.cmTile)?.view.dispatch({
			selection: range,
			userEvent: 'select.pointer'
		});
	}, selection);
	await page.evaluate(
		() =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			)
	);
	const picker = page.getByRole('dialog', { name: 'Assign performers' });
	await expect(picker).not.toBeVisible();
	await page.getByRole('button', { name: 'Assign voices', exact: true }).tap();
	await expect(picker).toBeVisible();
	const retainedSelection = await lyricsEditor(page).evaluate((element) => {
		type Handle = { view: { state: { selection: { main: { from: number; to: number } } } } };
		const content = element as HTMLElement & { cmView?: Handle; cmTile?: Handle };
		const range = (content.cmView ?? content.cmTile)?.view.state.selection.main;
		return range && { from: range.from, to: range.to };
	});
	expect(retainedSelection).toEqual({ from: 8, to: 19 });
	await expectLyrics(page, '[Verse]\nHello world');
});

test('the phone Document menu has named rows that receive taps above the editor tray', async ({
	page
}) => {
	await openWorkspace(page);
	await replaceLyrics(page, '[Verse]\nHello world');
	await page.getByRole('button', { name: 'Document', exact: true }).tap();
	const menu = page.locator('#document-commands');
	await expect(menu).toBeVisible();
	await expect(menu.getByRole('button', { name: "New 'scribe", exact: true })).toHaveText(
		"New 'scribe"
	);
	await expect(menu.getByRole('button', { name: 'Undo', exact: true })).toHaveText('Undo');
	await expect(menu.getByRole('button', { name: 'Redo', exact: true })).toHaveText('Redo');
	await expect(
		menu.getByRole('button', { name: 'Document language: English', exact: true })
	).toHaveText('Document language');
	for (const button of await menu.locator(':scope > button:not(:disabled)').all()) {
		await expect(button).toBeInViewport();
		expect(
			await button.evaluate((element) => {
				const box = element.getBoundingClientRect();
				const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
				return hit !== null && (hit === element || element.contains(hit));
			})
		).toBe(true);
	}
	await menu.getByRole('button', { name: 'Undo', exact: true }).tap();
	await expectLyrics(page, '');
	await menu.getByRole('button', { name: 'Redo', exact: true }).tap();
	await expectLyrics(page, '[Verse]\nHello world');
	await page.getByRole('button', { name: 'Document', exact: true }).tap();
	await expect(menu).not.toBeVisible();
});

test('touch editing keeps a visible native caret without a duplicate drawn cursor', async ({
	page
}) => {
	await openWorkspace(page);
	await replaceLyrics(page, '[Verse]\nHello world');
	await lyricsEditor(page).focus();
	for (const colorScheme of ['dark', 'light'] as const) {
		await page.emulateMedia({ colorScheme });
		// A theme change can still be between its starting and final colors when
		// the media command resolves. Wait for the actual computed token match.
		await expect
			.poll(() =>
				lyricsEditor(page).evaluate((element) => {
					const probe = document.createElement('span');
					probe.style.color = 'var(--color-accent)';
					document.body.append(probe);
					const accent = getComputedStyle(probe).color;
					probe.remove();
					return {
						matchesAccent: getComputedStyle(element).caretColor === accent,
						touch: matchMedia('(any-pointer: coarse)').matches
					};
				})
			)
			.toEqual({ matchesAccent: true, touch: true });
		await expect(page.locator('.ll-caret-layer')).toHaveCSS('display', 'none');
	}
});

test('phone sync entry and repeated taps time lines without focusing the typing surface', async ({
	page
}) => {
	await openWorkspace(page);
	await replaceLyrics(page, '[Verse]\nSilver moonlight\nOver the water\nCarry me home');
	await page.getByRole('button', { name: 'Add audio source' }).click();
	const chooser = page.waitForEvent('filechooser');
	await page.getByRole('button', { name: 'Choose a file…' }).click();
	await (
		await chooser
	).setFiles({ name: 'Moonlight.wav', mimeType: 'audio/wav', buffer: silentWave() });
	await mobileNavigation(page).getByRole('button', { name: 'Write', exact: true }).tap();
	await lyricsEditor(page).click();
	await expect(lyricsEditor(page)).toBeFocused();
	await page.getByRole('button', { name: 'Audio details', exact: true }).tap();
	await page.getByRole('button', { name: 'Sync lyrics', exact: true }).tap();
	const tap = page.getByRole('button', { name: 'Tap each line', exact: true });
	await expect(tap).toBeFocused();
	for (let index = 0; index < 3; index += 1) {
		await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
		await tap.tap();
		await expect(lyricsEditor(page)).not.toBeFocused();
	}
	await expect(page.getByRole('button', { name: 'Retime lyrics', exact: true })).toBeVisible();
	await expect(page.locator('.ll-time-value').filter({ hasText: /^0:/u })).toHaveCount(3);
});
