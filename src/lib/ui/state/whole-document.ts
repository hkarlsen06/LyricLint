// Rules: docs/subsystems/diagnostics.md (*A whole document that arrives from the keyboard is
// shown at its leading finding, and the caret stays*).
import type { EditorSnapshot } from '#lib/core/types.js';

/**
 * Whether this snapshot's change put a whole new document in place of the old
 * one from inside the editor: `Ctrl+V` over everything or into an empty
 * 'scribe, or the undo or redo of a replacement.
 *
 * The shell's own replacement (the toolbar's paste, the sample) arms its lead
 * around its dispatch and arrives `atomic`, so it is not answered twice here.
 * The edit is read rather than the key that made it, because the reader is in
 * the same place either way: a document they have not read, a caret on its
 * last line, and a Review list about to open on its first.
 *
 * Several lines are required. A letter typed over a full selection also
 * replaces everything, and it is no new document to show the reader around.
 * Neither is a change of profile: it rewrites every line of the same song,
 * and carries the reader's place across.
 */
export function replacedWholeDocument(previous: EditorSnapshot, next: EditorSnapshot): boolean {
	if (next.atomic) return false;
	if (profileOf(previous) !== profileOf(next)) return false;
	const change = next.documentChange;
	if (!change || change.baseRevision !== previous.revision || change.edits.length !== 1)
		return false;
	const edit = change.edits[0]!;
	if (edit.from !== 0 || edit.to !== previous.text.length) return false;
	return edit.insert.includes('\n') && edit.insert.trim().length > 0;
}

function profileOf(snapshot: EditorSnapshot): string {
	return snapshot.conversion?.profile ?? 'genius';
}
