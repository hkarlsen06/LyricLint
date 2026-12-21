import { expect, test, type Page } from '@playwright/test';

const song = '[Verse 1]\nI dont know the way\nHold on tight\n\n[Chorus]\nCarry me home';

const lyrics = (page: Page) => page.getByRole('textbox', { name: 'Lyrics editor', exact: true });
const title = (page: Page) => page.getByRole('textbox', { name: "'Scribe title", exact: true });
const openMenu = (page: Page) => page.getByRole('button', { name: "Open saved 'scribes" });

interface EditorState {
	doc: { toString(): string };
	selection: { main: { empty: boolean; anchor: number; head: number } };
}

/** The CodeMirror state itself: the DOM also draws the placeholder and fix previews. */
function state(
	page: Page
): Promise<{ text: string; collapsed: boolean; anchor: number; head: number } | null> {
	return page.evaluate(() => {
		interface ContentElement extends Element {
			cmView?: { view: { state: EditorState } };
			cmTile?: { view: { state: EditorState } };
		}
		const content = document.querySelector<ContentElement>('.cm-content');
		const editor = (content?.cmView ?? content?.cmTile)?.view.state;
		if (!editor) return null;
		const { empty, anchor, head } = editor.selection.main;
		return { text: editor.doc.toString(), collapsed: empty, anchor, head };
	});
}
const text = async (page: Page) => (await state(page))?.text ?? null;
const caret = async (page: Page) => (await state(page))?.head ?? null;
/** The editor for the showing draft has mounted, which is when an arrival is answered. */
const settled = (page: Page) =>
	expect(page.getByTestId('workspace')).toHaveAttribute('data-entrance-pending', 'false');

/** Typing reaches the lyrics, and adds to them instead of writing over a selection. */
async function expectTypingLands(page: Page): Promise<void> {
	await expect(lyrics(page)).toBeFocused();
	expect((await state(page))?.collapsed).toBe(true);
	const before = (await text(page)) ?? '';
	await page.keyboard.type('Q');
	await expect.poll(async () => (await text(page))?.length).toBe(before.length + 1);
	await page.keyboard.press('Backspace');
	await expect.poll(() => text(page)).toBe(before);
}

test.describe('a desktop pointer', () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test('the keyboard follows a load, a paste, New and the sample into the lyrics', async ({
		page
	}) => {
		await page.goto('/workbench/');
		await settled(page);
		await expect(lyrics(page)).toBeFocused();

		// The press removes its own tray. The panel selects the leading finding,
		// and the caret lands beside that selection, never over it.
		await page.evaluate((value) => navigator.clipboard.writeText(value), song);
		await page.getByRole('button', { name: 'Paste lyrics', exact: true }).click();
		await expect.poll(() => text(page)).toBe(song);
		await expectTypingLands(page);

		await page.getByRole('button', { name: "New 'scribe", exact: true }).click();
		await expect.poll(() => text(page)).toBe('');
		await settled(page);
		await expect(lyrics(page)).toBeFocused();

		await page.getByRole('button', { name: "Load a sample 'scribe", exact: true }).click();
		await expect.poll(async () => (await text(page))?.length).toBeGreaterThan(50);
		await expectTypingLands(page);
	});

	test('a reopened draft and a reload take the keyboard at the caret they kept', async ({
		page
	}) => {
		await page.goto('/workbench/');
		await settled(page);
		await lyrics(page).fill(song);
		await page.keyboard.press('Control+Home');
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('ArrowRight');
		const kept = await caret(page);
		expect(kept).toBe('[Verse 1]\nI '.length);
		await title(page).fill('First song');
		await title(page).press('Enter');
		await expect(page.getByRole('img', { name: /^Autosave status: Saved locally/ })).toBeAttached();

		await page.getByRole('button', { name: "New 'scribe", exact: true }).click();
		await expect.poll(() => text(page)).toBe('');
		await settled(page);
		await expect(lyrics(page)).toBeFocused();

		await openMenu(page).click();
		await page.locator('.draft-menu__row .list-row__action', { hasText: 'First song' }).click();
		await expect.poll(() => text(page)).toBe(song);
		await settled(page);
		expect(await caret(page)).toBe(kept);
		await expectTypingLands(page);

		await page.reload();
		await expect.poll(() => text(page)).toBe(song);
		await settled(page);
		expect(await caret(page)).toBe(kept);
		await expectTypingLands(page);
	});

	// Nothing loads, so nothing in the lyrics may move: the range is one the
	// user is holding, not one that came back with a draft.
	test('choosing the open draft again keeps the selection it was left with', async ({ page }) => {
		await page.goto('/workbench/');
		await settled(page);
		await lyrics(page).fill(song);
		await title(page).fill('First song');
		await title(page).press('Enter');
		await expect(page.getByRole('img', { name: /^Autosave status: Saved locally/ })).toBeAttached();
		await expect(lyrics(page)).toBeFocused();
		await page.keyboard.press('Control+Home');
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Shift+End');
		const line = { anchor: '[Verse 1]\n'.length, head: '[Verse 1]\nI dont know the way'.length };
		await expect.poll(() => state(page)).toMatchObject(line);

		await openMenu(page).click();
		await page.locator('.draft-menu__row .list-row__action', { hasText: 'First song' }).click();

		await expect(lyrics(page)).toBeFocused();
		expect(await state(page)).toMatchObject({ ...line, text: song });
	});

	test('one key returns to the lyrics, and New and Open have a chord each', async ({ page }) => {
		await page.goto('/workbench/');
		await settled(page);
		await lyrics(page).fill(song);
		await page.keyboard.press('Control+Home');
		await page.keyboard.press('ArrowDown');

		for (const leave of [
			() => page.getByRole('tab', { name: /Review/ }).focus(),
			() => title(page).focus(),
			() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()),
			() => page.getByRole('button', { name: 'Compare', exact: true }).focus()
		]) {
			await leave();
			await expect(lyrics(page)).not.toBeFocused();
			await page.keyboard.press('F6');
			await expectTypingLands(page);
		}
		await page.getByRole('tab', { name: /Review/ }).focus();
		await page.keyboard.press('Control+Alt+e');
		await expectTypingLands(page);

		await title(page).fill('Kept song');
		await title(page).press('Enter');
		await expect(page.getByRole('img', { name: /^Autosave status: Saved locally/ })).toBeAttached();

		await page.keyboard.press('Control+Alt+n');
		await expect.poll(() => text(page)).toBe('');
		await settled(page);
		await expect(lyrics(page)).toBeFocused();

		await page.keyboard.press('Control+Alt+o');
		await expect(openMenu(page)).toHaveAttribute('aria-expanded', 'true');
		const row = page.locator('.draft-menu__row .list-row__action', { hasText: 'Kept song' });
		await expect(row).toBeFocused();
		await page.keyboard.press('Enter');
		await expect.poll(() => text(page)).toBe(song);
		await settled(page);
		await expectTypingLands(page);
	});

	test('answering the format question hands the keyboard to the lyrics', async ({ page }) => {
		await page.goto('/workbench/');
		await settled(page);
		await page
			.getByRole('group', { name: 'Where will these lyrics go?' })
			.getByRole('button', { name: 'Musixmatch', exact: true })
			.click();
		await expect(page.getByText('Writing for Musixmatch', { exact: true })).toBeVisible();
		await settled(page);
		await expectTypingLands(page);
	});

	// The press is still on its button or its row, so that control keeps the focus
	// through the load it causes.
	test('the format switch and a delete from the menu keep their own focus', async ({ page }) => {
		await page.goto('/workbench/');
		await settled(page);
		await lyrics(page).fill(song);
		await title(page).fill('Doomed song');
		await title(page).press('Enter');
		await expect(page.getByRole('img', { name: /^Autosave status: Saved locally/ })).toBeAttached();
		await page.getByRole('button', { name: "New 'scribe", exact: true }).click();
		await expect.poll(() => text(page)).toBe('');
		await settled(page);

		await page.getByRole('button', { name: 'Switch to Musixmatch' }).click();
		await expect(page.getByText('Writing for Musixmatch', { exact: true })).toBeVisible();
		await settled(page);
		await expect(page.getByRole('button', { name: 'Switch to Genius' })).toBeFocused();

		await lyrics(page).fill('A second song');
		await title(page).fill('Surviving song');
		await title(page).press('Enter');
		await expect(page.getByRole('img', { name: /^Autosave status: Saved locally/ })).toBeAttached();

		await openMenu(page).click();
		const current = page.locator('.draft-menu__row.current');
		await current.getByRole('button', { name: /^Actions for/ }).click();
		await current.getByRole('button', { name: /^Delete/ }).click();
		await current.getByRole('button', { name: /^Delete/ }).click();
		await expect.poll(() => text(page)).toBe(song);
		await settled(page);
		await expect(lyrics(page)).not.toBeFocused();
		await expect(openMenu(page)).toHaveAttribute('aria-expanded', 'true');
	});
});

// Focus on a touch screen raises the keyboard, and none of these presses asked
// to type.
test.describe('a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('no arrival takes the keyboard', async ({ page }) => {
		await page.goto('/workbench/');
		await settled(page);
		await expect(lyrics(page)).not.toBeFocused();

		await page.evaluate((value) => navigator.clipboard.writeText(value), song);
		await page.getByRole('button', { name: 'Paste lyrics', exact: true }).tap();
		await expect.poll(() => text(page)).toBe(song);
		await expect(lyrics(page)).not.toBeFocused();
		await expect(page.getByRole('img', { name: /^Autosave status: Saved locally/ })).toBeAttached();

		await page.getByRole('button', { name: 'Document', exact: true }).tap();
		await page.getByRole('button', { name: "New 'scribe", exact: true }).tap();
		await expect.poll(() => text(page)).toBe('');
		await settled(page);
		await expect(lyrics(page)).not.toBeFocused();

		await page.getByRole('button', { name: "Load a sample 'scribe", exact: true }).tap();
		await expect.poll(async () => (await text(page))?.length).toBeGreaterThan(50);
		await expect(lyrics(page)).not.toBeFocused();

		await openMenu(page).tap();
		await page.locator('.draft-menu__row:not(.current) .list-row__action').first().tap();
		await expect.poll(() => text(page)).toBe(song);
		await settled(page);
		await expect(lyrics(page)).not.toBeFocused();

		await page.reload();
		await expect.poll(() => text(page)).toBe(song);
		await settled(page);
		await expect(lyrics(page)).not.toBeFocused();
	});
});
