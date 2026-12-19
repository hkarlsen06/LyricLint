import { history, redo, undo } from '@codemirror/commands';
import { EditorState, Transaction } from '@codemirror/state';
import type { TransactionSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import {
	importDocument,
	renderProfile,
	resolveDecision,
	type ConversionAction,
	type ConversionDocument
} from '#lib/conversion/index.js';
import { resolveLinkDecision } from '#lib/conversion/links.js';
import { createConversionEnvelope } from '#lib/persistence/conversion.js';
import { profilePolicyVersions } from '#lib/profiles/versions.js';
import type { LyricEditorCallbacks } from './contracts.js';
import { conversionScopeField } from './extensions/conversion-scope.js';
import {
	conversionForState,
	conversionState,
	dispatchConversionAction
} from './extensions/conversion-state.js';
import {
	editorCallbacksField,
	editorComposingField,
	editorContextField,
	editorRevisionField
} from './extensions/editor-state.js';
import {
	keepLinkedEditHere,
	linkedEditField,
	linkedEdits,
	linkedEditSummary
} from './extensions/linked-edit.js';
import {
	linkHolesField,
	sectionLinkCompositionField,
	sectionLinkField,
	sectionLinkHistory,
	sectionLinkMirror,
	sectionLinkScope,
	sectionPassageField,
	typeOnlyHereField
} from './extensions/section-links.js';

const CHORUS = 'Hold on tight\nCarry me home';
const VERSE = 'Radio is playing\nHands are warm';

/**
 * A Musixmatch draft as Song and Linking leave it: every stanza that opens
 * `Hold on tight` tagged Chorus and linked, and (with `verses`) every other
 * stanza tagged Verse.
 */
function linkedDraft(text: string, verses = false) {
	const imported = importDocument({ text, profile: 'musixmatch', language: 'en' });
	if (!imported.ok) throw new Error(imported.refusal.message);
	let document: ConversionDocument = imported.value;
	const projected = () => {
		const projection = renderProfile(document, 'musixmatch');
		if (!projection.ok) throw new Error(projection.refusal.message);
		return projection.value;
	};
	let at = 0;
	for (const stanza of text.split('\n\n')) {
		const chorus = stanza.startsWith('Hold on tight');
		if (chorus || verses) {
			const next = resolveDecision(document, projected(), {
				kind: 'insertSection',
				at,
				type: chorus ? 'Chorus' : 'Verse'
			});
			if (!next.ok) throw new Error(next.refusal.message);
			document = next.value.document;
		}
		at += stanza.length + 2;
	}
	const choruses = document.sections
		.filter((section) => section.type === 'Chorus')
		.map((section) => section.id);
	const linked = resolveLinkDecision(document, projected(), {
		kind: 'linkSections',
		sectionIds: choruses
	});
	if (!linked.ok) throw new Error(linked.refusal.message);
	return {
		envelope: createConversionEnvelope(linked.value.document, 'musixmatch', profilePolicyVersions),
		choruses
	};
}

/**
 * A Musixmatch draft's linking extensions on a bare editor state, with the
 * history a real editor has. The view is only what the commands under test
 * read: a state and a dispatch.
 */
function draft(text: string, verses = false) {
	const { envelope, choruses } = linkedDraft(text, verses);
	const announced: string[] = [];
	const refused: string[] = [];
	const callbacks: LyricEditorCallbacks = {
		onSnapshot: () => {},
		onAssignRequest: () => {},
		onSectionHeaderRequest: () => {},
		onDiagnosticActivate: () => {},
		onAnnouncement: (message) => announced.push(message),
		onRefusal: (message) => refused.push(message)
	};
	let state = EditorState.create({
		doc: envelope.projectionText,
		extensions: [
			history(),
			editorContextField.init(() => ({
				language: 'en',
				performers: [],
				ruleSetVersion: 'conversion-linked-test'
			})),
			editorCallbacksField.init(() => callbacks),
			editorRevisionField,
			editorComposingField,
			conversionState(envelope),
			conversionScopeField,
			sectionLinkField,
			linkHolesField,
			sectionPassageField,
			sectionLinkCompositionField,
			typeOnlyHereField,
			sectionLinkHistory,
			sectionLinkMirror(),
			linkedEdits()
		]
	});
	const view = {
		get state() {
			return state;
		},
		dispatch(...input: (Transaction | TransactionSpec)[]) {
			const first = input[0];
			state = (first instanceof Transaction ? first : state.update(...(input as TransactionSpec[])))
				.state;
		}
	} as EditorView;
	const doc = () => state.doc.toString();
	/** Which stanzas the choruses are. An edit to one changes its words and not its place. */
	const places = text
		.split('\n\n')
		.flatMap((stanza, index) => (stanza.startsWith('Hold on tight') ? [index] : []));
	/** The `number`th chorus, as the document holds it. */
	const chorus = (number: number): string => doc().split('\n\n')[places[number - 1]!]!;
	/** Where the `number`th chorus starts in the lyrics. */
	const startOf = (number: number): number =>
		doc()
			.split('\n\n')
			.slice(0, places[number - 1]!)
			.reduce((at, stanza) => at + stanza.length + 2, 0);
	/** The end of the `number`th chorus's last line. */
	const endOf = (number: number) => startOf(number) + chorus(number).length;
	const caret = (at: number) => view.dispatch({ selection: { anchor: at } });
	const type = (insert: string, userEvent = 'input.type') => {
		const { from, to } = state.selection.main;
		view.dispatch({
			changes: { from, to, insert },
			selection: { anchor: from + insert.length },
			userEvent
		});
	};
	const backspace = () => {
		const at = state.selection.main.head;
		view.dispatch({
			changes: { from: at - 1, to: at },
			selection: { anchor: at - 1 },
			userEvent: 'delete.backward'
		});
	};
	const marked = (): number[] => {
		const lines: number[] = [];
		const cursor = state.field(linkedEditField).marks.iter();
		while (cursor.value) {
			lines.push(state.doc.lineAt(cursor.from).number);
			cursor.next();
		}
		return lines;
	};
	return {
		view,
		choruses,
		state: () => state,
		doc,
		chorus,
		startOf,
		endOf,
		caret,
		type,
		backspace,
		marked,
		announced,
		refused,
		model: () => conversionForState(state)!.envelope.model,
		recovery: () => conversionForState(state)?.recovery,
		summary: () => linkedEditSummary(state),
		scope: () => sectionLinkScope(state),
		undo: () => undo(view),
		redo: () => redo(view),
		keep: () => keepLinkedEditHere(view),
		act: (action: ConversionAction) =>
			dispatchConversionAction(view, action, state.field(editorRevisionField))
	};
}

/** Three choruses with an untagged verse after the first two. */
const SONG = [CHORUS, VERSE, CHORUS, VERSE, CHORUS].join('\n\n');

describe('a Musixmatch receipt and a later change to the links', () => {
	it('ends when a section is unlinked, and comes back when that is undone', () => {
		const { caret, type, startOf, summary, act, choruses, undo, redo, keep, chorus, model } =
			draft(SONG);
		caret(startOf(1) + 'Hold'.length);
		type('s');
		expect(summary()?.message).toBe('Also changed Chorus 2 and Chorus 3');

		expect(act({ kind: 'unlinkSection', sectionId: choruses[2]! })).toEqual({ ok: true });
		expect(model().links[0]?.sectionIds).toHaveLength(2);
		expect(summary()).toBeUndefined();

		undo();
		expect(model().links[0]?.sectionIds).toHaveLength(3);
		expect(summary()?.message).toBe('Also changed Chorus 2 and Chorus 3');
		redo();
		expect(model().links[0]?.sectionIds).toHaveLength(2);
		expect(summary()).toBeUndefined();

		undo();
		keep();
		expect([1, 2, 3].map(chorus)).toEqual([
			'Holds on tight\nCarry me home',
			'Hold on tight\nCarry me home',
			'Hold on tight\nCarry me home'
		]);
		expect(summary()).toMatchObject({ message: 'Kept only in Chorus 1', kept: true });
	});
});

describe('the Musixmatch marks on lines undo has put back', () => {
	it('go each time the edit is undone, and return each time it is redone', () => {
		const { caret, type, startOf, undo, redo, marked, summary, doc } = draft(SONG);
		const before = doc();
		caret(startOf(1) + 'Hold'.length);
		type('s');
		const lines = marked();
		expect(lines).toHaveLength(2);

		undo();
		expect(doc()).toBe(before);
		expect(marked()).toEqual([]);
		redo();
		expect(marked()).toEqual(lines);

		undo();
		expect(doc()).toBe(before);
		expect(marked()).toEqual([]);
		expect(summary()).toBeUndefined();
		redo();
		expect(marked()).toEqual(lines);
		expect(summary()?.message).toBe('Also changed Chorus 2 and Chorus 3');
	});
});
