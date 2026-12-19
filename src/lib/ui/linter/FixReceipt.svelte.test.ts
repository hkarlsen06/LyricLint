import { screen, waitFor, within } from '@testing-library/dom';
import { cleanup, render } from 'vitest-browser-svelte';
import { userEvent } from 'vitest/browser';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { FixReceipt as Receipt } from '#lib/diagnostics/fix-receipt.js';
import FixReceipt from './FixReceipt.svelte';

function receipt(lines: number[], message = 'Applied “Use [Verse 1]”.'): Receipt {
	return { message, lines, text: '', from: 'review' };
}

const names = (group: HTMLElement) =>
	within(group)
		.getAllByRole('button')
		.map((button) => button.textContent.trim());

describe('FixReceipt', () => {
	afterEach(async () => {
		await cleanup();
	});

	test('says what was fixed, names the line as a jump, and ends on Undo', async () => {
		const onShowLine = vi.fn();
		const onUndo = vi.fn();
		await render(FixReceipt, { receipt: receipt([5]), onShowLine, onUndo });
		const group = screen.getByRole('group', { name: 'Last fix' });

		expect(within(group).getByText('Applied “Use [Verse 1]”.')).toBeVisible();
		expect(names(group)).toEqual(['Line 5', 'Undo']);
		// One line shares the message's row; nothing wraps under it.
		const line = within(group).getByRole('button', { name: 'Show changed line 5' });
		const undo = within(group).getByRole('button', { name: 'Undo' });
		expect(line.getBoundingClientRect().top).toBe(undo.getBoundingClientRect().top);

		await userEvent.click(line);
		expect(onShowLine).toHaveBeenCalledExactlyOnceWith(5);
		await userEvent.click(undo);
		expect(onUndo).toHaveBeenCalledOnce();
	});

	test('names three lines of many, folds the rest behind their count, and hands focus to the first it reveals', async () => {
		await render(FixReceipt, {
			receipt: receipt([5, 8, 11, 15, 19, 23, 30], 'Fixed 8 issues automatically.'),
			onShowLine: vi.fn(),
			onUndo: vi.fn()
		});
		const group = screen.getByRole('group', { name: 'Last fix' });
		expect(names(group)).toEqual(['Line 5', 'Line 8', 'Line 11', 'and 4 more', 'Undo']);

		// Several lines take a row of their own, and Undo still ends the first.
		const undo = within(group).getByRole('button', { name: 'Undo' });
		const first = within(group).getByRole('button', { name: 'Show changed line 5' });
		expect(first.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			undo.getBoundingClientRect().bottom - 1
		);

		await userEvent.click(within(group).getByRole('button', { name: 'Show 4 more changed lines' }));
		expect(names(group)).toEqual([
			'Line 5',
			'Line 8',
			'Line 11',
			'Line 15',
			'Line 19',
			'Line 23',
			'Line 30',
			'Undo'
		]);
		expect(within(group).getByRole('button', { name: 'Show changed line 15' })).toHaveFocus();
	});

	test('names four lines outright, with nothing folded', async () => {
		await render(FixReceipt, {
			receipt: receipt([2, 3, 5, 8]),
			onShowLine: vi.fn(),
			onUndo: vi.fn()
		});
		expect(names(screen.getByRole('group', { name: 'Last fix' }))).toEqual([
			'Line 2',
			'Line 3',
			'Line 5',
			'Line 8',
			'Undo'
		]);
	});

	test('starts a new fix folded again', async () => {
		const props = { onShowLine: vi.fn(), onUndo: vi.fn() };
		const view = await render(FixReceipt, { receipt: receipt([1, 2, 3, 4, 5, 6]), ...props });
		await userEvent.click(screen.getByRole('button', { name: 'Show 3 more changed lines' }));
		expect(screen.queryByRole('button', { name: /more changed/ })).toBeNull();

		await view.rerender({ receipt: receipt([1, 2, 3, 4, 5, 6]), ...props });
		expect(screen.getByRole('button', { name: 'Show 3 more changed lines' })).toBeVisible();
	});

	test('keeps a long song’s lines inside a row that scrolls in itself', async () => {
		const lines = Array.from({ length: 60 }, (_, index) => index * 2 + 1);
		await render(FixReceipt, { receipt: receipt(lines), onShowLine: vi.fn(), onUndo: vi.fn() });
		const group = screen.getByRole('group', { name: 'Last fix' });
		const folded = group.getBoundingClientRect().height;
		await userEvent.click(
			within(group).getByRole('button', { name: 'Show 57 more changed lines' })
		);

		const row = group.querySelector<HTMLElement>('.fix-receipt__lines')!;
		expect(row.scrollHeight).toBeGreaterThan(row.clientHeight);
		// A few rows more than it was, not sixty lines' worth.
		expect(group.getBoundingClientRect().height).toBeLessThan(folded + 120);
	});

	test('a compact receipt keeps to one row until its lines are asked for', async () => {
		await render(FixReceipt, {
			receipt: receipt([5, 8, 11], 'Fixed 3 issues automatically.'),
			compact: true,
			onShowLine: vi.fn(),
			onUndo: vi.fn()
		});
		const group = screen.getByRole('group', { name: 'Last fix' });
		expect(names(group)).toEqual(['3 lines', 'Undo']);
		const count = within(group).getByRole('button', { name: 'Show the 3 changed lines' });
		expect(count.getBoundingClientRect().top).toBe(
			within(group).getByRole('button', { name: 'Undo' }).getBoundingClientRect().top
		);

		await userEvent.click(count);
		expect(names(group)).toEqual(['Line 5', 'Line 8', 'Line 11', 'Undo']);
		expect(within(group).getByRole('button', { name: 'Show changed line 5' })).toHaveFocus();
	});

	test('a compact receipt still names a single line outright', async () => {
		await render(FixReceipt, {
			receipt: receipt([16]),
			compact: true,
			onShowLine: vi.fn(),
			onUndo: vi.fn()
		});
		expect(names(screen.getByRole('group', { name: 'Last fix' }))).toEqual(['Line 16', 'Undo']);
	});

	test('gives the keyboard a place to go when Undo takes the receipt away', async () => {
		const onLeave = vi.fn();
		const view = await render(FixReceipt, {
			receipt: receipt([5]),
			onShowLine: vi.fn(),
			onUndo: () => void view.unmount(),
			onLeave
		});
		await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
		await waitFor(() => expect(onLeave).toHaveBeenCalledOnce());
	});

	test('leaves focus alone when the receipt outlives its Undo', async () => {
		const onLeave = vi.fn();
		const onUndo = vi.fn();
		await render(FixReceipt, { receipt: receipt([5]), onShowLine: vi.fn(), onUndo, onLeave });
		await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
		await waitFor(() => expect(onUndo).toHaveBeenCalledOnce());
		expect(onLeave).not.toHaveBeenCalled();
	});
});
