import { applyPerformerRecordDelta, conversionRosterEffect } from './conversion-roster.js';
import { StateEffect, StateField } from '@codemirror/state';
import type { EditorState, Transaction } from '@codemirror/state';
import { parseDocument } from '#lib/core/parser.js';
import type { ParsedDocument } from '#lib/core/types.js';
import type { EditorDisplayContext, LyricEditorCallbacks } from '../contracts.js';
import { setConversionStateEffect } from './conversion-effects.js';
import { conversionForState, profileForState } from './conversion-state.js';
import { parseProjection } from '#lib/conversion/index.js';

export const setEditorContextEffect = StateEffect.define<EditorDisplayContext>();
export const setEditorCallbacksEffect = StateEffect.define<LyricEditorCallbacks>();
export const setComposingEffect = StateEffect.define<boolean>();
/**
 * Take down every display still mapped from an older document.
 *
 * An edit carries the settled marks along, because the shell answers it before
 * the next frame and redrawing them twice is most of what a key costs. This is
 * for the edit the shell did not answer: its marks must not be painted.
 */
export const clearStaleDisplayEffect = StateEffect.define<null>();

// Editor states are immutable, so their document and context parse can never
// become stale. Weak keys let discarded transaction states release the parse.
const parsedDocuments = new WeakMap<EditorState, ParsedDocument>();

export const editorContextField = StateField.define<EditorDisplayContext | undefined>({
	create: () => undefined,
	update(value, transaction) {
		for (const effect of transaction.effects) {
			if (effect.is(setEditorContextEffect)) {
				value = effect.value;
			} else if (value && effect.is(conversionRosterEffect)) {
				value = {
					...value,
					performers: applyPerformerRecordDelta(value.performers ?? [], effect.value)
				};
			}
		}
		return value;
	}
});

/**
 * The parse the shell last pushed in, or a fresh one when it is stale.
 *
 * The context effect lands a beat behind the document, so a command that read
 * `editorContextField.parsed` unchecked would answer a question about the text
 * as it stood one keystroke ago. Every editor-side caller wants the same
 * fallback, and two spellings of "is this parse still current" would drift the
 * first time one of them learned about a new invalidation.
 */
export function parsedDocumentForState(state: EditorState): ParsedDocument {
	const memoized = parsedDocuments.get(state);
	if (memoized) return memoized;

	const text = state.doc.toString();
	const context = state.field(editorContextField, false);
	const profile = profileForState(state);
	const parsed = context?.parsed;
	const conversion = conversionForState(state);
	const current =
		conversion && conversion.projection.text === text
			? parseProjection(
					conversion.envelope.model,
					conversion.projection,
					state.field(editorContextField, false)?.language
				)
			: parsed?.text === text && (parsed.profile ?? 'genius') === profile
				? parsed
				: parseDocument(text, { profile, language: context?.language });
	parsedDocuments.set(state, current);
	return current;
}

export const editorRevisionField = StateField.define<number>({
	create: () => 0,
	update(value, transaction) {
		return transaction.docChanged ||
			transaction.effects.some((effect) => effect.is(setConversionStateEffect))
			? value + 1
			: value;
	}
});

export const editorComposingField = StateField.define<boolean>({
	create: () => false,
	update(value, transaction) {
		for (const effect of transaction.effects) {
			if (effect.is(setComposingEffect)) {
				value = effect.value;
			}
		}
		return value;
	}
});

/**
 * Whether this document change is only the browser's provisional IME text.
 *
 * The shell is deliberately withheld until composition settles, at which point
 * it sends the exact parse, diagnostics, and performer ranges for the committed
 * text. Until then the settled display stays, where a committed edit that gets
 * no refresh loses it at the next frame (`clearStaleDisplayEffect`).
 */
export function isCompositionChange(transaction: Transaction): boolean {
	return (
		transaction.docChanged && transaction.startState.field(editorComposingField, false) === true
	);
}

/** Past this many changed places, mapping every mark costs more than drawing it again. */
const carriedPlaces = 64;

/**
 * Whether the settled marks travel through this document change to the refresh.
 *
 * Only an edit in very many places at once, such as a mirrored key in a huge
 * linked song or a large Replace all, clears them for the refresh to redraw. A
 * composition always carries them, because its refresh is held back.
 */
export function carriesSettledDisplay(transaction: Transaction): boolean {
	if (isCompositionChange(transaction)) return true;
	let places = 0;
	transaction.changes.iterChangedRanges(() => {
		places += 1;
	});
	return places <= carriedPlaces;
}

export const editorCallbacksField = StateField.define<LyricEditorCallbacks | undefined>({
	create: () => undefined,
	update(value, transaction) {
		for (const effect of transaction.effects) {
			if (effect.is(setEditorCallbacksEffect)) {
				value = effect.value;
			}
		}
		return value;
	}
});
