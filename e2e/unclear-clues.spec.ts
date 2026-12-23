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

const tools = (page: Page) => page.getByRole('navigation', { name: 'Workbench views' });
const heard = (page: Page) => page.getByRole('combobox', { name: 'You heard' });

/** Every way in to the card. Which of them a window draws depends on the window. */
const ways = {
	async chord(page: Page) {
		await editor(page).focus();
		await page.keyboard.press('Control+Alt+b');
		await page.keyboard.press('Control+Alt+w');
	},
	async line(page: Page) {
		await editor(page).focus();
		await page.keyboard.press('Control+Alt+b');
		await page.getByRole('button', { name: 'Clues for this [?]' }).click();
	},
	async song(page: Page) {
		if (await tools(page).isVisible())
			await tools(page).getByRole('button', { name: 'Tools', exact: true }).click();
		await page.getByRole('tab', { name: 'Song', exact: true }).click();
		await page.getByRole('button', { name: 'Clues for line 4' }).click();
	}
};

async function openCard(page: Page): Promise<void> {
	await ((await tools(page).isVisible()) ? ways.song(page) : ways.chord(page));
	await expect(card(page)).toBeVisible();
	await expect(page.getByRole('option', { name: 'feet' })).toBeVisible();
}

const untouched = ['I crossed the bridge on tired [?]', 'And waited for the night to fall'];
const focused = (page: Page) =>
	page.evaluate(() => {
		const element = document.activeElement;
		return { inCard: !!element?.closest('.clues'), field: element?.tagName === 'INPUT' };
	});

/** Open the card, type without pressing anything first, and leave, three times: from
    the second the card's own code is already here, and it opens in another order. */
async function typeOnOpening(page: Page, way: keyof typeof ways, touch: boolean): Promise<void> {
	for (let opening = 1; opening <= 3; opening += 1) {
		await ways[way](page);
		await expect(card(page)).toBeVisible();
		// Long enough for anything still waiting to take the focus back.
		await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 150)));
		// A finger has not asked for a keyboard, so the card has the focus and not the field.
		expect(await focused(page)).toEqual({ inCard: true, field: !touch });
		await page.keyboard.type('fe');
		await expect(heard(page)).toHaveValue('fe');
		await expect(page.getByRole('option', { name: 'feet' })).toBeVisible();
		await page.keyboard.press('ArrowDown');
		expect(await lastLines(page)).toEqual(untouched);
		await page.keyboard.press('Escape');
		await expect(card(page)).not.toBeVisible();
		expect(await lastLines(page)).toEqual(untouched);
	}
}

for (const way of ['chord', 'line', 'song'] as const)
	test(`what is typed goes to the card when it opens from the ${way}`, async ({
		page,
		isMobile
	}) => {
		test.skip(isMobile && way !== 'song', 'A phone opens the card from Song.');
		await open(page);
		await typeOnOpening(page, way, isMobile);
	});

test.describe('on a tablet with a keyboard', () => {
	test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true });

	for (const way of ['chord', 'song'] as const)
		test(`the card has the focus when it opens from the ${way}`, async ({ page, isMobile }) => {
			test.skip(isMobile, 'The phone is tested above.');
			await open(page);
			const touch = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
			await typeOnOpening(page, way, touch);
		});
});

test.describe('when the word list stops arriving', () => {
	// The route below has to see the request.
	test.use({ serviceWorkers: 'block' });

	test('the card says so, and gets it on another try', async ({ page }) => {
		let asked = 0;
		await page.route('**/lexicon.*', async (route) => {
			asked += 1;
			// The first is never answered.
			if (asked > 1) await route.continue();
		});
		await page.clock.install();
		await open(page);
		await ((await tools(page).isVisible()) ? ways.song(page) : ways.chord(page));
		await expect(card(page)).toContainText('Reading the lyrics…');
		await page.clock.fastForward(11_000);
		await expect(card(page).getByRole('alert')).toContainText('The word list did not load.');
		await card(page).getByRole('button', { name: 'Try again' }).click();
		await expect(page.getByRole('option', { name: 'feet' })).toBeVisible();
		expect(asked).toBe(2);
		expect((await focused(page)).inCard).toBe(true);
		await page.keyboard.type('fe');
		await expect(heard(page)).toHaveValue('fe');
	});
});

test('a word is worked out with the keyboard and written once it is chosen', async ({ page }) => {
	const lists: string[] = [];
	page.on('request', (request) => {
		if (request.url().includes('/lexicon.')) lists.push(request.url());
	});
	await open(page);
	expect(lists).toEqual([]);
	await openCard(page);
	expect(lists).toHaveLength(1);

	await page.keyboard.type('f');
	await page.keyboard.press('ArrowDown');
	const feet = page.getByRole('option', { name: 'feet', exact: true });
	await expect(feet).toHaveAttribute('aria-selected', 'true');
	await expect(heard(page)).toHaveAttribute(
		'aria-activedescendant',
		(await feet.getAttribute('id'))!
	);
	// Tried in the lyrics, and the marker is still what the lyrics say.
	await expect(page.locator('.cm-content .ll-fix-preview-insert')).toHaveText('feet');
	await page.keyboard.press('Escape');
	await expect(card(page)).not.toBeVisible();
	expect(await lastLines(page)).toEqual(untouched);

	await openCard(page);
	await page.keyboard.type('f');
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
