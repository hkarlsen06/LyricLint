import { StateField } from '@codemirror/state';
import type { EditorState } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import type { DecorationSet, Rect } from '@codemirror/view';
import type { LanguagePack } from '#lib/core/types.js';
import { conversionForState } from './conversion-state.js';
import { setConversionStateEffect } from './conversion-effects.js';
import { editorContextField, setEditorContextEffect } from './editor-state.js';

/*
 * What an empty document says for itself: a ghost of two section headers around
 * a line of guidance.
 *
 * The headers use the selected language's terms, because they are document
 * content the linter judges. The guidance stays English, as application chrome.
 * The ghost is `aria-hidden`; the guidance reaches the accessibility tree
 * through the content element's `aria-placeholder`.
 */

/** The English guidance line, also the accessible placeholder for the editor. */
export const placeholderGuidance = 'Paste or type your lyrics here';

function headerTerm(pack: LanguagePack | undefined, semanticPart: string): string {
	return (
		pack?.headers.find((entry) => entry.semanticPart === semanticPart)?.terms[0] ?? semanticPart
	);
}

/** The ghost transcription's lines, top to bottom, for one language pack. */
function placeholderLines(pack: LanguagePack | undefined): readonly string[] {
	return [
		`[${headerTerm(pack, 'Verse')} 1]`,
		placeholderGuidance,
		'',
		`[${headerTerm(pack, 'Chorus')}]`
	];
}

class DocumentPlaceholderWidget extends WidgetType {
	constructor(readonly lines: readonly string[]) {
		super();
	}

	eq(other: DocumentPlaceholderWidget): boolean {
		return other.lines.join('\n') === this.lines.join('\n');
	}

	toDOM(): HTMLElement {
		const wrap = document.createElement('span');
		wrap.className = 'll-placeholder';
		wrap.setAttribute('aria-hidden', 'true');
		// The press that lands on the ghost is a press on the empty line under it,
		// which is where the caret has to end up.
		wrap.style.pointerEvents = 'none';
		for (const line of this.lines) {
			const row = document.createElement('span');
			row.className = 'll-placeholder-line';
			// The blank between the two sections still has to occupy a row, and an
			// empty span collapses. Written as an escape rather than a literal
			// space: this DOM lives inside `contenteditable`, where the browser
			// normalizes a lone space to a non-breaking one regardless, and a
			// character nobody can see in the source is worth naming.
			row.textContent = line === '' ? '\u00a0' : line;
			wrap.append(row);
		}
		return wrap;
	}

	// The inline box occupies one row, while its ghost rows overflow visibly.
	// Measure the first row for CodeMirror's drawn caret as well.
	coordsAt(dom: HTMLElement): Rect | null {
		const firstRow = dom.firstElementChild;
		if (!firstRow) return null;
		const rect = firstRow.getBoundingClientRect();
		return { left: rect.left, right: rect.left, top: rect.top, bottom: rect.bottom };
	}
}

function build(state: EditorState): DecorationSet {
	if (state.doc.length > 0) return Decoration.none;
	const conversion = conversionForState(state);
	const lines = conversion?.envelope.model.sections.length
		? ['No lyrics in this format', 'View retained details in Song']
		: conversion?.envelope.profile === 'musixmatch'
			? [placeholderGuidance]
			: placeholderLines(state.field(editorContextField)?.languagePack);
	return Decoration.set([
		// Inline at offset 0, as CodeMirror's own placeholder is, so the ghost
		// starts on the line the caret is already sitting on rather than above or
		// below it. `inline-block` is what then lets its rows stack.
		Decoration.widget({ widget: new DocumentPlaceholderWidget(lines), side: 1 }).range(0)
	]);
}

export const documentPlaceholderField = StateField.define<DecorationSet>({
	create: (state) => build(state),
	update(value, transaction) {
		const contextChanged = transaction.effects.some(
			(effect) => effect.is(setEditorContextEffect) || effect.is(setConversionStateEffect)
		);
		if (!transaction.docChanged && !contextChanged) return value;
		return build(transaction.state);
	},
	provide: (field) => EditorView.decorations.from(field)
});

/*
 * Muted rather than faded: a ghost at reduced opacity would sit on whatever the
 * editor's background happens to be and lose contrast unpredictably, and this
 * codebase does not carry states in `opacity` anywhere else either.
 *
 * Keep a natural-width inline box, as CodeMirror's placeholder does, but cap
 * its height at one line so the native caret stays one row tall. The remaining
 * ghost rows overflow visibly. An absolutely positioned widget lets Chromium
 * bulk insertion leave a nonterminal BR before it, which DOMReader correctly
 * reads as an extra lyric newline. A zero-width box has the same problem.
 */
export const documentPlaceholderTheme = EditorView.baseTheme({
	// Muted, not disabled: the ghost carries an instruction a first-time user has
	// to be able to read, and `--color-text-disabled` on `--color-surface` sits
	// under the 4.5:1 AA floor in both schemes (4.38:1 light, 3.61:1 dark).
	// Disabled is the tone for text nothing asks anyone to read. Muted clears it
	// at ~7.3:1 in both and is still plainly not the document's own ink.
	'.ll-placeholder': {
		display: 'inline-block',
		verticalAlign: 'top',
		height: '1lh',
		color: 'var(--color-text-muted)'
	},
	'.ll-placeholder-line': {
		display: 'block',
		whiteSpace: 'pre'
	}
});
