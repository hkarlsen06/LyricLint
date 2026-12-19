import { expect, test, type Page } from '@playwright/test';
import { enableMusixmatchTools } from './format-fixture.js';

// These cases exercise editing and history, not the animated startup.
test.use({ reducedMotion: 'reduce' });

const editor = (page: Page) => page.getByRole('textbox', { name: 'Lyrics editor' });
const linkingPanel = (page: Page) => page.getByRole('tabpanel', { name: 'Linking', exact: true });
const tab = (page: Page, name: string | RegExp) => page.getByRole('tab', { name, exact: true });
/** The rule the editor draws above the `nth` tagged section. */
const rule = (page: Page, nth: number) =>
	editor(page).locator('.ll-conversion-section-row').nth(nth);
/** The rules of linked sections. The one holding the caret states its scope in place of `Linked`. */
const linkedRules = (page: Page) =>
	editor(page).locator('.ll-conversion-section-row[data-link="linked"]');

const CHORUS = 'Hold on tight\nCarry me home';
const VERSE = 'Radio is playing\nHands are warm';
/** Chorus, verse, a chorus sung a little differently, the same verse, the chorus. */
const SONG = [CHORUS, VERSE, 'Hold on tight\nCarry me home again', VERSE, CHORUS].join('\n\n');
const SAME = [CHORUS, VERSE, CHORUS, VERSE, CHORUS].join('\n\n');

type View = {
	state: { doc: { toString(): string } };
	dispatch(spec: { selection: { anchor: number } }): void;
	focus(): void;
};

async function lyrics(page: Page): Promise<string | undefined> {
	return page.evaluate(() => {
		type Handle = { view: { state: { doc: { toString(): string } } } };
		const content = document.querySelector<HTMLElement & { cmView?: Handle; cmTile?: Handle }>(
			'.cm-content'
		);
		return (content?.cmView ?? content?.cmTile)?.view.state.doc.toString();
	});
}

/** Puts the caret after the `nth` occurrence of `word` and types. */
async function typeAfter(page: Page, word: string, nth: number, text: string): Promise<void> {
	await page.evaluate(
		({ word, nth }) => {
			type Handle = { view: View };
			const content = document.querySelector<HTMLElement & { cmView?: Handle; cmTile?: Handle }>(
				'.cm-content'
			);
			const view = (content?.cmView ?? content?.cmTile)!.view;
			let at = -1;
			for (let index = 0; index <= nth; index++)
				at = view.state.doc.toString().indexOf(word, at + 1);
			view.dispatch({ selection: { anchor: at + word.length } });
			view.focus();
		},
		{ word, nth }
	);
	await page.keyboard.type(text);
}

async function musixmatchDraft(page: Page, text: string): Promise<void> {
	await page.goto('/workbench/');
	await enableMusixmatchTools(page);
	await page.getByRole('button', { name: "New 'scribe", exact: true }).click();
	await page.getByRole('button', { name: 'Lyric format: Musixmatch' }).click();
	await editor(page).fill(text);
	await expect.poll(() => lyrics(page)).toBe(text);
	// The fixture is a previous edit, not part of the actions being undone.
	await page.clock.setFixedTime(await page.evaluate(() => Date.now() + 600));
}

async function tagStanza(page: Page, line: number, label: string): Promise<void> {
	await page
		.getByRole('combobox', { name: `Tag for the stanza on line ${line}`, exact: true })
		.click();
	await page.getByRole('option', { name: label, exact: true }).click();
}

test('a Musixmatch draft finds its repeats, links them from a section rule, and a link ends at its stanza', async ({
	page
}) => {
	await musixmatchDraft(page, SONG);
	const panel = linkingPanel(page);

	// An untagged draft says what is missing in the Song tab's own words and
	// takes the writer there.
	await tab(page, 'Linking').click();
	await expect(panel.getByText(/No stanza has a tag yet/u)).toBeVisible();
	await expect(panel.getByText(/section boundaries/iu)).toHaveCount(0);
	const untagged = panel.getByRole('region', { name: 'Repeats without a tag' });
	await expect(untagged.getByRole('listitem')).toHaveText([
		'Lines 1, 7 and 13 repeat each other',
		'Lines 4 and 10 repeat each other'
	]);
	await panel.getByRole('button', { name: 'Tag sections in Song', exact: true }).click();
	await expect(page.getByRole('tabpanel', { name: 'Song', exact: true })).toBeVisible();
	await tagStanza(page, 1, 'Chorus');

	// One tag is enough for the repeats to be found, and each takes its tag in a press.
	await tab(page, 'Linking').click();
	await expect(untagged.getByRole('listitem')).toHaveCount(3);
	await untagged.getByRole('button', { name: 'Tag the stanza on line 13 as Chorus' }).click();
	await untagged.getByRole('button', { name: 'Tag the stanza on line 7 as Chorus' }).click();
	await expect(
		panel.getByRole('list', { name: 'Sections to link' }).getByRole('listitem')
	).toHaveText([/^Chorus 1\s*Line 1$/u, /^Chorus 2\s*Line 7$/u, /^Chorus 3\s*Line 13$/u]);
	await expect(panel.getByText('3 choruses, 1 line differs')).toBeVisible();
	await expect(panel.getByRole('checkbox')).toHaveCount(0);
	await expect.poll(() => lyrics(page)).toBe(SONG);

	// The rule above a section with a copy offers the link, and its review
	// changes the chosen line and links in one undoable press.
	await expect(linkedRules(page)).toHaveCount(0);
	await rule(page, 1).getByRole('button', { name: 'Link repeats of Chorus 2' }).click();
	const review = page.getByRole('dialog');
	await expect(review.getByRole('checkbox')).toHaveCount(3);
	await review.getByRole('button', { name: 'Use Chorus 1 & 3 wording for line 2' }).click();
	await review.getByRole('button', { name: 'Change 1 line and link', exact: true }).click();
	await expect(review).toBeHidden();
	await expect.poll(() => lyrics(page)).toBe(SAME);
	await expect(linkedRules(page)).toHaveCount(3);
	// The caret rests in the last chorus, whose rule says where a key would land.
	await expect(editor(page).getByText('Linked', { exact: true })).toHaveCount(2);
	await expect(rule(page, 2).getByText('Also edits Chorus 1 and Chorus 2')).toBeVisible();
	await expect(panel.getByText('Linked: 3 choruses, all match')).toBeVisible();
	await expect(
		panel.getByRole('group', { name: 'Last link change' }).getByRole('button', {
			name: 'Show changed line 8'
		})
	).toBeVisible();

	// A correction in one chorus reaches the others. The untagged verse under a
	// linked chorus belongs to no section, so its twin is left alone.
	await typeAfter(page, 'tight', 0, 'er');
	await expect.poll(() => lyrics(page)).toBe(SAME.replaceAll('tight', 'tighter'));
	await typeAfter(page, 'Radio', 0, 's');
	await expect.poll(async () => (await lyrics(page))!.match(/Radios is playing/gu)?.length).toBe(1);
	await expect.poll(async () => (await lyrics(page))!.match(/Radio is playing/gu)?.length).toBe(1);

	// Edit this section only, from the rule, reachable by keyboard.
	const mode = rule(page, 1).getByRole('button', { name: 'Edit this section only' });
	await mode.focus();
	await page.keyboard.press('Enter');
	await expect(mode).toHaveAttribute('aria-pressed', 'true');
	await expect(mode).toBeFocused();
	await expect(rule(page, 1).getByText('Editing this section only')).toBeVisible();
	await typeAfter(page, 'Carry', 1, '!');
	await expect.poll(async () => (await lyrics(page))!.match(/Carry!/gu)?.length).toBe(1);
	await mode.click();
	await expect(mode).toHaveAttribute('aria-pressed', 'false');

	// The same rule manages the link: untick a section to unlink it.
	await rule(page, 1)
		.getByRole('button', { name: /^Manage linking for Chorus 2/u })
		.click();
	await expect(review.getByRole('switch', { name: 'Edit Chorus 2 only' })).toBeVisible();
	await review.getByRole('checkbox', { name: /Chorus 2/u }).uncheck();
	await review.getByRole('button', { name: 'Unlink Chorus 2', exact: true }).click();
	await expect(review).toBeHidden();
	await expect(linkedRules(page)).toHaveCount(2);
	await expect(panel.getByRole('button', { name: 'Add Chorus 2', exact: true })).toBeVisible();

	// Review suggests the link the panel offers.
	await tab(page, /^Review/u).click();
	const suggestion = page.getByRole('region', { name: 'Retained details needing review' });
	// The message is drawn twice: once to hold the height, once to be read.
	await expect(suggestion.locator('p[aria-live="polite"]')).toContainText(
		'Chorus 2 repeats Chorus 1 & 3'
	);
	await suggestion.getByRole('button', { name: 'Review and add', exact: true }).click();
	await review.getByRole('button', { name: 'Add Chorus 2', exact: true }).click();
	await expect(linkedRules(page)).toHaveCount(3);
});

const LONG_CHORUS = [
	'Hold on to the light',
	'Carry me home through the afterglow',
	'Never let me go',
	'We were young and we were restless',
	'Running down the open road',
	'Every window turning gold',
	'Say you will remember',
	'How the summer felt that night',
	'All the voices in the hallway',
	'Calling out your name',
	'Nothing ever stays the same',
	'Pulling me back to the shore'
].join('\n');
/** Choruses long enough that a caret deep in one has scrolled its rule away. */
const LONG = [LONG_CHORUS, VERSE, LONG_CHORUS, VERSE, LONG_CHORUS].join('\n\n');

/** Puts the caret after the `nth` occurrence of `word`, with that line `inset` px below the top of the lyrics. */
async function caretAfter(page: Page, word: string, nth: number, inset: number): Promise<void> {
	await page.evaluate(
		({ word, nth, inset }) => {
			type Handle = {
				view: View & {
					lineBlockAt(position: number): { top: number };
					scrollDOM: HTMLElement;
				};
			};
			const content = document.querySelector<HTMLElement & { cmView?: Handle; cmTile?: Handle }>(
				'.cm-content'
			);
			const view = (content?.cmView ?? content?.cmTile)!.view;
			let at = -1;
			for (let index = 0; index <= nth; index++)
				at = view.state.doc.toString().indexOf(word, at + 1);
			view.dispatch({ selection: { anchor: at + word.length } });
			view.focus();
			view.scrollDOM.scrollTop = view.lineBlockAt(at).top - inset;
		},
		{ word, nth, inset }
	);
}

test('a linked Musixmatch stanza states where a key lands, and a mirrored ad-lib is kept in one stanza', async ({
	page
}) => {
	await musixmatchDraft(page, LONG);
	await tab(page, 'Song').click();
	for (const line of [1, 17, 33]) await tagStanza(page, line, 'Chorus');
	await rule(page, 0).getByRole('button', { name: 'Link repeats of Chorus 1' }).click();
	const review = page.getByRole('dialog');
	await review.getByRole('button', { name: 'Link 3 choruses', exact: true }).click();
	await expect(review).toBeHidden();
	await expect(linkedRules(page)).toHaveCount(3);
	const bar = page.locator('.cm-editor > .ll-link-dock');
	const barScope = bar.locator('.ll-link-dock__scope .ll-link-scope-label');
	const receipt = page.getByRole('group', { name: 'Last linked edit' });
	const marks = page.locator('.cm-lineNumbers .ll-linked-change');
	const adLibs = async () => (await lyrics(page))!.match(/\(Yeah\)/gu)?.length ?? 0;

	// The rule of the stanza holding the caret says who the next key reaches.
	await caretAfter(page, 'Never let me', 1, 120);
	await expect(rule(page, 1).getByText('Also edits Chorus 1 and Chorus 3')).toBeVisible();
	await expect(
		rule(page, 1).getByRole('button', {
			name: 'Manage linking for Chorus 2, also edits Chorus 1 and Chorus 3'
		})
	).toBeVisible();
	await expect(rule(page, 0).getByText('Linked', { exact: true })).toBeVisible();
	await expect(bar).toHaveCount(1);
	await expect(bar).toBeHidden();

	// Deep in the stanza its rule has scrolled away, and a bar keeps the scope on screen.
	await caretAfter(page, 'Pulling me back to the shore', 1, 60);
	await expect(rule(page, 1)).not.toBeInViewport();
	await expect(bar).toBeVisible();
	await expect(bar.locator('.ll-link-dock__row > .ll-link-dock__name')).toHaveText('Chorus 2');
	// At the end of the stanza Delete leaves it, so the bar says which key it speaks for.
	await expect(barScope).toHaveText('Typing also edits Chorus 1 and Chorus 3');

	// An ad-lib typed there reaches the other choruses, and says so.
	await page.keyboard.type(' (Yeah)');
	await expect.poll(adLibs).toBe(3);
	await expect(receipt).toContainText('Also changed Chorus 1 and Chorus 3');
	await expect(receipt.getByRole('button', { name: /^Keep only here/u })).toBeVisible();
	await expect(marks).toHaveCount(2);

	// One chord takes it back out of them and leaves it here.
	await page.keyboard.press('Control+Alt+h');
	await expect.poll(adLibs).toBe(1);
	await expect
		.poll(async () => (await lyrics(page))!.split('\n\n')[2])
		.toBe(`${LONG_CHORUS} (Yeah)`);
	await expect(receipt).toContainText('Kept only in Chorus 2');
	await expect(receipt.getByRole('button', { name: /^Keep only here/u })).toHaveCount(0);
	await expect(marks).toHaveCount(0);

	// It is one step of history, and the receipt and the marks travel with it.
	await page.keyboard.press('Control+z');
	await expect.poll(adLibs).toBe(3);
	await expect(receipt).toContainText('Also changed Chorus 1 and Chorus 3');
	await expect(marks).toHaveCount(2);
	await page.keyboard.press('Control+y');
	await expect.poll(adLibs).toBe(1);
	await expect(receipt).toContainText('Kept only in Chorus 2');

	// The kept words are this stanza's own, and the bar says so inside them.
	await caretAfter(page, '(Yea', 0, 60);
	await expect(barScope).toHaveText('Only this section');
	await page.keyboard.type('a');
	await expect.poll(async () => (await lyrics(page))!.match(/\(Yeaah\)/gu)?.length).toBe(1);
	await expect.poll(adLibs).toBe(0);
});
