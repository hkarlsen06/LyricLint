import { docText, importPrimary } from './format-fixture.js';
import { expect, test, type Page } from '@playwright/test';

async function review(page: Page, mobile: boolean) {
	if (mobile)
		await page
			.getByRole('navigation', { name: 'Workbench views' })
			.getByRole('button', { name: /Review/ })
			.click();
}
async function openInstrumentalReview(page: Page) {
	const open = page.getByRole('button', { name: 'Review instrumental break', exact: true });
	if (!(await open.isVisible()))
		await page
			.getByRole('button', { name: 'Go to Check how long this instrumental break is.' })
			.click();
	await open.click();
}
test.describe('conversion gap replay 360', () => {
	test.use({
		hasTouch: true,
		isMobile: true,
		viewport: { width: 360, height: 900 },
		colorScheme: 'dark'
	});
	test('retained instruction exports the exact repeated header without changing source history', async ({
		page
	}) => {
		await page.goto('/workbench/');
		const source = '[Verse: Mira]\nKeep [every word](123456)\n\n[Chorus x2: Noor]\nStay beside me';
		await importPrimary(page, source);
		const plain = await docText(page);
		await review(page, true);
		const region = page.getByRole('region', { name: 'Retained details needing review' });
		await expect(region.getByRole('button', { name: 'Next detail' })).toHaveCount(0);
		const edit = region.getByRole('button', { name: 'Open Genius export' });
		await expect(edit).toBeVisible();
		await expect(region.locator('[aria-live="polite"]')).toContainText('[Chorus x2: Noor]');
		expect((await edit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		await edit.focus();
		await edit.press('Enter');
		const output = page.getByRole('textbox', { name: 'Genius output' });
		await expect(output).toHaveValue(source);
		await output.fill(source.replace('Chorus x2', 'Chorus'));
		expect(await docText(page)).toBe(plain);
		await page.keyboard.press('Escape');
		await edit.click();
		await expect(output).toHaveValue(source.replace('Chorus x2', 'Chorus'));
		await page.keyboard.press('Escape');
		await review(page, true);
		await expect(edit).toBeVisible();
	});
	test('names duration and recording replacement and requires fresh listening', async ({
		page
	}) => {
		await page.addInitScript(() =>
			Object.defineProperty(window, 'showOpenFilePicker', { value: undefined })
		);
		await page.goto('/workbench/');
		await importPrimary(page, '[Verse]\nFirst line\n\n[Chorus]\n#INSTRUMENTAL\n\nLast line');
		async function attach() {
			await page
				.getByRole('navigation', { name: 'Workbench views' })
				.getByRole('button', { name: 'Write', exact: true })
				.click();
			await page.getByRole('button', { name: /^(Add audio source|Change audio source)$/ }).click();
			const chooser = page.waitForEvent('filechooser');
			await page.getByRole('button', { name: 'Choose a file…' }).click();
			await (await chooser).setFiles('e2e/fixtures/silence-25s.wav');
			await expect(page.getByRole('dialog')).not.toBeVisible();
		}
		await attach();
		await review(page, true);
		const region = page.getByRole('region', { name: 'Retained details needing review' });
		await expect(region).toHaveCount(0);
		await openInstrumentalReview(page);
		await page.getByRole('combobox', { name: 'Between sections' }).click();
		await page.getByRole('option', { name: 'Verse → Chorus', exact: true }).click();
		await page.getByLabel('Starts at (seconds)').fill('2');
		await page.getByLabel('Ends at (seconds)').fill('26');
		await page.getByRole('checkbox', { name: /^I listened to this recording:/ }).check();
		await page.getByRole('button', { name: 'Preview instrumental interval', exact: true }).click();
		await expect(
			page.getByText(
				'The interval end exceeds the recording duration of 25 seconds. Choose an end inside this recording.',
				{ exact: true }
			)
		).toBeVisible();
		const before = await docText(page);
		await attach();
		await review(page, true);
		await expect(page.getByRole('region', { name: 'Conversion task' })).toContainText(
			'The recording changed.'
		);
		await expect(page.getByLabel('Starts at (seconds)')).toHaveCount(0);
		expect(await docText(page)).toBe(before);
		await page.getByRole('button', { name: 'Back to Review', exact: true }).click();
		await openInstrumentalReview(page);
		await expect(
			page.getByRole('checkbox', { name: /^I listened to this recording:/ })
		).not.toBeChecked();
	});
});
