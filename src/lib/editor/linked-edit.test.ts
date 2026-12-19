import { history, redo, undo } from '@codemirror/commands';
import { EditorState, Transaction } from '@codemirror/state';
import type { Extension, TransactionSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { englishLanguagePack } from '#lib/languages/en.js';
import type { LyricEditorCallbacks } from './contracts.js';
import {
	conversionForState,
	conversionState,
	switchEditorProfile
} from './extensions/conversion-state.js';
import {
	editorCallbacksField,
	editorComposingField,
	editorContextField,
	editorRevisionField,
	setComposingEffect
} from './extensions/editor-state.js';
import { legendCleanupFilter } from './extensions/legend-cleanup.js';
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
	typeOnlyHere,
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
	/**
	 * The numbers of the lines that carry a linked-edit mark, as the gutter
	 * draws them: a mark stands at its line's start, and one anywhere else is
	 * on no line.
	 */
	const marked = (): number[] => {
		const lines: number[] = [];
		const cursor = state.field(linkedEditField).marks.iter();
		while (cursor.value) {
			const line = state.doc.lineAt(cursor.from);
			if (line.from === cursor.from) lines.push(line.number);
			cursor.next();
		}
		return lines;
	};
	/** How many marks the field holds, drawn or not. */
	const marks = (): number => state.field(linkedEditField).marks.size;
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
		marks,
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

const VERSED = [
	'[Chorus 1]',
	'Hold on',
	'',
	'[Verse 1]',
	'Radio is playing',
	'',
	'[Chorus 2]',
	'Hold on',
	'',
	'[Verse 2]',
	'Radio is playing'
].join('\n');

describe('a receipt and a later change to the links', () => {
	/** Two linked choruses, two unlinked verses, and `X` typed into the first chorus. */
	function mirrored() {
		const editor = draft(VERSED, headersOf(/^\[Chorus \d\]/gmu));
		editor.caret(VERSED.indexOf('Hold on') + 'Hold on'.length);
		editor.type('X');
		expect(editor.summary()?.message).toBe('Also changed Chorus 2');
		const verses = () => [...editor.doc().matchAll(/^\[Verse \d\]/gmu)].map((match) => match.index);
		return { ...editor, verses };
	}

	it('ends when sections are linked from the Linking tab, so neither answer acts on that link', () => {
		const { view, verses, summary, keep, refused, doc, caret, scope, type, links } = mirrored();
		linkSections(view, { headers: verses() });
		expect(links()).toHaveLength(2);
		expect(summary()).toBeUndefined();

		const before = doc();
		keep();
		expect(refused).toHaveLength(1);
		expect(doc()).toBe(before);
		// The verse link has its passages: a key in one verse reaches the other.
		caret(doc().indexOf('Radio') + 'Radio'.length);
		expect(scope()?.scope.label).toBe('Also edits Verse 2');
		type('s');
		expect(doc().match(/Radios is playing/gu)).toHaveLength(2);
	});

	it('comes back when that change is undone, and goes again when it is redone', () => {
		const { view, verses, summary, undo, redo, keep, doc, links, section } = mirrored();
		linkSections(view, { headers: verses() });
		expect(summary()).toBeUndefined();

		undo();
		expect(links()).toHaveLength(1);
		expect(summary()?.message).toBe('Also changed Chorus 2');
		redo();
		expect(links()).toHaveLength(2);
		expect(summary()).toBeUndefined();

		undo();
		keep();
		expect(section('[Chorus 1]')).toBe('[Chorus 1]\nHold onX');
		expect(section('[Chorus 2]')).toBe('[Chorus 2]\nHold on');
		expect(summary()).toMatchObject({ message: 'Kept only in Chorus 1', kept: true });
		expect(doc().match(/X/gu)).toHaveLength(1);
	});

	it('ends when a section leaves the link, and when the link is taken apart', () => {
		for (const alone of [true, false]) {
			const { view, summary, links, doc } = mirrored();
			const second = doc().indexOf('[Chorus 2]');
			linkSections(view, alone ? { headers: [second] } : { headers: [], unlink: [second] });
			expect(links()).toHaveLength(0);
			expect(summary()).toBeUndefined();
		}
	});

	it('stays through a caret move and through the mode switch, which change no link', () => {
		const { view, caret, summary, doc } = mirrored();
		caret(doc().indexOf('Radio'));
		expect(summary()?.message).toBe('Also changed Chorus 2');
		typeOnlyHere(view, 0);
		expect(summary()?.message).toBe('Also changed Chorus 2');
	});
});

const THREE = [1, 2, 3]
	.map((number) => [`[Chorus ${number}]`, 'Hold on', 'Carry me home'].join('\n'))
	.join('\n\n');

describe('the scope on the line below a linked section', () => {
	const choruses = headersOf(/^\[Chorus \d\]/gmu);
	const lastLineEnd = (text: string) => text.indexOf('Carry me home') + 'Carry me home'.length;

	it('names the copies a lyric typed there will reach, before the key', () => {
		const { caret, type, scope, doc, section, summary } = draft(THREE, choruses);
		caret(lastLineEnd(THREE));
		expect(scope()?.scope.label).toBe('Typing also edits Chorus 2 and Chorus 3');
		// The break stays in this section, to leave room for a new one.
		type('\n', 'input');
		expect(doc().match(/Carry me home\n\n/gu)).toHaveLength(2);

		const below = scope();
		expect(below).toMatchObject({ header: 0, name: 'Chorus 1', local: false });
		expect(below?.peers).toEqual([doc().indexOf('[Chorus 2]'), doc().indexOf('[Chorus 3]')]);
		// Typing reaches both copies. Backspace and Delete take back only this section's break.
		expect(below?.scope.label).toBe('Typing also edits Chorus 2 and Chorus 3');
		expect(below?.scope.keys).toEqual([
			{ key: 'Backspace', reach: 'only this section' },
			{ key: 'Delete', reach: 'only this section' }
		]);

		type('N');
		for (const number of [1, 2, 3])
			expect(section(`[Chorus ${number}]`)).toBe(`[Chorus ${number}]\nHold on\nCarry me home\nN`);
		expect(summary()?.message).toBe('Also changed Chorus 2 and Chorus 3');
	});

	it('says so when the line would stay in this section, and nothing where it is no part of it', () => {
		// The third chorus ends on words of its own, so its ending is not shared.
		const varied = THREE.replace(/Carry me home$/u, 'Carry me home again');
		const own = draft(varied, choruses);
		own.caret(varied.length);
		own.type('\n', 'input');
		expect(own.scope()).toMatchObject({ name: 'Chorus 3', peers: [] });
		expect(own.scope()?.scope.label).toBe('Only this section');
		own.type('N');
		expect(own.doc().match(/\nN/gu)).toHaveLength(1);

		// With the mode on, the line below is this section's alone.
		const local = draft(THREE, choruses);
		typeOnlyHere(local.view, 0);
		local.caret(lastLineEnd(THREE));
		local.type('\n', 'input');
		expect(local.scope()).toMatchObject({ name: 'Chorus 1', local: true });
		expect(local.scope()?.scope.label).toBe('Editing this section only');

		// A second blank line starts something else: a lyric there joins no linked section.
		const apart = draft(THREE, choruses);
		apart.caret(lastLineEnd(THREE));
		apart.type('\n', 'input');
		apart.type('\n', 'input');
		expect(apart.scope()).toBeUndefined();
		apart.type('N');
		expect(apart.doc().match(/\nN/gu)).toHaveLength(1);
	});
});

describe('the marks on lines undo has put back', () => {
	const choruses = headersOf(/^\[Chorus \d\]/gmu);
	const end = THREE.indexOf('Hold on') + 'Hold on'.length;

	it('go each time the edit is undone, and return each time it is redone', () => {
		const { caret, type, undo, redo, marked, summary, doc } = draft(THREE, choruses);
		caret(end);
		type('X');
		const lines = marked();
		expect(lines).toHaveLength(2);

		undo();
		expect(doc()).toBe(THREE);
		expect(marked()).toEqual([]);
		redo();
		expect(marked()).toEqual(lines);
		expect(summary()?.message).toBe('Also changed Chorus 2 and Chorus 3');

		// The second time round the lines are the mirror's again, and then nobody's.
		undo();
		expect(doc()).toBe(THREE);
		expect(marked()).toEqual([]);
		expect(summary()).toBeUndefined();
		redo();
		expect(marked()).toEqual(lines);
		expect(summary()?.message).toBe('Also changed Chorus 2 and Chorus 3');
	});

	it('go with a composed edit, whose commit joins the keys before it', () => {
		const { caret, compose, undo, redo, marked, doc } = draft(THREE, choruses);
		caret(end);
		compose('ab');
		expect(doc().match(/Hold onab/gu)).toHaveLength(3);
		const lines = marked();
		expect(lines).toHaveLength(2);

		undo();
		expect(doc()).toBe(THREE);
		expect(marked()).toEqual([]);
		redo();
		expect(marked()).toEqual(lines);
		undo();
		expect(marked()).toEqual([]);
	});
});

describe('a mark and the line it is on', () => {
	/**
	 * A word typed in Chorus 1 marks the line in the two copies. Chorus 2 is
	 * then edited on its own, so what happens to its marked line is that edit's
	 * and not a second mirror's.
	 */
	function copies() {
		const song = draft(THREE, headersOf(/^\[Chorus \d\]/gmu));
		song.caret(THREE.indexOf('Hold on') + 'Hold on'.length);
		song.type('X');
		expect(song.marked()).toEqual([6, 10]);
		typeOnlyHere(song.view, song.doc().indexOf('[Chorus 2]'));
		const line = () => song.state().doc.line(6);
		expect(line().text).toBe('Hold onX');
		return { ...song, line };
	}

	it('goes with a deleted line, and is not handed to the line that takes its place', () => {
		const { caret, remove, line, marked, marks, state, undo } = copies();
		// The caret goes there first, which makes the deletion an undo step of its own.
		caret(line().from);
		remove(line().from, line().to + 1);
		expect(state().doc.line(6).text).toBe('Carry me home');
		expect(marked()).toEqual([9]);
		expect(marks()).toBe(1);
		// The line comes back as the mirror left it, mark included.
		undo();
		expect(state().doc.line(6).text).toBe('Hold onX');
		expect(marked()).toEqual([6, 10]);

		const above = copies();
		above.remove(above.line().from - 1, above.line().to);
		expect(above.state().doc.line(6).text).toBe('Carry me home');
		expect(above.marked()).toEqual([9]);
	});

	it('goes with an empty line that is closed up from either side', () => {
		for (const backward of [true, false]) {
			const { caret, type, line, remove, marked, marks, state } = copies();
			// The copy's marked line is emptied, which leaves the mark on an empty line.
			remove(line().from, line().to);
			expect(marked()).toEqual([6, 10]);
			const at = line().from;
			if (backward) remove(at - 1, at);
			else remove(at, at + 1);
			expect(state().doc.line(6).text).toBe('Carry me home');
			expect(marked()).toEqual([9]);
			expect(marks()).toBe(1);
			caret(at);
			type('N');
			expect(marked()).toEqual([9]);
		}
	});

	it('goes when its line becomes the end of the line above', () => {
		const { remove, line, marked, marks, state } = copies();
		remove(line().from - 1, line().from);
		expect(state().doc.line(5).text).toBe('[Chorus 2]Hold onX');
		expect(marked()).toEqual([9]);
		expect(marks()).toBe(1);
	});

	it('stays on its line through text typed at the line’s start', () => {
		const { caret, type, line, marked, state } = copies();
		caret(line().from);
		type('Oh ');
		expect(state().doc.line(6).text).toBe('Oh Hold onX');
		expect(marked()).toEqual([6, 10]);
		// A break typed there moves the words down a line, and the mark with them.
		caret(line().from);
		type('\n', 'input');
		expect(state().doc.line(7).text).toBe('Oh Hold onX');
		expect(marked()).toEqual([7, 11]);
	});

	it('stays through a word deleted at the line’s start, and through a line deleted above', () => {
		const { remove, line, marked, state } = copies();
		remove(line().from, line().from + 'Hold '.length);
		expect(state().doc.line(6).text).toBe('onX');
		expect(marked()).toEqual([6, 10]);
		// The header line above goes, break and all: the marked line moves up as itself.
		const header = state().doc.line(5);
		remove(header.from, header.to + 1);
		expect(state().doc.line(5).text).toBe('onX');
		expect(marked()).toEqual([5, 9]);
	});
});

describe('Keep only here in a Genius draft that carries a conversion state', () => {
	it('puts the copies back, keeps the link and leaves the draft out of recovery', () => {
		const { view, state, caret, type, keep, doc, section, summary, marked, links, scope } = draft(
			THREE,
			headersOf(/^\[Chorus \d\]/gmu)
		);
		// Switched to Musixmatch and back, the draft keeps its conversion model beside the lyrics.
		expect(switchEditorProfile(view, 'musixmatch')).toEqual({ ok: true });
		expect(switchEditorProfile(view, 'genius')).toEqual({ ok: true });
		expect(doc()).toBe(THREE);
		expect(conversionForState(state())?.envelope.profile).toBe('genius');

		caret(doc().indexOf('Hold on') + 'Hold on'.length);
		type('X');
		expect(summary()?.message).toBe('Also changed Chorus 2 and Chorus 3');
		expect(keep()).toBe(true);

		expect(section('[Chorus 1]')).toBe('[Chorus 1]\nHold onX\nCarry me home');
		for (const number of [2, 3])
			expect(section(`[Chorus ${number}]`)).toBe(`[Chorus ${number}]\nHold on\nCarry me home`);
		expect(summary()).toMatchObject({ message: 'Kept only in Chorus 1', kept: true });
		expect(marked()).toEqual([]);
		expect(conversionForState(state())?.recovery).toBeUndefined();
		// The link still has its passages: the kept word is this section's, the rest is shared.
		expect(links()[0]?.passages?.length).toBeGreaterThan(0);
		expect(scope()?.scope.label).toBe('Typing only in this section');
		caret(doc().indexOf('Carry me home', doc().indexOf('[Chorus 2]')) + 'Carry'.length);
		type('s');
		expect(doc().match(/Carrys me home/gu)).toHaveLength(3);
	});
});

describe('Edit this section only in a Genius draft that carries a conversion state', () => {
	// The draft's model restates the links beside every edit. That restatement
	// is the model following the edit, not links arriving from somewhere else,
	// so the mode the writer switched on is still on for the next key.
	it('stays on from one key to the next, wherever in the section the next key lands', () => {
		const { view, state, caret, type, doc, section, scope, summary } = draft(
			THREE,
			headersOf(/^\[Chorus \d\]/gmu)
		);
		expect(switchEditorProfile(view, 'musixmatch')).toEqual({ ok: true });
		expect(switchEditorProfile(view, 'genius')).toEqual({ ok: true });
		expect(conversionForState(state())?.envelope.profile).toBe('genius');

		expect(typeOnlyHere(view, 0)).toBe(true);
		caret(doc().indexOf('Hold on') + 'Hold on'.length);
		expect(scope()?.scope.label).toBe('Editing this section only');
		type('X');
		expect(scope()).toMatchObject({ local: true, scope: { label: 'Editing this section only' } });

		// Another line of the same section: the words there are still shared.
		caret(doc().indexOf('Carry me home') + 'Carry'.length);
		expect(scope()?.scope.label).toBe('Editing this section only');
		type('s');
		expect(section('[Chorus 1]')).toBe('[Chorus 1]\nHold onX\nCarrys me home');
		for (const number of [2, 3])
			expect(section(`[Chorus ${number}]`)).toBe(`[Chorus ${number}]\nHold on\nCarry me home`);
		expect(summary()).toBeUndefined();
		expect(conversionForState(state())?.recovery).toBeUndefined();

		// Switched off, a key in words the copies still share reaches them again.
		expect(typeOnlyHere(view, 0)).toBe(true);
		caret(doc().indexOf('me home') + 'me'.length);
		expect(scope()?.local).toBe(false);
		type('!');
		expect(doc().match(/ me! home/gu)).toHaveLength(3);
	});

	it('ends when the links themselves are replaced', () => {
		const { view, state, caret, type, doc, scope } = draft(THREE, headersOf(/^\[Chorus \d\]/gmu));
		expect(switchEditorProfile(view, 'musixmatch')).toEqual({ ok: true });
		expect(switchEditorProfile(view, 'genius')).toEqual({ ok: true });
		expect(typeOnlyHere(view, 0)).toBe(true);
		caret(doc().indexOf('Hold on') + 'Hold on'.length);
		type('X');
		expect(state().field(typeOnlyHereField)).toEqual({ header: 0 });

		// A format switch brings the other format's links, and the mode ends.
		expect(switchEditorProfile(view, 'musixmatch')).toEqual({ ok: true });
		expect(state().field(typeOnlyHereField)).toBeUndefined();
		expect(switchEditorProfile(view, 'genius')).toEqual({ ok: true });
		expect(scope()?.local ?? false).toBe(false);
	});
});
