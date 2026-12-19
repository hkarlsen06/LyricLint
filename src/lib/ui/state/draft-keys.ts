/** What a draft chord asks for. */
export type DraftKeyAction = 'new' | 'open';

/** The parts of a keydown the matcher reads; any `KeyboardEvent` is one. */
export type DraftKeyEvent = Pick<
	KeyboardEvent,
	'altKey' | 'code' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'
> & { getModifierState?: KeyboardEvent['getModifierState'] };

const draftKeys = new Map<string, DraftKeyAction>([
	['KeyN', 'new'],
	['KeyO', 'open']
]);

/**
 * `Ctrl-Alt-N` starts a 'scribe and `Ctrl-Alt-O` opens the saved ones.
 *
 * The letters every application uses for the two are the browser's own with
 * Control or Command alone (a new window, the file picker), and a page cannot
 * take the first of them back. `Ctrl-Alt` is the family this workbench already
 * keeps its own chords in (`Ctrl-Alt-U`, `Ctrl-Alt-P`, the transport), and no
 * browser binds these two there.
 *
 * Shift and Meta are excluded rather than ignored, so a superset of a chord
 * stays somebody else's. AltGr reports as Control and Alt together on Windows
 * and X11, and `AltGr+N` and `AltGr+O` type letters on several layouts
 * (Polish `ń` and `ó`), so a modifier held to write with is never read as a
 * chord. The key is matched by position, because Option on a Mac changes the
 * character it reports.
 */
export function matchDraftKey(event: DraftKeyEvent): DraftKeyAction | undefined {
	if (!event.ctrlKey || !event.altKey || event.metaKey || event.shiftKey) return undefined;
	if (event.getModifierState?.('AltGraph')) return undefined;
	if (event.code) return draftKeys.get(event.code);
	return event.key.length === 1 ? draftKeys.get(`Key${event.key.toUpperCase()}`) : undefined;
}
