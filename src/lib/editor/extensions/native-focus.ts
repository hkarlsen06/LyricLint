import { EditorView } from '@codemirror/view';

/**
 * CodeMirror skips writing the native selection when its record of it already matches the
 * state. That record updates on `selectionchange`, which the browser sends late, so focus that
 * leaves for a field and comes straight back finds an old record while the browser has put the
 * caret at the start of the lyrics.
 */
function restoreNativeSelection(view: EditorView) {
	const native = view.contentDOM.ownerDocument.getSelection();
	if (!native) return;
	const { anchor, head } = view.state.selection.main;
	const at = (node: Node | null, offset: number) =>
		node && view.contentDOM.contains(node) ? view.posAtDOM(node, offset) : undefined;
	if (
		at(native.anchorNode, native.anchorOffset) === anchor &&
		at(native.focusNode, native.focusOffset) === head
	) {
		return;
	}
	const from = view.domAtPos(anchor);
	const to = view.domAtPos(head);
	native.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
}

/** Native keyboard entry needs the same synchronous selection handoff as editor commands. */
export function nativeEditorFocus() {
	let pointerEntry = false;
	return EditorView.domEventHandlers({
		pointerdown() {
			pointerEntry = true;
		},
		pointercancel() {
			pointerEntry = false;
		},
		blur() {
			pointerEntry = false;
		},
		focus(_event, view) {
			// Pointer entry owns a new placement; composition owns its native selection.
			if (!pointerEntry && !view.compositionStarted) {
				view.focus();
				restoreNativeSelection(view);
			}
			pointerEntry = false;
		}
	});
}
