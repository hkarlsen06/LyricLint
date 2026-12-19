import { profileProjection } from './conversion-effects.js';
import { profileForState } from './conversion-state.js';
import { Annotation, EditorState, MapMode, Transaction } from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import type { StyleSlot } from '#lib/core/types.js';
import {
	cleanupLegendSlots,
	usedStyleSlots,
	type ArrivingVoice
} from '#lib/performers/legend-cleanup.js';
import { editorComposingField, parsedDocumentForState } from './editor-state.js';
import { keepOnlyHereAnnotation } from './section-links.js';

/**
 * The legend voices a paste brought with it: for each styled slot in the
 * pasted lyrics, the legend group that named it where they were copied.
 *
 * A cut drops the legend name of a voice it took the last lyrics of, and the
 * name is not in the text on the clipboard. The copy carries it in its own
 * `text/html` flavor (`clipboard-metadata.ts`), and the paste that reads that
 * flavor says so here, on its own transaction. Nothing is remembered in the
 * editor between the two, so lyrics from anywhere else name nobody.
 */
export const arrivingVoices = Annotation.define<readonly ArrivingVoice[]>();

/**
 * Append legend-slot cleanup to the user transaction that made a slot unused.
 * Only that transaction: a slot already unused before it is left alone. A
 * paste that carries voices (`arrivingVoices`) does the reverse in the same
 * way: the slot it began to use gets the legend group it had where the lyrics
 * were copied.
 *
 * Running inside a transaction filter keeps the rewrite part of the same
 * document edit: one snapshot is emitted, one history event is recorded, and
 * one undo therefore restores the exact previous text. Undo/redo transactions
 * are exempt so history replay always reproduces stored states byte for byte,
 * and IME composition is never interrupted. `Keep only here` is exempt too: it
 * puts the other copies back as they read before a linked edit, header and
 * all, and changes nothing in the section that keeps the edit. The domain
 * function is a fixpoint (it returns no edits for an already-clean legend), so
 * this cannot loop.
 */
export function legendCleanupFilter(): Extension {
	return EditorState.transactionFilter.of((transaction) => {
		if (
			transaction.annotation(profileProjection) ||
			profileForState(transaction.startState) === 'musixmatch'
		)
			return transaction;
		if (!transaction.docChanged) {
			return transaction;
		}
		if (transaction.startState.field(editorComposingField, false)) {
			return transaction;
		}
		const userEvent = transaction.annotation(Transaction.userEvent);
		if (userEvent === 'undo' || userEvent === 'redo') {
			return transaction;
		}
		if (transaction.annotation(keepOnlyHereAnnotation)) {
			return transaction;
		}
		// Each section's slots before the edit, keyed by where its header lands
		// after it, so only a slot this edit stopped using is dropped.
		const before = new Map<number, ReadonlySet<StyleSlot>>();
		for (const section of parsedDocumentForState(transaction.startState).sections) {
			if (!section.header) continue;
			const from = transaction.changes.mapPos(section.header.from, 1, MapMode.TrackDel);
			if (from !== null) before.set(from, usedStyleSlots(section));
		}
		const edits = cleanupLegendSlots(
			parsedDocumentForState(transaction.state),
			(section) => (section.header ? before.get(section.header.from) : undefined),
			transaction.annotation(arrivingVoices)
		);
		if (edits.length === 0) {
			return transaction;
		}
		return [
			transaction,
			{ changes: edits.map(({ from, to, insert }) => ({ from, to, insert })), sequential: true }
		];
	});
}
