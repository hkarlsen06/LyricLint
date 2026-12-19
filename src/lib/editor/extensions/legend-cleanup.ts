import { profileProjection } from './conversion-effects.js';
import { profileForState } from './conversion-state.js';
import { EditorState, MapMode, StateEffect, StateField, Transaction } from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { StyleSlot } from '#lib/core/types.js';
import {
	cleanupLegendSlots,
	usedStyleSlots,
	voicesInRange,
	type ArrivingVoice
} from '#lib/performers/legend-cleanup.js';
import { editorComposingField, parsedDocumentForState } from './editor-state.js';

/** The lyrics last cut or copied, with the legend voices their styles had. */
interface VoicesInFlight {
	/** The passage, trimmed, to recognize it when it is pasted. */
	text: string;
	voices: ArrivingVoice[];
}

const setVoicesInFlightEffect = StateEffect.define<VoicesInFlight | null>();

function voicesLeaving(state: EditorState): VoicesInFlight | null {
	if (profileForState(state) === 'musixmatch' || state.selection.ranges.length !== 1) return null;
	const range = state.selection.main;
	// A cut with nothing selected takes the caret's whole line.
	const line = state.doc.lineAt(range.head);
	const from = range.empty ? line.from : range.from;
	const to = range.empty ? line.to : range.to;
	const text = state.sliceDoc(from, to).trim();
	const voices = text ? voicesInRange(parsedDocumentForState(state), from, to) : undefined;
	return voices ? { text, voices } : null;
}

/**
 * A cut drops the legend name of a voice it took the last lyrics of, and the
 * name is not in the text on the clipboard. This remembers it beside the
 * passage, so the paste that brings the passage back can bring the name too.
 * It holds one passage: the next cut or copy replaces it, whatever it carries.
 */
export const voicesInFlightField = StateField.define<VoicesInFlight | null>({
	create: () => null,
	update(value, transaction) {
		for (const effect of transaction.effects) {
			if (effect.is(setVoicesInFlightEffect)) return effect.value;
		}
		return transaction.isUserEvent('delete.cut') ? voicesLeaving(transaction.startState) : value;
	}
});

/** A copy changes no text, so it reports what it took as an effect of its own. */
export const voicesInFlightCopy = EditorView.domEventObservers({
	copy(_event, view) {
		const leaving = voicesLeaving(view.state);
		if (leaving || view.state.field(voicesInFlightField, false))
			view.dispatch({ effects: setVoicesInFlightEffect.of(leaving) });
	}
});

/** The remembered voices, when this transaction pastes the passage they left with. */
function voicesArriving(transaction: Transaction): readonly ArrivingVoice[] | undefined {
	const flight = transaction.startState.field(voicesInFlightField, false);
	if (!flight || !transaction.isUserEvent('input.paste')) return undefined;
	let pasted = false;
	transaction.changes.iterChanges((_fromA, _toA, _fromB, _toB, inserted) => {
		pasted ||= inserted.toString().includes(flight.text);
	});
	return pasted ? flight.voices : undefined;
}

/**
 * Append legend-slot cleanup to the user transaction that made a slot unused.
 * Only that transaction: a slot already unused before it is left alone. A
 * paste of the passage last cut or copied does the reverse in the same way:
 * the slot it began to use gets the legend group it had where it came from.
 *
 * Running inside a transaction filter keeps the rewrite part of the same
 * document edit: one snapshot is emitted, one history event is recorded, and
 * one undo therefore restores the exact previous text. Undo/redo transactions
 * are exempt so history replay always reproduces stored states byte for byte,
 * and IME composition is never interrupted. The domain function is a fixpoint
 * (it returns no edits for an already-clean legend), so this cannot loop.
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
			voicesArriving(transaction)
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
