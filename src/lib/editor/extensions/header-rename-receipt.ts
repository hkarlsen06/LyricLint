// Rules: docs/subsystems/performers.md.
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { editorCallbacksField } from './editor-state.js';
import {
	headerRenameReceiptAction,
	headerRenameReceiptField,
	otherHeaders,
	reassignedSentence,
	type HeaderRenameReceipt
} from './header-rename.js';
import { pressed } from './widget-press.js';

/** The sentence the receipt reads, the same one the roster rename's notice uses. */
export function headerRenameReceiptText(receipt: HeaderRenameReceipt): string {
	return receipt.kind === 'reassigned'
		? reassignedSentence(receipt.reassignedTo ?? [receipt.displayName])
		: `Renamed ${receipt.previousName} to ${receipt.displayName} in ${otherHeaders(receipt.targets.length)}.`;
}

/** Carry out one of the receipt's answers and say what it did. */
export function answerHeaderRenameReceipt(view: EditorView, action: 'undo' | 'only-here'): boolean {
	const receipt = view.state.field(headerRenameReceiptField, false);
	const spec = headerRenameReceiptAction(view.state, action);
	if (!receipt || !spec || view.composing) return false;
	view.dispatch(spec);
	view.focus();
	const others = otherHeaders(receipt.targets.length);
	view.state
		.field(editorCallbacksField, false)
		?.onAnnouncement(
			action === 'undo'
				? `Rename undone. ${receipt.previousName} is back in this header and ${others}.`
				: `Only this header reads ${receipt.displayName}. ${receipt.previousName} is back in ${others}.`
		);
	return true;
}

/**
 * The receipt beside the edited header. It sits in the line's own flow after
 * the closing bracket, so it never covers a lyric, and it carries its answers
 * as buttons because the headers it changed are usually off screen.
 */
class HeaderRenameReceiptWidget extends WidgetType {
	constructor(
		readonly text: string,
		readonly answerable: boolean
	) {
		super();
	}

	eq(other: HeaderRenameReceiptWidget): boolean {
		return other.text === this.text && other.answerable === this.answerable;
	}

	toDOM(view: EditorView): HTMLElement {
		const receipt = document.createElement('span');
		receipt.className = 'll-rename-receipt';
		receipt.dataset.answerable = String(this.answerable);
		const text = document.createElement('span');
		text.className = 'll-rename-receipt-text';
		text.textContent = this.text;
		receipt.append(text);
		if (!this.answerable) return receipt;
		// The toolbar has an `Undo` of its own, so this one says what it undoes
		// to anyone who hears the two by name.
		for (const [label, action, name] of [
			['Undo', 'undo', 'Undo rename'],
			['Only this header', 'only-here', 'Only this header']
		] as const) {
			const button = document.createElement('button');
			button.type = 'button';
			button.className = 'button ll-rename-receipt-action';
			button.textContent = label;
			if (name !== label) button.setAttribute('aria-label', name);
			const run = () => answerHeaderRenameReceipt(view, action);
			// A press must not move the caret out of the name first: that would
			// be a selection change under the button being pressed.
			button.addEventListener('mousedown', (event) => event.preventDefault());
			button.addEventListener('click', run);
			pressed(button, run);
			receipt.append(button);
		}
		return receipt;
	}

	updateDOM(receipt: HTMLElement): boolean {
		if (receipt.dataset.answerable !== String(this.answerable)) return false;
		const text = receipt.querySelector('.ll-rename-receipt-text');
		if (!text) return false;
		text.textContent = this.text;
		return true;
	}

	ignoreEvent(): boolean {
		return true;
	}
}

export const headerRenameReceiptDecorations = EditorView.decorations.compute(
	[headerRenameReceiptField],
	(state): DecorationSet => {
		const receipt = state.field(headerRenameReceiptField, false);
		if (!receipt) return Decoration.none;
		const line = state.doc.lineAt(Math.min(receipt.source.to, state.doc.length));
		return Decoration.set([
			Decoration.widget({
				widget: new HeaderRenameReceiptWidget(
					headerRenameReceiptText(receipt),
					receipt.kind === 'renamed'
				),
				// After the caret, and ahead of the linked-section marker, whose
				// scope label fills whatever the line has left.
				side: 0.5
			}).range(line.to)
		]);
	}
);

export const headerRenameReceiptTheme = EditorView.baseTheme({
	'.ll-rename-receipt': {
		display: 'inline-flex',
		flexWrap: 'wrap',
		alignItems: 'center',
		gap: 'var(--space-1) var(--space-2)',
		maxInlineSize: '100%',
		marginInlineStart: '2ch',
		verticalAlign: 'middle',
		color: 'var(--color-text-muted)',
		fontFamily: 'var(--font-ui)',
		fontSize: 'var(--font-size-sm)',
		fontStyle: 'normal',
		fontWeight: 'var(--font-weight-regular)',
		lineHeight: 'var(--line-height-ui)',
		whiteSpace: 'normal'
	},
	// Compact enough to share the header's line without making it taller.
	'.ll-rename-receipt .ll-rename-receipt-action': {
		minHeight: 'var(--control-height-xs)',
		padding: '0 var(--space-2)',
		fontFamily: 'inherit',
		fontSize: 'inherit',
		cursor: 'pointer'
	},
	// The shared touch floor, restated: the compact rule above outranks it.
	'@media (pointer: coarse)': {
		'.ll-rename-receipt .ll-rename-receipt-action': {
			minHeight: 'var(--control-height-touch)',
			minWidth: 'var(--control-height-touch)',
			padding: '0 var(--space-3)'
		}
	}
});
