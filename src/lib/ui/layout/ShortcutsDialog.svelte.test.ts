import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { currentSystem, shortcutsFor } from '#lib/docs/shortcuts.js';
import ShortcutsDialog from './ShortcutsDialog.svelte';

const mac = currentSystem() === 'mac';
const chord = mac ? '{Meta>}/{/Meta}' : '{Control>}/{/Control}';
const dialog = () => document.querySelector<HTMLDialogElement>('dialog.shortcuts-dialog')!;

describe('ShortcutsDialog', () => {
	afterEach(() => {
		document.querySelector('#outside')?.remove();
		cleanup();
	});

	test.each([1280, 360])(
		'lists every key of this system at %ipx, by keyboard alone',
		async (width) => {
			await page.viewport(width, 700);
			const field = document.body.appendChild(document.createElement('input'));
			field.id = 'outside';
			await render(ShortcutsDialog);
			field.focus();
			await userEvent.keyboard(chord);
			await vi.waitFor(() => expect(document.activeElement?.className).toContain('shortcuts-list'));
			expect(field.value).toBe('');

			const list = document.activeElement as HTMLElement;
			const rows = shortcutsFor(currentSystem()).flatMap((section) => section.shortcuts);
			expect(list.querySelectorAll('dt')).toHaveLength(rows.length);
			expect(list.querySelectorAll('dd .keys')).toHaveLength(
				rows.flatMap((row) => row.combos).length
			);
			// One system's keys, and none of the other's words for them.
			expect(list.textContent).not.toMatch(/on a Mac|Mac only|Windows/u);
			expect(list.textContent!.includes('⌘')).toBe(mac);
			expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
			expect(dialog().getBoundingClientRect().right).toBeLessThanOrEqual(width);

			await userEvent.keyboard('{Escape}');
			await vi.waitFor(() => expect(dialog().open).toBe(false));
			expect(document.activeElement).toBe(field);
			await page.viewport(800, 600);
		}
	);

	test('closes on its own key, and leaves the key to another open dialog', async () => {
		await render(ShortcutsDialog);
		await userEvent.keyboard(chord);
		expect(dialog().open).toBe(true);
		await userEvent.keyboard(chord);
		expect(dialog().open).toBe(false);

		const other = document.body.appendChild(document.createElement('dialog'));
		other.id = 'outside';
		other.showModal();
		await userEvent.keyboard(chord);
		expect(dialog().open).toBe(false);
	});
});
