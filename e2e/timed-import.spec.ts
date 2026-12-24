import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

/** Invented lyrics, in the order and form LyricLint itself exports. */
const lrc =
	'[00:12.00]Papirlykter over vannet\n[00:16.40]Hvert et vindu bærer lys\n[01:02.25]Hold på havnen, hold på natten\n';

/** The document itself: a drawn line can also hold a badge counting its findings. */
async function lyrics(page: Page): Promise<string[]> {
	return page.locator('.cm-content').evaluate((el) => {
		const node = el as HTMLElement & {
			cmView?: { view: import('@codemirror/view').EditorView };
			cmTile?: { view: import('@codemirror/view').EditorView };
		};
		return (node.cmView ?? node.cmTile)!.view.state.doc.toString().split('\n');
	});
}

test('opens an .lrc file with its times and exports the same file back', async ({ page }) => {
	await page.goto('/workbench/');
	await expect(page.locator('[data-entrance-pending]')).toHaveAttribute(
		'data-entrance-pending',
		'false'
	);
	await page.getByRole('button', { name: "Open saved 'scribes", exact: true }).click();
	await page.locator('input[type=file][accept*=".lrc"]').setInputFiles({
		name: 'Papirlykter.lrc',
		mimeType: '',
		buffer: Buffer.from(lrc)
	});
	await expect(page.getByText('All 3 lines keep their times.')).toBeVisible();
	await page.getByRole('button', { name: 'Open lyrics', exact: true }).click();
	await expect(page.getByRole('textbox', { name: "'Scribe title", exact: true })).toHaveValue(
		'Papirlykter'
	);
	await expect
		.poll(() => lyrics(page))
		.toEqual([
			'Papirlykter over vannet',
			'Hvert et vindu bærer lys',
			'Hold på havnen, hold på natten'
		]);

	// The times are the draft's own now, so they outlive the page.
	await page.reload();
	await expect(page.getByRole('textbox', { name: 'Lyrics editor' })).toBeVisible();
	const views = page.getByRole('navigation', { name: 'Workbench views' });
	if (await views.isVisible())
		await views.getByRole('button', { name: 'Tools', exact: true }).click();
	await page.getByRole('tab', { name: 'Song', exact: true }).click();
	const downloading = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export timings', exact: true }).click();
	const path = await (await downloading).path();
	expect(await readFile(path, 'utf8')).toBe(lrc);
});
