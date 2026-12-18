import { describe, expect, it } from 'vitest';
import {
	anchoredPosition,
	clearOfPlacement,
	preferredControlPlacement
} from './anchored-position.js';

function anchorAt(top: number, height = 20) {
	return { left: 40, right: 120, top, bottom: top + height, width: 80, height };
}

describe('anchoredPosition', () => {
	it('hangs below a range with room under it', () => {
		const style = anchoredPosition(anchorAt(10));
		expect(style).toContain('top: 36px;');
		expect(style).not.toContain('bottom:');
	});

	it('flips above a range near the bottom of the window', () => {
		const style = anchoredPosition(anchorAt(window.innerHeight - 30));
		expect(style).toContain('bottom:');
		expect(style).not.toContain('top:');
	});

	it('leaves the horizontal clamp to CSS so the card cannot run off the right', () => {
		expect(anchoredPosition(anchorAt(10))).toContain('var(--ll-card-width)');
	});
});

describe('preferredControlPlacement', () => {
	it('prefers below when the control fits, even when there is more room above', () => {
		expect(preferredControlPlacement(anchorAt(500), 120, 700)).toBe('below');
	});

	it('flips above when the control would cross the bottom edge', () => {
		expect(preferredControlPlacement(anchorAt(580), 120, 700)).toBe('above');
	});
});

// A card that asks about every line of a section opens beside the section,
// never on it.
describe('clearOfPlacement', () => {
	const block = { left: 0, right: 600, top: 200, bottom: 400, width: 600, height: 200 };

	it('hangs under the block for a selection in its lower half', () => {
		const placed = clearOfPlacement(anchorAt(360), block, 120, 700);

		expect(placed?.placement).toBe('below');
		expect(placed?.anchor.bottom).toBe(400);
		// The card keeps the selection's own column.
		expect(placed?.anchor.left).toBe(40);
	});

	it('sits over the block for a selection in its upper half', () => {
		const placed = clearOfPlacement(anchorAt(210), block, 120, 700);

		expect(placed?.placement).toBe('above');
		expect(placed?.anchor.top).toBe(200);
	});

	it('takes the only side the card fits on, whichever is nearer', () => {
		// No room under the block: over it, although the selection is at its foot.
		expect(clearOfPlacement(anchorAt(370), block, 120, 500)?.placement).toBe('above');
		// No room over it: under it, although the selection is at its head.
		const low = { ...block, top: 60, bottom: 260 };
		expect(clearOfPlacement(anchorAt(70), low, 120, 700)?.placement).toBe('below');
	});

	it('gives the reading direction a tie', () => {
		expect(clearOfPlacement(anchorAt(290), block, 120, 700)?.placement).toBe('below');
	});

	it('has no clear place beside a block taller than the window leaves room for', () => {
		const tall = { ...block, top: 40, bottom: 660 };

		expect(clearOfPlacement(anchorAt(300), tall, 120, 700)).toBeUndefined();
	});

	it('does not count a side that is scrolled out of the window', () => {
		// The block's foot is above the window: nothing "below" it is on screen
		// to hang from, and its head is further up still.
		const gone = { ...block, top: -400, bottom: -200 };

		expect(clearOfPlacement(anchorAt(100), gone, 120, 700)).toBeUndefined();
	});
});
