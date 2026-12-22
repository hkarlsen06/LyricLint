import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { EditorHandle } from '#lib/core/types.js';
import type { LyricEditorCallbacks } from './contracts.js';
import EditorPane from './EditorPane.svelte';

const lyrics = [
	'[Verse]',
	'The kettle sang above the street',
	'A postcard faded on the wall',
	'I crossed the bridge on tired [?]',
	'And waited for the night to fall'
].join('\n');
const gap = lyrics.indexOf('[?]');

async function mount(language = 'en') {
	const callbacks: LyricEditorCallbacks = {
		onSnapshot: vi.fn(),
		onAssignRequest: vi.fn(),
		onSectionHeaderRequest: vi.fn(),
		onDiagnosticActivate: vi.fn(),
		onAnnouncement: vi.fn(),
		onSeekMedia: vi.fn(),
		onRequestMediaTime: () => 60
	};
	let handle: EditorHandle | undefined;
	await render(EditorPane, {
		props: {
			initialText: lyrics,
			initialSelection: { anchor: gap, head: gap },
			context: { language, performers: [], ruleSetVersion: 'test' },
			callbacks,
			unclearClues: true,
			onready: (ready: EditorHandle) => (handle = ready)
		}
	});
	await vi.waitFor(() => expect(handle).toBeDefined());
	return { handle: handle!, callbacks };
}
const text = (handle: EditorHandle) => handle.getSnapshot().text;
const cluesButton = () => page.getByRole('button', { name: 'Clues for this [?]' });
const card = () => page.getByRole('dialog', { name: 'Clues for line 4' });

describe('clues for a [?]', () => {
	it('tries a word without writing it, writes it on Enter, and undoes in one step', async () => {
		const { handle } = await mount();
		await cluesButton().click();
		await expect.element(card()).toBeVisible();
		await expect
			.element(page.getByRole('button', { name: 'street', exact: true }))
			.toHaveAttribute('aria-pressed', 'true');
		await expect.element(page.getByRole('button', { name: 'Use word' })).toBeDisabled();

		await userEvent.keyboard('f{ArrowDown}');
		await expect
			.element(page.getByRole('option', { name: 'feet' }))
			.toHaveAttribute('aria-selected', 'true');
		expect(document.querySelector('.cm-content .ll-fix-preview-insert')?.textContent).toBe('feet');
		expect(document.querySelector('.cm-content .ll-clue-rhyme')?.textContent).toBe('street');
		expect(text(handle)).toBe(lyrics);

		await userEvent.keyboard('{Enter}');
		await expect.element(card()).not.toBeInTheDocument();
		expect(text(handle)).toBe(lyrics.replace('[?]', 'feet'));
		expect(document.activeElement?.classList.contains('cm-content')).toBe(true);
		handle.undo?.();
		expect(text(handle)).toBe(lyrics);
	});

	it('leaves nothing behind when it is cancelled', async () => {
		const { handle } = await mount();
		await cluesButton().click();
		await page.getByRole('option', { name: 'heat' }).click();
		await userEvent.keyboard('{Escape}');
		await expect.element(card()).not.toBeInTheDocument();
		expect(text(handle)).toBe(lyrics);
		expect(document.querySelector('.ll-fix-preview-insert, .ll-clue-rhyme')).toBeNull();
	});

	it('plays the line the gap is on', async () => {
		const { handle, callbacks } = await mount();
		handle.setLineAnchors?.([{ line: 4, time: 38 }]);
		await cluesButton().click();
		await page.getByRole('button', { name: 'Play 0:38' }).click();
		expect(callbacks.onSeekMedia).toHaveBeenCalledWith(38);
		await expect.element(card()).toBeVisible();
	});

	it('closes when the lyrics change under it', async () => {
		const { handle } = await mount();
		await cluesButton().click();
		await expect.element(card()).toBeVisible();
		handle.dispatchAtomic({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: 0, to: 0, insert: '\n' }]
		});
		await expect.element(card()).not.toBeInTheDocument();
	});

	it('offers nothing outside English', async () => {
		const { handle } = await mount('no');
		await expect.element(cluesButton()).not.toBeInTheDocument();
		expect(handle.openUnclearClues?.({ from: gap, to: gap + 3 })).toBe(false);
	});
});
