import type { Attachment } from 'svelte/attachments';

/** What a control is, and the keystroke that does the same thing. */
interface ControlHint {
	label: string;
	/**
	 * The keystroke, already written the way it is pressed on this platform.
	 * Omitted where the control has none, and the box then carries the label alone.
	 */
	shortcut?: string;
	/** A second, quieter sentence, where the label alone leaves a question open. */
	note?: string;
	/** Keep the box above the control where what is under it is being read or written. */
	side?: 'above';
}

interface ShownHint extends ControlHint {
	/** Inline `top`/`bottom` and `left`/`right`, resolved against the viewport. */
	position: string;
}

/**
 * One hint on screen at a time, for the whole application.
 *
 * Held here rather than per control, because hover and focus are separate: a
 * pointer crossing one control while the keyboard sits on another would
 * otherwise leave two boxes up. It also means the markup exists once (see
 * `ControlTooltip.svelte`) instead of being repeated by every surface that
 * wants to name its controls.
 */
let shown = $state<ShownHint | undefined>();

/** The control the visible hint belongs to, so a stale leave cannot close it. */
let owner: Element | undefined;

export function shownControlHint(): ShownHint | undefined {
	return shown;
}

/**
 * The imperative half of `describeControl`, for controls the attachment cannot
 * hold onto: the editor's gutters build their cells outside Svelte and rebuild
 * them whenever the playhead crosses a line, so a listener pair tied to one
 * element would be orphaned mid-hover. A delegated handler on the gutter calls
 * this instead, with whatever element is under the pointer right now.
 */
export function showControlHint(node: Element, hint: ControlHint): void {
	owner = node;
	shown = {
		...hint,
		position: placeControlHint(
			node.getBoundingClientRect(),
			{
				width: window.innerWidth,
				height: window.innerHeight
			},
			hint.side
		)
	};
}

/**
 * Guarded on ownership, so the pointer leaving a control the keyboard has since
 * moved on from cannot close the box that control no longer owns. The clear
 * waits a microtask for `describeControl`'s reason: removing a focused node
 * fires `blur` during Svelte's branch teardown, and the rune that draws the
 * shared box must not be written mid-render-effect.
 */
export function releaseControlHint(node: Element): void {
	if (owner !== node) return;
	owner = undefined;
	queueMicrotask(() => {
		if (owner === undefined) shown = undefined;
	});
}

export function hideControlHint(): void {
	owner = undefined;
	shown = undefined;
}

/**
 * Where the box goes, measured from the control it describes.
 *
 * `position: fixed`, so both decisions are against the viewport rather than
 * against whatever scroll port or overlay the control is sitting in: the
 * action tray is inside the editor region's grid, the link action is in an
 * anchored picker, and the transport is inside a horizontal scroller. A box in
 * any one's flow would grow the thing it annotates.
 *
 * It flips on both axes rather than taking a placement prop, because its
 * surfaces occupy different edges and none should have to say so: the tray
 * hangs at the top-right of the document, the link picker can sit on either
 * side of its anchor, and the transport is the last row above the status bar,
 * where there is no room below at all.
 */
export function placeControlHint(
	rect: { top: number; bottom: number; left: number; right: number; width: number },
	viewport: { width: number; height: number },
	side?: 'above'
): string {
	// 96px is a two-line box plus its gap. Under that, the box goes above the
	// control instead of being pushed back up the viewport by the clamp, which
	// would put it over the thing it describes.
	const below = side === 'above' ? rect.top <= 96 : viewport.height - rect.bottom > 96;
	const vertical = below
		? `top: ${rect.bottom + 6}px;`
		: `bottom: ${viewport.height - rect.top + 6}px;`;
	const alignRight = rect.left + rect.width / 2 > viewport.width / 2;
	const horizontal = alignRight
		? `right: ${Math.max(8, viewport.width - rect.right)}px;`
		: `left: ${Math.max(8, rect.left)}px;`;
	return `${vertical} ${horizontal}`;
}

/**
 * Name this control, and the keystroke that runs it, on hover and on focus.
 *
 * The replacement for `title`, which is slow, unstyled, and says the same thing
 * in a different voice on every platform. Two rules it keeps, both of them the
 * citation tooltip's (`SourceCitation.svelte`):
 *
 * - **The keyboard opens it the same way the pointer does.** A control reached
 *   by Tab has had its name asked for just as plainly as one under a pointer.
 * - **The box is `aria-hidden`, not `aria-describedby`.** Both facts in it are
 *   already the control's own accessible name and `aria-keyshortcuts`, so
 *   describing would announce each twice. Where that is *not* true, where the
 *   visible text is the only copy, the citation's `aria-describedby` is the
 *   right shape instead. This is the one case where the direction reverses.
 *
 * It is an attachment rather than a wrapper component on purpose: the transport
 * row's height is budgeted to the pixel (see `.media-strip__transport-button`),
 * and an element wrapped around a flex item is a new flex item with its own
 * sizing. This adds nothing to any control's box.
 */
export function describeControl(hint: () => ControlHint | undefined): Attachment<Element> {
	return (node) => {
		const show = (): void => {
			const current = hint();
			if (!current) return;
			showControlHint(node, current);
		};
		const hide = (): void => releaseControlHint(node);
		const onPointerEnter = (event: Event): void => {
			if (event instanceof PointerEvent && event.pointerType === 'touch') {
				hideControlHint();
				return;
			}
			show();
		};
		const onFocus = (): void => {
			if (node.matches(':focus-visible')) show();
			else hideControlHint();
		};
		const onKeydown = (event: Event): void => {
			// SAFETY: registered below for `keydown` alone, which the DOM dispatches
			// as a `KeyboardEvent`. The parameter is `Event` only because
			// `ElementEventMap` names no keyboard events, so `Element`'s
			// `addEventListener` falls back to its untyped overload.
			if ((event as KeyboardEvent).key === 'Escape' && owner === node) {
				hideControlHint();
			}
		};
		node.addEventListener('pointerenter', onPointerEnter);
		node.addEventListener('pointerleave', hide);
		node.addEventListener('focus', onFocus);
		node.addEventListener('blur', hide);
		node.addEventListener('keydown', onKeydown);
		// A pressed control is a control the user has finished asking about, and on
		// a toggle the box would otherwise sit there describing the old state.
		node.addEventListener('click', hide);
		return () => {
			hide();
			node.removeEventListener('pointerenter', onPointerEnter);
			node.removeEventListener('pointerleave', hide);
			node.removeEventListener('focus', onFocus);
			node.removeEventListener('blur', hide);
			node.removeEventListener('keydown', onKeydown);
			node.removeEventListener('click', hide);
		};
	};
}
