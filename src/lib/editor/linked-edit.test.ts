import { history, redo, undo } from '@codemirror/commands';
import { EditorState, Transaction } from '@codemirror/state';
import type { Extension, TransactionSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { englishLanguagePack } from '#lib/languages/en.js';
import type { LyricEditorCallbacks } from './contracts.js';
import { conversionState } from './extensions/conversion-state.js';
import {
	editorCallbacksField,
	editorComposingField,
	editorContextField,
	editorRevisionField,
	setComposingEffect
} from './extensions/editor-state.js';
import { legendCleanupFilter, voicesInFlightField } from './extensions/legend-cleanup.js';
import {
	keepLinkedEditHere,
	linkedEditField,
	linkedEdits,
	linkedEditSummary
} from './extensions/linked-edit.js';
import {
	keepOnlyHereAnnotation,
	linkHolesField,
	linkSections,
	sectionLinkCompositionField,
	sectionLinkField,
	sectionLinkHistory,
	sectionLinkMirror,
	sectionLinkScope,
	sectionLinksFor,
	sectionPassageField,
	typeOnlyHereField
} from './extensions/section-links.js';

/**
 * A Genius draft's linking extensions on a bare editor state, in the order
 * `create-editor.ts` registers them, with the history a real editor has. The
 * view is only what the commands under test read: a state and a dispatch.
 */
function draft(text: string, links: (text: string) => number[][], extra: Extension[] = []) {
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
	const extensions = [
		history(),
		editorContextField.init(() => ({
			language: 'en',
			languagePack: englishLanguagePack,
			performers: [],
			ruleSetVersion: 'linked-edit-test'
		})),
		editorCallbacksField.init(() => callbacks),
		editorRevisionField,
		editorComposingField,
		conversionState(),
		voicesInFlightField,
		legendCleanupFilter(),
		sectionLinkCompositionField,
		typeOnlyHereField,
		sectionLinkHistory,
		sectionLinkMirror(),
		linkedEdits(),
		...extra
	];
	let state = EditorState.create({
		doc: text,
		extensions: [...extensions, sectionLinkField, linkHolesField, sectionPassageField]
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
	for (const headers of links(text)) linkSections(view, { headers });
	// The links are the draft's starting point, with nothing to undo behind them.
	const linked = state;
	state = EditorState.create({
		doc: text,
		extensions: [
			...extensions,
			sectionLinkField.init(() => linked.field(sectionLinkField)),
			linkHolesField.init(() => linked.field(linkHolesField)),
			sectionPassageField.init(() => linked.field(sectionPassageField))
		]
	});
	const doc = () => state.doc.toString();
	/** One section exactly as the document holds it, header included. */
	const section = (header: string, nth = 0): string => {
		let from = -1;
		for (let index = 0; index <= nth; index++) from = doc().indexOf(header, from + 1);
		const next = doc().indexOf('\n\n[', from);
		return doc().slice(from, next < 0 ? doc().length : next);
	};
	const caret = (at: number) => view.dispatch({ selection: { anchor: at } });
	/** Text typed at the caret, or over the selection, as one key or one paste delivers it. */
	const type = (insert: string, userEvent = 'input.type') => {
		const { from, to } = state.selection.main;
		view.dispatch({
			changes: { from, to, insert },
			selection: { anchor: from + insert.length },
			userEvent
		});
	};
	const remove = (from: number, to: number) =>
		view.dispatch({
			changes: { from, to },
			selection: { anchor: from },
			userEvent: 'delete.backward'
		});
	/** The numbers of the lines that carry a linked-edit mark. */
	const marked = (): number[] => {
		const lines: number[] = [];
		const cursor = state.field(linkedEditField).marks.iter();
		while (cursor.value) {
			lines.push(state.doc.lineAt(cursor.from).number);
			cursor.next();
		}
		return lines;
	};
	const lineOf = (needle: string, from = 0) => state.doc.lineAt(doc().indexOf(needle, from)).number;
	return {
		view,
		state: () => state,
		doc,
		section,
		caret,
		type,
		remove,
		marked,
		lineOf,
		announced,
		refused,
		summary: () => linkedEditSummary(state),
		scope: () => sectionLinkScope(state),
		links: () => sectionLinksFor(state),
		undo: () => undo(view),
		redo: () => redo(view),
		keep: () => keepLinkedEditHere(view),
		compose(insert: string) {
			const { from } = state.selection.main;
			view.dispatch({
				effects: setComposingEffect.of(true),
				annotations: Transaction.addToHistory.of(false)
			});
			let typed = '';
			for (const character of insert) {
				view.dispatch({
					changes: { from, to: from + typed.length, insert: typed + character },
					selection: { anchor: from + typed.length + character.length },
					userEvent: 'input.type.compose'
				});
				typed += character;
			}
			view.dispatch({ effects: setComposingEffect.of(false) });
		}
	};
}

const headersOf =
	(pattern: RegExp) =>
	(text: string): number[][] => [[...text.matchAll(pattern)].map((match) => match.index)];

const DUET = '[Chorus: Avery & <i>Blair</i>]';

describe('Keep only here and the headers of a link', () => {
	it('leaves the other copy’s header and the link as they were', () => {
		const song = [DUET, 'Hold on', '', DUET, 'Hold on'].join('\n');
		const { caret, type, keep, doc, section, summary, scope, marked, announced, links } = draft(
			song,
			headersOf(/^\[Chorus[^\]]*\]/gmu)
		);
		caret(song.indexOf('Hold on') + 'Hold on'.length);
		type(' <i>ooh</i>');
		expect(section(DUET, 1)).toBe(`${DUET}\nHold on <i>ooh</i>`);
		expect(summary()?.message).toBe('Also changed Chorus 2');
		expect(marked()).toHaveLength(1);

		keep();

		// The other copy reads exactly as before the run, header included.
		expect(doc()).toBe([DUET, 'Hold on <i>ooh</i>', '', DUET, 'Hold on'].join('\n'));
		expect(announced.at(-1)).toBe('Kept only in Chorus 1. Chorus 2 read as before.');
		expect(summary()).toMatchObject({ message: 'Kept only in Chorus 1', kept: true });
		expect(marked()).toEqual([]);
		// The link still has its passages: a key in the other copy reaches this one.
		expect(links()[0]?.passages?.length).toBeGreaterThan(0);
		caret(doc().lastIndexOf('Hold on') + 'Hold'.length);
		expect(scope()?.scope.label).toBe('Also edits Chorus 1');
		type('s');
		expect(doc()).toBe([DUET, 'Holds on <i>ooh</i>', '', DUET, 'Holds on'].join('\n'));
	});

	it('keeps the header the edit left the typing section, and never names that section', () => {
		const song = [DUET, 'Hold on <i>ooh</i>', '', DUET, 'Hold on <i>ooh</i>'].join('\n');
		const { remove, keep, doc, summary, caret, marked, scope } = draft(
			song,
			headersOf(/^\[Chorus[^\]]*\]/gmu)
		);
		const from = song.indexOf(' <i>ooh</i>');
		caret(from + ' <i>ooh</i>'.length);
		remove(from, from + ' <i>ooh</i>'.length);
		// The voice left both choruses, and its legend name with it.
		expect(doc()).toBe(['[Chorus: Avery]', 'Hold on', '', '[Chorus: Avery]', 'Hold on'].join('\n'));
		expect(summary()?.message).toBe('Also changed Chorus 2');
		expect(summary()?.names).toEqual(['Chorus 2']);
		// Marks are for the other copy's lines: its header and its lyric.
		expect(marked()).toEqual([4, 5]);

		keep();

		expect(doc()).toBe(['[Chorus: Avery]', 'Hold on', '', DUET, 'Hold on <i>ooh</i>'].join('\n'));
		expect(summary()).toMatchObject({ message: 'Kept only in Chorus 1', kept: true });
		expect(marked()).toEqual([]);
		caret(doc().lastIndexOf('Hold on') + 'Hold'.length);
		expect(scope()?.scope.label).toBe('Also edits Chorus 1');
	});

	it('carries the kept passages and the marks through a change a later filter adds', () => {
		const song = ['[Chorus 1]', 'Hold on', '', '[Chorus 2]', 'Hold on'].join('\n');
		const intro = '[Intro]\nLa la\n\n';
		const { caret, type, keep, doc, scope, marked, links } = draft(
			song,
			headersOf(/^\[Chorus \d\]/gmu),
			[
				EditorState.transactionFilter.of((transaction) =>
					transaction.annotation(keepOnlyHereAnnotation)
						? [transaction, { changes: { from: 0, insert: intro }, sequential: true }]
						: transaction
				)
			]
		);
		caret(song.indexOf('Hold on') + 'Hold on'.length);
		type(' tight');
		expect(marked()).toEqual([5]);

		keep();

		expect(doc()).toBe(
			`${intro}${['[Chorus 1]', 'Hold on tight', '', '[Chorus 2]', 'Hold on'].join('\n')}`
		);
		expect(marked()).toEqual([]);
		// The passages moved down with the lyrics, so the link still mirrors.
		expect(links()[0]?.passages?.length).toBeGreaterThan(0);
		caret(doc().lastIndexOf('Hold on') + 'Hold'.length);
		expect(scope()?.scope.label).toBe('Also edits Chorus 1');
		type('s');
		expect(doc()).toBe(
			`${intro}${['[Chorus 1]', 'Holds on tight', '', '[Chorus 2]', 'Holds on'].join('\n')}`
		);
	});
});
