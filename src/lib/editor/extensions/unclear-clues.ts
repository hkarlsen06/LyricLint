// Rules: docs/subsystems/unclear-clues.md. Read it before changing this file, and update it with any behavior change.
import { StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import type { TextRange, UnclearClueMarks } from '#lib/core/types.js';
import { findUnclearLyrics } from '#lib/core/unclear-lyrics.js';
import { isEnglishLanguage } from '#lib/languages/language-tag.js';
import type { LyricEditorCallbacks, UnclearCluesRequest } from '../contracts.js';
import { editorCallbacksField, editorComposingField, editorContextField } from './editor-state.js';
import { FixPreviewWidget } from './fix-preview.js';
import { lyricSyncActive } from './lyric-sync.js';
import { formatAnchorTime } from './line-anchors.js';
import { unclearTimeAt } from './unclear-marks.js';
import { pressed } from './widget-press.js';

export const setClueMarksEffect = StateEffect.define<UnclearClueMarks | undefined>();

const clueMarksField = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(value, transaction) {
		if (transaction.docChanged) value = Decoration.none;
		for (const effect of transaction.effects) {
			if (!effect.is(setClueMarksEffect)) continue;
			const marks = effect.value;
			if (!marks) {
				value = Decoration.none;
				continue;
			}
			const { gap, rhyme, trying } = marks;
			value = Decoration.set(
				[
					Decoration.mark({
						class: trying ? 'll-fix-preview-remove' : 'll-clue-gap'
					}).range(gap.from, gap.to),
					...(rhyme
						? [Decoration.mark({ class: 'll-clue-rhyme' }).range(rhyme.from, rhyme.to)]
						: []),
					...(trying
						? [Decoration.widget({ widget: new FixPreviewWidget(trying), side: 1 }).range(gap.to)]
						: [])
				],
				true
			);
		}
		return value;
	},
	provide: (field) => EditorView.decorations.from(field)
});

/** The `[?]` on the caret's line, the nearest one where the line has several. */
function gapAt(state: EditorState, pos: number): TextRange | undefined {
	const line = state.doc.lineAt(pos);
	const nearest = findUnclearLyrics(line.text)
		.map((gap) => ({ from: line.from + gap.from, to: line.from + gap.to }))
		.sort((left, right) => Math.abs(left.from - pos) - Math.abs(right.from - pos))[0];
	return nearest;
}

/**
 * What the card needs to open over the gap on this line, or nothing where it
 * cannot: no `[?]`, other than English lyrics, or a sync run holding the keys.
 */
export function unclearCluesRequest(
	state: EditorState,
	pos: number,
	callbacks: LyricEditorCallbacks | undefined
): UnclearCluesRequest | undefined {
	// The word list is English.
	if (!isEnglishLanguage(state.field(editorContextField, false)?.language ?? '')) return undefined;
	if (lyricSyncActive(state)) return undefined;
	const range = gapAt(state, pos);
	if (!range) return undefined;
	const time = unclearTimeAt(state, range.from);
	return time !== undefined && callbacks?.onRequestMediaTime?.() !== undefined
		? { range, play: { time, label: formatAnchorTime(time) } }
		: { range };
}

class CluesButton extends WidgetType {
	eq(): boolean {
		return true;
	}

	toDOM(view: EditorView): HTMLElement {
		const button = document.createElement('button');
		button.type = 'button';
		button.className = 'button ll-clues-button';
		button.textContent = 'Clues';
		button.setAttribute('aria-label', 'Clues for this [?]');
		const run = () => {
			const callbacks = view.state.field(editorCallbacksField, false);
			const request = unclearCluesRequest(view.state, view.state.selection.main.head, callbacks);
			if (request) callbacks?.onUnclearCluesRequest?.(request);
		};
		// The caret stays on the gap's line, or the button leaves under the press.
		button.addEventListener('mousedown', (event) => event.preventDefault());
		button.addEventListener('click', run);
		pressed(button, run);
		return button;
	}

	ignoreEvent(): boolean {
		return true;
	}
}

/**
 * The way in from the lyrics: a button at the end of the caret's line while a
 * `[?]` is on it. Past the last word, so nothing sung moves when it arrives.
 */
const cluesButton = EditorView.decorations.compute(
	['doc', 'selection', editorContextField, editorComposingField, clueMarksField],
	(state) => {
		const { head } = state.selection.main;
		if (state.field(editorComposingField, false)) return Decoration.none;
		// Its card is open.
		if (state.field(clueMarksField).size > 0) return Decoration.none;
		if (!unclearCluesRequest(state, head, undefined)) return Decoration.none;
		return Decoration.set([
			Decoration.widget({ widget: new CluesButton(), side: 2 }).range(state.doc.lineAt(head).to)
		]);
	}
);

const cluesTheme = EditorView.baseTheme({
	'.ll-clues-button': {
		minHeight: 'var(--control-height-xs)',
		marginInlineStart: '1.5ch',
		padding: '0 var(--space-2)',
		verticalAlign: 'middle',
		fontFamily: 'var(--font-ui)',
		fontSize: 'var(--font-size-sm)',
		fontStyle: 'normal',
		cursor: 'pointer'
	},
	// A run holds the keys, and typing is refused until it ends.
	'&.ll-syncing .ll-clues-button': { display: 'none' },
	'.ll-clue-gap': {
		borderRadius: 'var(--radius-xs)',
		background: 'var(--color-fill-strong)'
	},
	'.ll-clue-rhyme': {
		textDecoration: 'underline',
		textDecorationColor: 'var(--color-accent)',
		textDecorationThickness: 'calc(2 * var(--border-width))',
		textUnderlineOffset: '0.25em',
		fontWeight: 'var(--font-weight-semibold)'
	},
	// A phone's line has no room after its last word, so the button would wrap
	// and push the lyrics down. Song's `Unclear lyrics` is the way in there.
	'@media (pointer: coarse)': {
		'.cm-line .button.ll-clues-button': { display: 'none' }
	}
});

export function unclearClues(): Extension {
	return [clueMarksField, cluesButton, cluesTheme];
}
