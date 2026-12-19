// Rules: docs/subsystems/shell.md (the editor's command tray).
import { Decoration, EditorView } from '@codemirror/view';

/**
 * The action tray floats over the top right corner of the lyrics, level with
 * the document's first line. That line is nearly always a section header, and
 * a header is where the editor writes beside the text: the linked scope, the
 * rename receipt and its two answers. Without room kept for the tray they run
 * under it, so the first line ends where the tray begins and what does not fit
 * wraps below the header instead.
 *
 * Only the first line pays for it. Any other line is under the tray only while
 * the document is scrolled, and a padding that followed the scroll would rewrap
 * lyrics as they pass.
 */
const firstLine = Decoration.set([Decoration.line({ class: 'll-tray-line' }).range(0)]);

/** The reading measure every line keeps (`.cm-line` in `create-editor.ts`). */
const measure = 'var(--space-1), calc(100% - var(--measure-editor))';

export const trayClearance = [
	EditorView.decorations.of(firstLine),
	EditorView.baseTheme({
		'.cm-line.ll-tray-line': {
			paddingInlineEnd: `max(${measure}, calc(var(--editor-actions-width, 0px) + 2 * var(--editor-actions-inset, 0px)))`
		},
		// The tray is a strip above the lyrics here, not a float over them
		// (`EditorActions.svelte`), so the line keeps its whole width.
		'@media (pointer: coarse) and (max-width: 68rem)': {
			'.cm-line.ll-tray-line': { paddingInlineEnd: `max(${measure})` }
		}
	})
];
