import { importPrimary, exportOutput } from './format-fixture.js';
import { expect, test } from '@playwright/test';

test.describe('retained placement at 390', () => {
	test.use({ viewport: { width: 390, height: 900 }, hasTouch: true, isMobile: true });
	test('keeps words and explicitly repairs My new song', async ({ page }) => {
		const source = '[Verse]\nOne\n[Instrumental]';
		const insert = 'My new song';
		const genius = '[Verse]\nMy new song';
		await page.goto('/workbench/');
		const editor = page.getByRole('textbox', { name: 'Lyrics editor', includeHidden: true });
		const lyrics = () =>
			editor.evaluate((el) => {
				const node = el as HTMLElement & {
					cmView?: { view: import('@codemirror/view').EditorView };
					cmTile?: { view: import('@codemirror/view').EditorView };
				};
				return (node.cmView ?? node.cmTile)!.view.state.doc.toString();
			});
		await importPrimary(page, source);
		const before = await lyrics();
		await editor.evaluate((el) => {
			const node = el as HTMLElement & {
				cmView?: { view: import('@codemirror/view').EditorView };
				cmTile?: { view: import('@codemirror/view').EditorView };
			};
			const v = (node.cmView ?? node.cmTile)!.view;
			v.dispatch({ selection: { anchor: 0, head: 4 } });
			v.focus();
		});
		await page.keyboard.insertText(insert);
		const authored = insert + before.slice(4);
		await expect.poll(lyrics).toBe(authored);
		await page.keyboard.press('Control+z');
		await expect.poll(lyrics).toBe(before);
		await page.keyboard.press('Control+y');
		await expect.poll(lyrics).toBe(authored);
		await exportOutput(page, 'Genius', genius);
		await expect(page.getByRole('img', { name: /^Autosave status: Saved locally/ })).toBeAttached();
		await page.reload();
		await expect.poll(lyrics).toBe(authored);
		await exportOutput(page, 'Genius', genius);
		// Choose the document start explicitly before opening the retained metadata task.
		await editor.focus();
		await page.keyboard.press('Control+Home');
		await page
			.getByRole('navigation', { name: 'Workbench views' })
			.getByRole('button', { name: /Review/ })
			.click();
		const retained = page.getByRole('region', { name: 'Retained details needing review' });
		await expect(retained.locator('[aria-live="polite"]')).toContainText('Place the retained');
		await retained.getByRole('button', { name: 'Review in Song' }).click();
		await expect(page.locator('h2[data-section-id]')).toBeFocused();
		const move = page.getByRole('button', { name: 'Move to cursor', exact: true });
		await expect(move).toBeVisible();
		await expect(move).toBeEnabled();
		const beforeBox = await move.boundingBox();
		expect(beforeBox!.height).toBeGreaterThanOrEqual(44);
		expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
		await page.screenshot({
			path: '.audit/hillclimb/repair-390-0.png',
			fullPage: true
		});
		await move.click();
		await expect(move).toBeFocused();
		expect(await move.boundingBox()).toEqual(beforeBox);
		await expect.poll(lyrics).toBe(authored);
		await page.getByRole('button', { name: 'Export to Genius', exact: true }).click();
		await expect(page.getByRole('textbox', { name: 'Genius output' })).toHaveValue(
			'[Verse]\n[Instrumental]\nMy new song'
		);
		await page.keyboard.press('Escape');
		await page
			.getByRole('navigation', { name: 'Workbench views' })
			.getByRole('button', { name: /Write/ })
			.click();
		await editor.focus();
		await page.keyboard.press('Control+z');
		await expect.poll(lyrics).toBe(authored);
		await exportOutput(page, 'Genius', genius);
		await editor.focus();
		await page.keyboard.press('Control+y');
		await expect.poll(lyrics).toBe(authored);
		await page.getByRole('button', { name: 'Export to Genius', exact: true }).click();
		await expect(page.getByRole('textbox', { name: 'Genius output' })).toHaveValue(
			'[Verse]\n[Instrumental]\nMy new song'
		);
		await page.keyboard.press('Escape');
		await expect.poll(lyrics).toBe(authored);
		await page.screenshot({
			path: '.audit/hillclimb/after-390-0.png',
			fullPage: true
		});
	});
});
