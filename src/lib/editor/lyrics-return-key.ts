/** The parts of a keydown the matcher reads; any `KeyboardEvent` is one. */
export type LyricsReturnKeyEvent = Pick<
	KeyboardEvent,
	'altKey' | 'code' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'
> & { getModifierState?: KeyboardEvent['getModifierState'] };

/**
 * Whether a keystroke asks for the keyboard back in the lyrics: `F6`, the key
 * applications give to "the other pane", or its twin `Ctrl-Alt-E` for a
 * keyboard whose function row needs a second key, the pairing the transport
 * and the finding keys already use.
 *
 * Shift and Meta are excluded rather than ignored, so a superset of the chord
 * stays somebody else's. AltGr reports as Control and Alt together on Windows
 * and X11, and `AltGr+E` is how many layouts type the euro sign, so a modifier
 * held to write with is never read as this chord. The twin is matched by the
 * physical key, because Option on a Mac changes the character the key reports.
 */
export function isLyricsReturnKey(event: LyricsReturnKeyEvent): boolean {
	if (event.metaKey || event.shiftKey) return false;
	if (!event.ctrlKey && !event.altKey) return event.key === 'F6';
	if (!event.ctrlKey || !event.altKey) return false;
	if (event.getModifierState?.('AltGraph')) return false;
	return event.code ? event.code === 'KeyE' : event.key.toLowerCase() === 'e';
}
