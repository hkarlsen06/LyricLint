import { expect, test, type Page } from '@playwright/test';

test.use({ reducedMotion: 'reduce' });

/** Invented lyrics. */
const lyrics = [
	'[Verse]',
	'The kettle sang above the street',
	'A postcard faded on the wall',
	'I crossed the bridge on tired [?]',
	'And waited for the night to fall'
].join('\n');

const editor = (page: Page) => page.getByRole('textbox', { name: 'Lyrics editor' });
const card = (page: Page) => page.getByRole('dialog', { name: 'Clues for line 4' });
/** The document itself: the line on screen also holds the way in to the card. */
const lastLines = (page: Page) =>
	page.evaluate(() => {
		type Handle = { view: { state: { doc: { toString(): string } } } };
		const content = document.querySelector<HTMLElement & { cmView?: Handle; cmTile?: Handle }>(
			'.cm-content'
		);
		const text = (content?.cmView ?? content?.cmTile)?.view.state.doc.toString() ?? '';
		return text.split('\n').slice(3);
	});

async function open(page: Page): Promise<void> {
	await page.goto('/workbench/');
	await expect(editor(page)).toBeVisible();
	await expect(page.locator('.boot-screen')).not.toBeVisible();
	await editor(page).fill(lyrics);
	await expect(page.locator('.cm-content')).toContainText('And waited');
}

/** The way in that this window has: the chord, or a phone's Song view. */
async function openCard(page: Page): Promise<void> {
	const views = page.getByRole('navigation', { name: 'Workbench views' });
	if (await views.isVisible()) {
		await views.getByRole('button', { name: 'Tools', exact: true }).click();
		await page.getByRole('tab', { name: 'Song', exact: true }).click();
		await page.getByRole('button', { name: 'Clues for line 4' }).click();
	} else {
		await editor(page).focus();
		await page.keyboard.press('Control+Alt+b');
		await page.keyboard.press('Control+Alt+w');
	}
	await expect(card(page)).toBeVisible();
	await expect(page.getByRole('option', { name: 'feet' })).toBeVisible();
}

test('a word is worked out with the keyboard and written once it is chosen', async ({ page }) => {
	const lists: string[] = [];
	page.on('request', (request) => {
		if (request.url().includes('/lexicon.')) lists.push(request.url());
	});
	await open(page);
	expect(lists).toEqual([]);
	await openCard(page);
	expect(lists).toHaveLength(1);

	const heard = page.getByRole('combobox', { name: 'You heard' });
	await heard.fill('f');
	await page.keyboard.press('ArrowDown');
	const feet = page.getByRole('option', { name: 'feet', exact: true });
	await expect(feet).toHaveAttribute('aria-selected', 'true');
	await expect(heard).toHaveAttribute('aria-activedescendant', (await feet.getAttribute('id'))!);
	// Tried in the lyrics, and the marker is still what the lyrics say.
	await expect(page.locator('.cm-content .ll-fix-preview-insert')).toHaveText('feet');
	await page.keyboard.press('Escape');
	await expect(card(page)).not.toBeVisible();
	expect(await lastLines(page)).toEqual([
		'I crossed the bridge on tired [?]',
		'And waited for the night to fall'
	]);

	await openCard(page);
	await heard.fill('f');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect(card(page)).not.toBeVisible();
	await expect
		.poll(() => lastLines(page))
		.toEqual(['I crossed the bridge on tired feet', 'And waited for the night to fall']);
});

test('the whole card fits its window', async ({ page }) => {
	await open(page);
	await openCard(page);
	const box = (await card(page).boundingBox())!;
	const window = page.viewportSize()!;
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.y).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(window.width);
	expect(box.y + box.height).toBeLessThanOrEqual(window.height);
	for (const word of await page.getByRole('option').all())
		await expect(word).toBeInViewport({ ratio: 1 });
});

test('the word list waits for the first card and then works offline', async ({
	page,
	context,
	browserName,
	isMobile
}) => {
	test.skip(browserName !== 'chromium' || isMobile, 'Service workers are only driven in Chromium.');
	await open(page);
	await page.evaluate(() => navigator.serviceWorker.ready);
	await expect
		.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
		.toBe(true);
	const held = () =>
		page.evaluate(async () => {
			const names = await caches.keys();
			const keys = await Promise.all(names.map(async (name) => (await caches.open(name)).keys()));
			return keys.flat().filter((request) => request.url.includes('/lexicon.')).length;
		});
	expect(await held()).toBe(0);
	await openCard(page);
	await expect.poll(held).toBe(1);
	await page.keyboard.press('Escape');

	// The healthy save states draw nothing, so the wording is only in the name.
	await expect(page.getByLabel('Autosave status')).toHaveAttribute('aria-label', /Saved locally/u);
	await context.setOffline(true);
	await page.reload();
	await expect(page.locator('.cm-content')).toContainText('And waited');
	await openCard(page);
	await context.setOffline(false);
});

test('other languages say why there are no clues', async ({ page, isMobile }) => {
	test.skip(isMobile, 'A phone has no chord to press, and Song draws no button.');
	await open(page);
	await page.getByRole('button', { name: 'Document language: English' }).click();
	const languages = page.getByRole('dialog', { name: 'Document language' });
	await languages.getByPlaceholder('Search languages').fill('Norwegian');
	await languages.getByRole('button', { name: 'Norwegian' }).click();
	await editor(page).focus();
	await page.keyboard.press('Control+Alt+b');
	await expect(page.getByRole('button', { name: 'Clues for this [?]' })).toHaveCount(0);
	await page.keyboard.press('Control+Alt+w');
	await expect(page.getByText(/Clues know English words only/u).first()).toBeVisible();
});
