import { expect, test } from '@playwright/test';

test('guide has a keyboard entrance and ordinary return links at 390px', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 900 });
	await page.goto('/guidelines/');
	await page.keyboard.press('Tab');
	const skip = page.getByRole('link', { name: /Skip to/u });
	await expect(skip).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('main')).toBeFocused();
	await expect(page.getByRole('main').getByRole('searchbox')).toBeInViewport();
	await expect(page.getByRole('searchbox')).toHaveCount(1);
	await expect(page.getByRole('main').locator('h1')).toHaveText('Transcription guide');
	const search = page.getByRole('searchbox', { name: 'What are you working on?' });
	expect(
		Number.parseFloat(await search.evaluate((field) => getComputedStyle(field).fontSize))
	).toBeGreaterThanOrEqual(16);
	await page.getByRole('link', { name: 'How do I credit different singers?', exact: true }).click();
	await expect(page).toHaveURL(/\/guidelines\/section-headers\/#artist-identifiers$/u);
	await expect(page.locator('#artist-identifiers')).toBeInViewport();
	await page.keyboard.press('Tab');
	await expect(page.locator('.guidelines__entry:has(#artist-identifiers) a').first()).toBeFocused();
	await expect(search).toBeHidden();
	await page
		.getByRole('navigation', { name: 'Guide navigation' })
		.getByRole('link', { name: 'All topics', exact: true })
		.click();
	await expect(page).toHaveURL('/guidelines/');
});

test('Back restores expanded checks and window reading position', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/guidelines/section-headers/#voice-order');
	await page.locator('.guide-contents > summary').click();
	const disclosure = page
		.locator('.guidelines__entry:has(#voice-order) .guidelines__checks details')
		.first();
	await disclosure.locator('summary').click();
	const check = disclosure.getByRole('link', { name: /See trigger and fix/u });
	await expect(check).toHaveAttribute('href', /^\/guidelines\/checks\/[^/]+\/$/u);
	await check.scrollIntoViewIfNeeded();
	const before = await page.evaluate(() => window.scrollY);
	expect(before).toBeGreaterThan(0);
	await check.click();
	await expect(page).toHaveURL(/\/guidelines\/checks\//u);
	await page.goBack();
	await expect(page).toHaveURL(/\/guidelines\/section-headers\/#voice-order$/u);
	await expect(disclosure).toHaveAttribute('open');
	await expect(page.locator('.guide-contents')).toHaveAttribute('open');
	await expect(check).toBeInViewport();
	await expect
		.poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - before))
		.toBeLessThan(2);
});

test('old convention bookmarks resolve to their bounded topic and retain search', async ({
	page
}) => {
	for (const pathname of ['/guidelines/', '/guidelines/spelling/']) {
		await page.goto(`${pathname}?q=two+singers#artist-identifiers`);
		await expect(page).toHaveURL('/guidelines/section-headers/?q=two+singers#artist-identifiers');
		await expect(page.locator('#artist-identifiers')).toBeInViewport();
	}
	await page.goto('/guidelines/#unrecognized-fragment');
	await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(
		'Transcription guide'
	);
});

test('desktop finder stays at the same position between directory and article', async ({
	page
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/guidelines/');
	const search = page.getByRole('searchbox');
	const before = await search.boundingBox();
	await page.getByRole('link', { name: 'How do I credit different singers?', exact: true }).click();
	await expect(page.locator('#artist-identifiers')).toBeInViewport();
	await expect
		.poll(async () => Math.abs((await search.boundingBox())!.y - before!.y))
		.toBeLessThan(2);
	await expect(page.locator('.guide-sidebar .reference-topics a[aria-current="page"]')).toHaveText(
		/Section headers and performers/u
	);
});

test('opening another topic downloads no page data', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/guidelines/spelling/');
	await expect(page.getByRole('searchbox')).toBeEnabled();
	const dataRequests: string[] = [];
	await page.route('**/__data.json*', (route) => {
		dataRequests.push(route.request().url());
		return route.abort();
	});
	await page.locator('.reference-topics a[href*="/guidelines/punctuation/"]').first().click();
	await expect(page).toHaveURL(/\/guidelines\/punctuation\/$/u);
	await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(
		'Punctuation and symbols'
	);
	expect(dataRequests).toEqual([]);
});
