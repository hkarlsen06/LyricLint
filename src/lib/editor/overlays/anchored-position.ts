import type { ScreenRect } from '../contracts.js';

/** Gap between the anchored range and the card hanging off it. */
const GAP = 6;
/** How close to a viewport edge the card may come. */
const EDGE = 8;

/**
 * Prefer the expected reading direction for a compact anchored control: below
 * its selection. Only flip above when the measured control would cross the
 * viewport edge, rather than merely because the upper half is roomier.
 */
export function preferredControlPlacement(
	anchor: ScreenRect,
	controlHeight: number,
	viewportHeight: number
): 'above' | 'below' {
	const below = viewportHeight - anchor.bottom - GAP - EDGE;
	return below >= controlHeight ? 'below' : 'above';
}

/**
 * Where a card goes when it asks about a block of lines and must not sit on
 * them: just above the block or just below it.
 *
 * `Who sings the rest of Verse 2?` is a question about every line of the
 * verse, and a card hung under the selection covers the lines it is asking
 * about. Of the sides the card fits on, the one nearer the selection wins, so
 * the pointer that answered the first question travels least. Below wins a
 * tie, the reading direction. `undefined` when the card fits on neither side
 * (a section taller than the window): the caller keeps the selection's own
 * anchor, which is the best that is left.
 *
 * The answer is an anchor and a side, the two things the card already
 * positions from, so it draws exactly as an ordinary anchored card does.
 */
export function clearOfPlacement(
	anchor: ScreenRect,
	block: ScreenRect,
	controlHeight: number,
	viewportHeight: number
): { anchor: ScreenRect; placement: 'above' | 'below' } | undefined {
	const fitsBelow =
		block.bottom >= 0 && viewportHeight - block.bottom - GAP - EDGE >= controlHeight;
	const fitsAbove = block.top <= viewportHeight && block.top - GAP - EDGE >= controlHeight;
	if (!fitsBelow && !fitsAbove) return undefined;
	const middle = (anchor.top + anchor.bottom) / 2;
	const placement =
		fitsBelow && (!fitsAbove || block.bottom - middle <= middle - block.top) ? 'below' : 'above';
	return {
		anchor: {
			...anchor,
			top: block.top,
			bottom: block.bottom,
			height: Math.max(0, block.bottom - block.top)
		},
		placement
	};
}

/**
 * The inline style for a `position: fixed` card anchored to a document range.
 *
 * A card that only ever hangs *below* its anchor runs off the bottom of the
 * window as soon as the anchored line is near it, which is most of the time in
 * an editor people scroll to the end of. So the side is chosen from whichever
 * has more room, and the space on that side is published as `--ll-anchor-space`
 * for the card's own `max-height` to fold into its cap.
 *
 * The horizontal clamp is left to CSS: the card's width is `--ll-card-width` on
 * the card itself, so `clamp()` can subtract it without this ever having to
 * guess at the root font size a `rem` width resolves against.
 */
export function anchoredPosition(anchor: ScreenRect): string {
	const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
	const below = viewportHeight - anchor.bottom - GAP - EDGE;
	const above = anchor.top - GAP - EDGE;
	const left = `left: clamp(${EDGE}px, ${anchor.left}px, max(${EDGE}px, 100vw - var(--ll-card-width) - ${EDGE}px));`;
	const vertical =
		below >= above
			? `top: ${Math.max(EDGE, anchor.bottom + GAP)}px;`
			: `bottom: ${Math.max(EDGE, viewportHeight - anchor.top + GAP)}px;`;
	return `${left} ${vertical} --ll-anchor-space: ${Math.max(0, Math.max(below, above))}px;`;
}
