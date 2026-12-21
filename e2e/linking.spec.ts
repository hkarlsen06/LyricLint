import { expect, test, type Locator, type Page } from '@playwright/test';

// These cases exercise editing and history; normal-motion startup stays covered
// by the desktop integration and CSP cases in lyriclint.spec.ts.
test.use({ reducedMotion: 'reduce' });

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const editor = (page: Page) => page.getByRole('textbox', { name: 'Lyrics editor' });
const linkingTab = (page: Page) => page.getByRole('tab', { name: 'Linking', exact: true });
const reviewTab = (page: Page) => page.getByRole('tab', { name: /^Review/u });
const linkingPanel = (page: Page) => page.getByRole('tabpanel', { name: 'Linking', exact: true });
/** The link icon the editor draws on every linked section's header. */
const linkIcons = (page: Page) => editor(page).locator('.ll-section-link-marker');
const toolbarUndo = (page: Page) =>
	page.locator('.document-toolbar').getByRole('button', { name: 'Undo', exact: true });
const original =
	'[Chorus 1]\nHold on tight\nCarry me home\n\n[Verse]\nWalk with me\n\n[Chorus 2]\nHold on tighht\nCarry me home (Oh)';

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

async function openWorkspace(page: Page, text: string): Promise<void> {
	await page.goto('/workbench/');
	await expect(editor(page)).toBeVisible();
	await editor(page).fill(text);
	await expectLyrics(page, text);
	// The fixture is a previous edit, not part of the linking action being undone.
	// Advance Date past CodeMirror's 500ms history window without delaying or
	// replacing the browser timers and animation frames the interaction needs.
	await page.clock.setFixedTime(await page.evaluate(() => Date.now() + 600));
}

type EditorState = {
	selection: { main: { from: number } };
	doc: { lineAt(pos: number): { number: number } };
};
type EditorView = {
	state: EditorState;
	dispatch(spec: { selection: { anchor: number } }): void;
};

/** The 1-based line the caret is on, read from the document, not the screen. */
async function caretLine(page: Page): Promise<number | undefined> {
	return page.evaluate(() => {
		type Handle = { view: EditorView };
		const content = document.querySelector<HTMLElement & { cmView?: Handle; cmTile?: Handle }>(
			'.cm-content'
		);
		const state = (content?.cmView ?? content?.cmTile)?.view.state;
		return state?.doc.lineAt(state.selection.main.from).number;
	});
}

/** Moves the caret without asking for focus, so it also works under a modal. */
async function moveCaret(page: Page, at: number): Promise<void> {
	await page.evaluate((anchor) => {
		type Handle = { view: EditorView };
		const content = document.querySelector<HTMLElement & { cmView?: Handle; cmTile?: Handle }>(
			'.cm-content'
		);
		(content?.cmView ?? content?.cmTile)?.view.dispatch({ selection: { anchor } });
	}, at);
}

async function placeCaret(page: Page, at: number): Promise<void> {
	await editor(page).focus();
	await moveCaret(page, at);
}

/**
 * The link review: a modal dialog over the editor. Its host is loaded on first
 * use, so every case waits for the dialog before acting on it.
 */
async function openReview(page: Page, opener: Locator): Promise<Locator> {
	await opener.click();
	const review = page.getByRole('dialog');
	await expect(review).toBeVisible();
	return review;
}

test('Linking keeps lyrics intact, changes only the chosen line, and stays on the chosen section', async ({
	page
}) => {
	await openWorkspace(page, original);
	await linkingTab(page).click();
	const panel = linkingPanel(page);
	// A set that differs is read before it is linked: it gets no one-press Link.
	await expect(panel.getByText('2 choruses, 2 lines differ', { exact: true })).toBeVisible();
	await expect(panel.getByRole('button', { name: 'Link Chorus 1 & 2', exact: true })).toHaveCount(
		0
	);
	const review = await openReview(
		page,
		panel.getByRole('button', { name: 'Review and link Chorus 1 & 2', exact: true })
	);
	await expect(review.getByRole('heading', { level: 2 })).toHaveText('Link 2 choruses');
	// Both copies start ticked and either can be left out: neither is the fixed one.
	for (const name of [/^Chorus 1/u, /^Chorus 2/u]) {
		await expect(review.getByRole('checkbox', { name })).toBeChecked();
		await expect(review.getByRole('checkbox', { name })).toBeEnabled();
	}
	// Every differing line is on screen with each wording, and none is chosen:
	// nothing to expand and no approach to pick before linking.
	await expect(review.locator('.line--differs')).toHaveCount(2);
	await expect(review.locator('[data-use]')).toHaveCount(4);
	await expect(review.locator('[data-use][aria-pressed="true"]')).toHaveCount(0);
	await expect(review.getByRole('radio')).toHaveCount(0);
	await expect(review.locator('.link-review__summary')).toHaveText(
		'2 lines differ, none changing.'
	);
	await expect(review.getByRole('button', { name: 'Link 2 choruses', exact: true })).toBeFocused();
	// Nothing is written until that button is pressed.
	await expectLyrics(page, original);
	await expect(linkIcons(page)).toHaveCount(0);
	await page.keyboard.press('Enter');
	await expect(review).toBeHidden();
	await expectLyrics(page, original);
	await expect(linkIcons(page)).toHaveCount(2);
	await expect(
		panel.getByText('Linked: 2 choruses, 2 lines differ', { exact: true })
	).toBeVisible();
	// No lyric changed, so Linking has nothing to offer taking back.
	await expect(panel.getByRole('group', { name: 'Last link change' })).toHaveCount(0);

	await openReview(page, panel.getByRole('button', { name: 'Manage Chorus 1 & 2', exact: true }));
	await expect(review.getByRole('heading', { level: 2 })).toHaveText('Linked choruses');
	// With nothing pending the only action is to leave.
	await expect(review.getByRole('button', { name: 'Done', exact: true })).toBeFocused();
	await expect(review.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
	await expect(review.locator('.line--differs')).toHaveCount(2);
	await review
		.getByRole('button', { name: 'Use Chorus 1 wording for line 1', exact: true })
		.click();
	await expect(
		review.getByRole('button', { name: 'Using Chorus 1 wording for line 1', exact: true })
	).toHaveAttribute('aria-pressed', 'true');

	// Only an explicit request retargets the review: a caret landing in the
	// other chorus leaves the pending decision where it is.
	await moveCaret(page, original.length);
	await expect(review.getByRole('heading', { level: 2 })).toHaveText('Linked choruses');
	await expect(review.getByRole('deletion')).toHaveText('tighht');
	await expect(review.getByRole('insertion')).toHaveText('tight');
	await expect(review.locator('.link-review__summary')).toHaveText(
		'1 line will change. 1 stays as written.'
	);
	await expectLyrics(page, original);
	await review.getByRole('button', { name: 'Change 1 line', exact: true }).click();
	await expect(review).toBeHidden();
	await expectLyrics(page, original.replace('tighht', 'tight'));
	await toolbarUndo(page).click();
	await expectLyrics(page, original);
	// The link was its own earlier step, so it stands.
	await expect(linkIcons(page)).toHaveCount(2);

	// The lock controls section-only editing without leaving the current tool,
	// and neither it nor a hover opens the review.
	await reviewTab(page).click();
	const icon = linkIcons(page).last();
	const locks = editor(page).locator('.ll-section-local-toggle');
	await icon.hover();
	await expect(reviewTab(page)).toHaveAttribute('aria-selected', 'true');
	await locks.last().focus();
	await locks.last().press('Enter');
	await expect(locks.last()).toHaveAttribute('aria-pressed', 'true');
	await expect(reviewTab(page)).toHaveAttribute('aria-selected', 'true');
	await locks.last().press(' ');
	await expect(locks.last()).toHaveAttribute('aria-pressed', 'false');
	await expectLyrics(page, original);
	await expect(review).toHaveCount(0);

	// A header's link icon opens the review for that section, wherever the caret
	// is: the second chorus is the one its own mode switch names and acts on.
	await placeCaret(page, original.indexOf('Hold on tight'));
	await openReview(page, icon);
	await expect(review.getByRole('heading', { level: 2 })).toHaveText('Linked choruses');
	const sectionOnly = review.getByRole('switch', { name: 'Edit Chorus 2 only', exact: true });
	await expect(sectionOnly).toHaveAttribute('aria-checked', 'false');
	await sectionOnly.click();
	await expect(sectionOnly).toHaveAttribute('aria-checked', 'true');
	await expect(locks.last()).toHaveAttribute('aria-pressed', 'true');
	await expect(locks.first()).toHaveAttribute('aria-pressed', 'false');
	await review.getByRole('button', { name: 'Done', exact: true }).click();
	await expect(review).toBeHidden();
	await expectLyrics(page, original);
});

test('Linking can bring every copy to a later section’s wording and undo all replacements together', async ({
	page
}) => {
	const lyrics = `${original}\n\n[Chorus 3]\nHold on tight\nCarry me home (Yeah)`;
	await openWorkspace(page, lyrics);
	await linkingTab(page).click();
	const review = await openReview(
		page,
		linkingPanel(page).getByRole('button', {
			name: 'Review and link Chorus 1, 2 & 3',
			exact: true
		})
	);
	await expect(review.getByRole('heading', { level: 2 })).toHaveText('Link 3 choruses');
	await expect(review.getByRole('radio')).toHaveCount(0);
	// Identical copies are one wording, so one typo among three choruses is two
	// rows to choose between, and the third chorus's ad-lib is a wording of its own.
	await expect(review.locator('.line--differs')).toHaveCount(2);
	await expect(review.locator('[data-use]')).toHaveCount(5);
	await review
		.getByRole('button', { name: 'Use Chorus 1 & 3 wording for line 1', exact: true })
		.click();
	await review
		.getByRole('button', { name: 'Use Chorus 3 wording for line 2', exact: true })
		.click();
	await expect(review.getByRole('deletion')).toHaveText(['tighht', 'Oh']);
	await expect(review.locator('.link-review__summary')).toHaveText(
		'All 2 differing lines will change.'
	);
	await expectLyrics(page, lyrics);
	await expect(linkIcons(page)).toHaveCount(0);
	await review.getByRole('button', { name: 'Change 2 lines and link', exact: true }).click();
	await expect(review).toBeHidden();
	await expectLyrics(
		page,
		lyrics
			.replace('Carry me home\n', 'Carry me home (Yeah)\n')
			.replace('tighht', 'tight')
			.replace('(Oh)', '(Yeah)')
	);
	await expect(linkIcons(page)).toHaveCount(3);
	// One press was one step: a single undo takes back every line and the link.
	await editor(page).press(`${mod}+z`);
	await expectLyrics(page, lyrics);
	await expect(linkIcons(page)).toHaveCount(0);
});

test('The link review opens over the lyrics without changing tools, and closing returns to its opener', async ({
	page
}) => {
	await openWorkspace(page, original);
	await linkingTab(page).click();
	const panel = linkingPanel(page);
	const review = page.getByRole('dialog');
	const fromOverview = panel.getByRole('button', {
		name: 'Review and link Chorus 1 & 2',
		exact: true
	});
	// Escape and the dialog's own control both hand focus back to the opener.
	for (const close of [
		() => page.keyboard.press('Escape'),
		() => review.getByRole('button', { name: 'Close', exact: true }).click()
	]) {
		await openReview(page, fromOverview);
		expect(await review.evaluate((element) => element.matches('dialog:modal'))).toBe(true);
		// The overview it was asked from is still there behind it.
		await expect(linkingTab(page)).toHaveAttribute('aria-selected', 'true');
		await expect(panel.locator('[data-linking-heading]')).toBeVisible();
		await close();
		await expect(review).toBeHidden();
		await expect(fromOverview).toBeFocused();
	}
	// A press outside dismisses it too.
	await openReview(page, fromOverview);
	await page.mouse.click(8, 8);
	await expect(review).toBeHidden();
	await expectLyrics(page, original);
	await expect(linkIcons(page)).toHaveCount(0);

	// The primary button holds the focus on open, so Enter links as written.
	await openReview(page, fromOverview);
	await page.keyboard.press('Enter');
	await expect(review).toBeHidden();
	await expect(linkIcons(page)).toHaveCount(2);

	// From a header's link icon, with another tool showing: the dock stays put.
	await reviewTab(page).click();
	const icon = linkIcons(page).last();
	await openReview(page, icon);
	await expect(review.getByRole('heading', { level: 2 })).toHaveText('Linked choruses');
	await expect(reviewTab(page)).toHaveAttribute('aria-selected', 'true');
	await expect(linkingTab(page)).toHaveAttribute('aria-selected', 'false');
	await page.keyboard.press('Escape');
	await expect(review).toBeHidden();
	await expect(icon).toBeFocused();
	await expect(reviewTab(page)).toHaveAttribute('aria-selected', 'true');
	await expectLyrics(page, original);
});

// A real press: the mousedown that follows the closing pointerdown must not leave focus on <body>.
test('A press outside the link review returns focus to its opener', async ({ page }) => {
	await openWorkspace(page, original);
	await linkingTab(page).click();
	const opener = linkingPanel(page).getByRole('button', {
		name: 'Review and link Chorus 1 & 2',
		exact: true
	});
	const review = await openReview(page, opener);
	await page.mouse.click(8, 8);
	await expect(review).toBeHidden();
	await expect(opener).toBeFocused();
});

test('A review that changes lyrics leaves the changed line and an Undo in Linking', async ({
	page
}) => {
	await openWorkspace(page, original);
	await linkingTab(page).click();
	const panel = linkingPanel(page);
	const outcome = panel.getByRole('group', { name: 'Last link change' });
	const reviewAndLink = panel.getByRole('button', {
		name: 'Review and link Chorus 1 & 2',
		exact: true
	});
	await expect(outcome).toHaveCount(0);
	const review = await openReview(page, reviewAndLink);
	await review
		.getByRole('button', { name: 'Use Chorus 1 wording for line 1', exact: true })
		.click();
	// The button names the whole press: the correction and the link.
	await review.getByRole('button', { name: 'Change 1 line and link', exact: true }).click();
	await expect(review).toBeHidden();
	// Only the chosen line changed; the other difference is kept as written.
	await expectLyrics(page, original.replace('tighht', 'tight'));
	await expect(linkIcons(page)).toHaveCount(2);

	await expect(
		outcome.getByText('Linked 2 choruses. Changed 1 line.', { exact: true })
	).toBeVisible();
	// The toast says the same sentence and offers the same way back.
	await expect(
		page
			.getByRole('group', { name: 'Notification' })
			.filter({ hasText: 'Linked 2 choruses. Changed 1 line.' })
			.getByRole('button', { name: 'Undo', exact: true })
	).toBeVisible();
	await outcome.getByRole('button', { name: 'Show changed line 9', exact: true }).click();
	await expect.poll(() => caretLine(page)).toBe(9);

	await outcome.getByRole('button', { name: 'Undo', exact: true }).click();
	await expectLyrics(page, original);
	await expect(linkIcons(page)).toHaveCount(0);
	await expect(outcome).toHaveCount(0);
	await expect(reviewAndLink).toBeVisible();
});

const passageSong = [
	'[Intro]',
	'Hver sommer drar hun alltid til Italia',
	'Vin-vin-vin, i et badekar, ri-ri',
	'Lever livet hver dag',
	'',
	'[Chorus 1]',
	'Hver sommer drar hun alltid til Italia',
	'På vingård, drikker vin i et badekar',
	'Lever livet hver dag',
	'',
	'[Chorus 2]',
	'Hver sommer drar hun alltid til Italia',
	'På vingård, drikker vin i et badekar',
	'Lever livet hver dag',
	'',
	'[Outro]',
	'Hver sommer drar hun alltid til Italia',
	'Vin-vin-vin, i et badekar, ri-ri',
	'Lever livet hver dag (Oh)'
].join('\n');

test('Passage scope identifies real recipients and reconnects an explicitly local matching word', async ({
	page
}) => {
	await openWorkspace(page, passageSong);
	await linkingTab(page).click();
	const panel = linkingPanel(page);
	const review = page.getByRole('dialog');
	// The two choruses are identical, so one press links them with nothing to
	// read first. The intro and outro only share lines with them: named beside
	// the set, never offered as members of it.
	await expect(panel.getByText('2 choruses, identical', { exact: true })).toBeVisible();
	await expect(panel.getByText('Also similar: Intro, Outro', { exact: true })).toBeVisible();
	await panel.getByRole('button', { name: 'Link Chorus 1 & 2', exact: true }).click();
	await expect(panel.getByText('Linked: 2 choruses, all match', { exact: true })).toBeVisible();
	await expect(review).toHaveCount(0);
	await expectLyrics(page, passageSong);

	// Adding the similar sections is a choice made in the review.
	await openReview(page, panel.getByRole('button', { name: 'Manage Chorus 1 & 2', exact: true }));
	for (const name of [/^Intro/u, /^Outro/u]) {
		await expect(review.getByRole('checkbox', { name })).not.toBeChecked();
		await review.getByRole('checkbox', { name }).check();
	}
	await review.getByRole('button', { name: 'Add Intro & Outro', exact: true }).click();
	await expect(review).toBeHidden();
	await expectLyrics(page, passageSong);
	await expect(linkIcons(page)).toHaveCount(4);
	await expect(
		panel.getByText('Linked: 4 sections, 2 lines differ', { exact: true })
	).toBeVisible();
	await expect(panel.getByRole('region', { name: 'Available to link' })).toHaveCount(0);

	const manageAll = panel.getByRole('button', {
		name: 'Manage Intro, Chorus 1, Chorus 2 & Outro',
		exact: true
	});
	await openReview(page, manageAll);
	await expect(
		review.getByRole('button', { name: 'Link matching lyrics again', exact: true })
	).toHaveCount(0);
	await review.getByRole('button', { name: 'Done', exact: true }).click();
	await expect(review).toBeHidden();

	const chorusAt = passageSong.indexOf('drikker') + 3;
	await placeCaret(page, chorusAt);
	await expect(
		editor(page).locator('.ll-section-link-status').filter({ hasText: 'Also edits Chorus 2' })
	).toHaveCount(1);
	await editor(page).press('x');
	await expectLyrics(page, passageSong.replaceAll('drikker', 'drixkker'));
	await toolbarUndo(page).click();
	await expectLyrics(page, passageSong);

	const suffix = passageSong.indexOf('badekar') + 'badekar'.length;
	await placeCaret(page, suffix);
	const intro = linkIcons(page).first();
	await expect(intro).toHaveAttribute(
		'aria-label',
		/Typing also edits Chorus 1, Chorus 2, and Outro/u
	);
	await expect(intro).toHaveAttribute('aria-label', /Delete: Also edits Outro/u);
	await editor(page).press(`${mod}+Shift+L`);
	await editor(page).press('Backspace');
	await editor(page).press('r');
	await expectLyrics(page, passageSong);
	await editor(page).press(`${mod}+Shift+L`);
	await openReview(page, manageAll);
	await review.getByRole('button', { name: 'Link matching lyrics again', exact: true }).click();
	await expect(
		review.getByRole('region', { name: 'Lyrics to link again', exact: true })
	).toContainText('badekar');
	await review.getByRole('button', { name: 'Link these lyrics again', exact: true }).click();
	await expectLyrics(page, passageSong);
	// Linked again, the offer has nothing left to name and stands down.
	await expect(
		review.getByRole('button', { name: 'Link matching lyrics again', exact: true })
	).toHaveCount(0);
	await review.getByRole('button', { name: 'Done', exact: true }).click();
	await expect(review).toBeHidden();
	await placeCaret(page, suffix);
	await editor(page).press('s');
	await expectLyrics(page, passageSong.replaceAll('badekar', 'badekars'));
});

test('A linked edit says what it changed elsewhere, can be kept in one section, and its marks clear on copy', async ({
	page
}) => {
	const song = [1, 2, 3]
		.map((number) => `[Chorus ${number}]\nHold on tight\nCarry me home`)
		.join('\n\n[Verse]\nWalk with me\n\n');
	await openWorkspace(page, song);
	await linkingTab(page).click();
	await linkingPanel(page)
		.getByRole('button', { name: 'Link Chorus 1, 2 & 3', exact: true })
		.click();
	await expect(linkIcons(page)).toHaveCount(3);
	await page.clock.setFixedTime(await page.evaluate(() => Date.now() + 600));

	const receipt = page.locator('.ll-linked-receipt').filter({ visible: true });
	const marks = page.locator('.cm-lineNumbers .ll-linked-change');
	await placeCaret(page, song.indexOf('Carry me home') + 'Carry me home'.length);
	await editor(page).pressSequentially(' (Yeah)');
	await expectLyrics(page, song.replaceAll('Carry me home', 'Carry me home (Yeah)'));
	// One sentence for the whole run, beside the line, and the lyrics keep the caret.
	await expect(receipt).toHaveCount(1);
	await expect(receipt.locator('.ll-linked-receipt__text')).toHaveText(
		'Also changed Chorus 2 and Chorus 3'
	);
	await expect(editor(page)).toBeFocused();
	await expect(marks).toHaveText(['10', '17']);

	// The opposite is one key away, and one undo step.
	await editor(page).press('Control+Alt+h');
	await expectLyrics(page, song.replace('Carry me home', 'Carry me home (Yeah)'));
	await expect(receipt.locator('.ll-linked-receipt__text')).toHaveText('Kept only in Chorus 1');
	await expect(marks).toHaveCount(0);
	await toolbarUndo(page).click();
	await expectLyrics(page, song.replaceAll('Carry me home', 'Carry me home (Yeah)'));
	await expect(marks).toHaveText(['10', '17']);

	// Pressing a marked line's number clears that mark and leaves the lyrics alone.
	await marks.first().hover();
	await expect(page.getByText('Changed by your edit in a linked section')).toBeVisible();
	await marks.first().click();
	await expect(marks).toHaveText(['17']);
	await expectLyrics(page, song.replaceAll('Carry me home', 'Carry me home (Yeah)'));

	// The marks outlast the receipt, until the lyrics are copied.
	await placeCaret(page, song.indexOf('Walk with me'));
	await editor(page).press('x');
	await expect(receipt).toHaveCount(0);
	await expect(marks).toHaveText(['17']);
	await page.getByRole('button', { name: 'Copy lyrics', exact: true }).click();
	await expect(marks).toHaveCount(0);
});
