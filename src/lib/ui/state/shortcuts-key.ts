/** The parts of a keydown the matcher reads; any `KeyboardEvent` is one. */
export type ShortcutsKeyEvent = Pick<
	KeyboardEvent,
	'altKey' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'
>;

/**
 * Whether a keystroke asks for the list of shortcuts: `Mod-/`, the key most
 * applications give theirs.
 *
 * Matched by the character and never by position. A Nordic or German keyboard
 * types the slash with Shift and 7, and the key a US keyboard has it on is
 * their minus, which with Control zooms the page. A Mac leaves Shift out of the
 * character while Command is held, so there those keyboards report the 7.
 */
export function isShortcutsKey(
	event: ShortcutsKeyEvent,
	platform = globalThis.navigator?.platform ?? ''
): boolean {
	const mac = /Mac|iPhone|iPad|iPod/iu.test(platform);
	const held = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
	if (!held || event.altKey) return false;
	return event.key === '/' || (mac && event.shiftKey && event.key === '7');
}
