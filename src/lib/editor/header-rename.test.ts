import { history, isolateHistory, redo, undo } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import type { Extension, Transaction, TransactionSpec } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { parseDocument } from '#lib/core/parser.js';
import type { PerformerRecord } from '#lib/core/types.js';
import { assignVoiceGroup, assignVoiceLegend } from '#lib/performers/transform.js';
import {
	editorComposingField,
	editorContextField,
	setComposingEffect,
	setEditorContextEffect
} from './extensions/editor-state.js';
import {
	applyPerformerRecordDelta,
	conversionRosterEffect,
	conversionRosterHistory
} from './extensions/conversion-roster.js';
import {
	headerRenameEffect,
	headerRenameFilter,
	headerRenameReceiptAction,
	headerRenameReceiptField,
	headerRenameSessionField
} from './extensions/header-rename.js';
import { headerRenameReceiptText } from './extensions/header-rename-receipt.js';
import { legendCleanupFilter } from './extensions/legend-cleanup.js';

function roster(...names: string[]): PerformerRecord[] {
	return names.map((displayName, order) => ({
		id: `performer-${order}`,
		displayName,
		normalizedKey: displayName.toLocaleLowerCase(),
		aliases: [],
		colorId: `color-${order}`,
		order
	}));
}

const document = [
	'[Verse 1: Mara]',
	'Mara opens the song',
	'',
	'[Chorus: Mara & Jun]',
	'Both of them together',
	'',
	'[Bridge: Jun]',
	'Jun alone at the end'
].join('\n');

function createState(
	text = document,
	performers = roster('Mara', 'Jun'),
	extensions: Extension = []
): EditorState {
	const state = EditorState.create({
		doc: text,
		extensions: [
			extensions,
			history(),
			editorContextField,
			editorComposingField,
			headerRenameSessionField,
			headerRenameReceiptField,
			// Registered in the same order as the real editor, where the rename
			// filter has to run before legend cleanup.
			legendCleanupFilter(),
			headerRenameFilter()
		]
	});
	return state.update({
		effects: setEditorContextEffect.of({
			language: 'en',
			performers,
			ruleSetVersion: 'test'
		})
	}).state;
}

/** Offset just before the closing bracket of the header containing `header`. */
function endOfHeaderName(text: string, header: string, name: string): number {
	const from = text.indexOf(header);
	if (from < 0) {
		throw new Error(`Test fixture is missing ${header}.`);
	}
	return from + header.indexOf(name) + name.length;
}

function type(state: EditorState, at: number, insert: string, spec: TransactionSpec = {}) {
	return state.update({ changes: { from: at, to: at, insert }, ...spec });
}

describe('headerRenameFilter', () => {
	it.each(['selection', 'legend'])(
		'keeps a %s assignment local without renaming either performer',
		(flow) => {
			const text = '[Vers 1: Halli]\nFirst line\n\n[Vers 2: Halli]\nSecond line';
			const performers = roster('Frikk', 'Halli');
			const state = createState(text, performers);
			const from = text.indexOf('Second line');
			const request = { revision: 0, text, document: parseDocument(text), roster: performers };
			const result =
				flow === 'selection'
					? assignVoiceGroup({
							...request,
							selection: { anchor: from, head: text.length },
							performerIds: ['performer-0']
						})
					: assignVoiceLegend({
							...request,
							sectionFrom: text.indexOf('[Vers 2'),
							assignments: [{ styleSlot: 1, performerIds: ['performer-0'] }]
						});
			if (result.status !== 'applied') throw new Error(result.reason);
			const transaction = state.update({
				changes: result.edit.edits,
				selection: result.edit.selectionAfter,
				userEvent: 'input.atomic'
			});

			expect(transaction.state.doc.toString()).toBe(
				text.replace('[Vers 2: Halli]', '[Vers 2: Frikk]')
			);
			expect(transaction.effects.some((effect) => effect.is(headerRenameEffect))).toBe(false);
			expect(transaction.state.field(headerRenameSessionField)).toBeUndefined();
		}
	);

	it('mirrors a header name edit into every other header in one transaction', () => {
		const state = createState();
		const transaction = type(state, endOfHeaderName(document, '[Verse 1: Mara]', 'Mara'), 'h');

		expect(transaction.state.doc.toString()).toBe(
			document.replace('[Verse 1: Mara]', '[Verse 1: Marah]').replace('Mara &', 'Marah &')
		);
		expect(transaction.state.doc.toString()).toContain('Mara opens the song');
	});

	it('reports the rename so the shell can follow it in the roster', () => {
		const state = createState();
		const transaction = type(state, endOfHeaderName(document, '[Verse 1: Mara]', 'Mara'), 'h');
		const rename = transaction.effects.find((effect) => effect.is(headerRenameEffect))?.value;

		expect(rename).toEqual({
			performerId: 'performer-0',
			previousName: 'Mara',
			displayName: 'Marah',
			occurrences: 1,
			started: true
		});
	});

	it('keeps mirroring across the following keystrokes of the same rename', () => {
		let state = createState();
		let at = endOfHeaderName(document, '[Verse 1: Mara]', 'Mara');
		for (const character of 'hnna') {
			const transaction = type(state, at, character);
			state = transaction.state;
			at += 1;
		}

		expect(state.doc.toString()).toContain('[Verse 1: Marahnna]');
		expect(state.doc.toString()).toContain('[Chorus: Marahnna & Jun]');
		expect(state.doc.toString()).toContain('[Bridge: Jun]');
		expect(state.field(headerRenameSessionField)?.previousName).toBe('Mara');
	});

	it('mirrors deletions inside the renamed name', () => {
		const state = createState();
		const at = endOfHeaderName(document, '[Verse 1: Mara]', 'Mara');
		const shortened = state.update({ changes: { from: at - 2, to: at, insert: '' } }).state;

		expect(shortened.doc.toString()).toContain('[Verse 1: Ma]');
		expect(shortened.doc.toString()).toContain('[Chorus: Ma & Jun]');
	});

	it('renames a member of a joint group from the joint header itself', () => {
		const state = createState();
		const transaction = type(state, endOfHeaderName(document, '[Chorus: Mara & Jun]', 'Jun'), 'e');

		expect(transaction.state.doc.toString()).toContain('[Chorus: Mara & June]');
		expect(transaction.state.doc.toString()).toContain('[Bridge: June]');
		expect(transaction.state.doc.toString()).toContain('Jun alone at the end');
	});

	it('waits for a padded name instead of mirroring a half-typed one', () => {
		const state = createState();
		const at = endOfHeaderName(document, '[Verse 1: Mara]', 'Mara');
		const padded = type(state, at, ' ').state;

		expect(padded.doc.toString()).toContain('[Chorus: Mara & Jun]');
		expect(padded.field(headerRenameSessionField)).toBeDefined();

		const finished = type(padded, at + 1, 'J').state;
		expect(finished.doc.toString()).toContain('[Verse 1: Mara J]');
		expect(finished.doc.toString()).toContain('[Chorus: Mara J & Jun]');
	});

	it('leaves other headers alone for a name the roster does not know', () => {
		const text = '[Verse 1: Kit]\nKit opens\n\n[Chorus: Kit]\nKit again';
		const state = createState(text, roster('Mara'));

		expect(type(state, text.indexOf('Kit') + 3, 'e').state.doc.toString()).toBe(
			text.replace('[Verse 1: Kit]', '[Verse 1: Kite]')
		);
	});

	it('leaves lyric lines alone', () => {
		const state = createState();
		const transaction = type(state, document.indexOf('Mara opens') + 4, 'h');

		expect(transaction.state.doc.toString()).toContain('[Chorus: Mara & Jun]');
		expect(transaction.state.field(headerRenameSessionField)).toBeUndefined();
	});

	it('never mirrors a character that would change how another header parses', () => {
		const state = createState();
		const transaction = type(state, endOfHeaderName(document, '[Verse 1: Mara]', 'Mara'), ',');

		expect(transaction.state.doc.toString()).toContain('[Chorus: Mara & Jun]');
		expect(transaction.state.field(headerRenameSessionField)).toBeUndefined();
	});

	it('is exempt from undo, redo, and a composition that began no rename', () => {
		const state = createState();
		const at = endOfHeaderName(document, '[Verse 1: Mara]', 'Mara');

		for (const userEvent of ['undo', 'redo']) {
			expect(type(state, at, 'h', { userEvent }).state.doc.toString()).toContain(
				'[Chorus: Mara & Jun]'
			);
		}

		const composing = state.update({ effects: setComposingEffect.of(true) }).state;
		expect(type(composing, at, 'h').state.doc.toString()).toContain('[Chorus: Mara & Jun]');
	});

	it('ends the rename when the caret leaves the edited name', () => {
		const state = createState();
		const renamed = type(state, endOfHeaderName(document, '[Verse 1: Mara]', 'Mara'), 'h').state;
		expect(renamed.field(headerRenameSessionField)).toBeDefined();

		const moved = renamed.update({ selection: { anchor: 0, head: 0 } }).state;
		expect(moved.field(headerRenameSessionField)).toBeUndefined();
	});

	it('restores every mirrored header with a single undo', () => {
		const state = createState();
		const renamed = type(state, endOfHeaderName(document, '[Verse 1: Mara]', 'Mara'), 'h').state;
		expect(renamed.doc.toString()).toContain('[Chorus: Marah & Jun]');

		let undone: EditorState | undefined;
		undo({
			state: renamed,
			dispatch: (transaction) => {
				undone = transaction.state;
			}
		});
		expect(undone?.doc.toString()).toBe(document);
	});
});

/** The shell's half: publish the roster a transaction's deltas leave behind. */
function follow(transaction: Transaction): EditorState {
	let performers = transaction.state.field(editorContextField)?.performers ?? [];
	for (const effect of transaction.effects) {
		if (effect.is(conversionRosterEffect)) {
			performers = applyPerformerRecordDelta(performers, effect.value);
		}
	}
	return transaction.state.update({
		effects: setEditorContextEffect.of({ language: 'en', performers, ruleSetVersion: 'test' })
	}).state;
}

/**
 * Type `letters` one at a time at the end of the name in `header`. The name's
 * offset is read again for each letter, because mirroring into an earlier
 * header moves it.
 */
function typeEach(state: EditorState, header: string, letters: string): EditorState {
	let next = state;
	for (const letter of letters) {
		const text = next.doc.toString();
		const from = text.indexOf(header);
		next = follow(type(next, text.indexOf(']', from), letter));
	}
	return next;
}

function names(state: EditorState): string[] {
	return (state.field(editorContextField)?.performers ?? []).map((record) => record.displayName);
}

describe('a typed name that is already another performer', () => {
	const trio = roster('Mara', 'Jun', 'Kito');
	const bridge = document.indexOf('[Bridge: Jun]') + '[Bridge: '.length;

	it('reassigns the edited header and leaves every other header alone', () => {
		const state = createState(document, trio);
		const transaction = state.update({
			changes: { from: bridge, to: bridge + 'Jun'.length, insert: 'Kito' }
		});

		expect(transaction.state.doc.toString()).toBe(
			document.replace('[Bridge: Jun]', '[Bridge: Kito]')
		);
		expect(transaction.effects.some((effect) => effect.is(conversionRosterEffect))).toBe(false);
		expect(transaction.effects.find((effect) => effect.is(headerRenameEffect))?.value).toEqual({
			performerId: 'performer-1',
			previousName: 'Jun',
			displayName: 'Jun',
			occurrences: 1,
			started: true,
			reassignedTo: ['Kito']
		});
	});

	// Letter by letter the name passes through spellings nobody has, and those
	// are renames. The letter that completes another performer's name takes
	// them all back.
	it('takes back what the earlier letters renamed once the name is complete', () => {
		const state = createState(document, trio);
		const cleared = follow(
			state.update({ changes: { from: bridge, to: bridge + 'Jun'.length, insert: 'K' } })
		);
		expect(cleared.doc.toString()).toContain('[Chorus: Mara & K]');
		expect(names(cleared)).toEqual(['Mara', 'K', 'Kito']);

		const typed = typeEach(cleared, '[Bridge: ', 'ito');
		expect(typed.doc.toString()).toBe(document.replace('[Bridge: Jun]', '[Bridge: Kito]'));
		// The roster has its record back: no second Kito, no alias on Jun.
		expect(typed.field(editorContextField)?.performers).toEqual(trio);
	});

	it('renames again when the typing goes on past the other name', () => {
		const state = createState(document, trio);
		const kito = follow(
			state.update({ changes: { from: bridge, to: bridge + 'Jun'.length, insert: 'Kito' } })
		);
		const typed = follow(type(kito, bridge + 'Kito'.length, 'x'));

		expect(typed.doc.toString()).toBe(document.replaceAll('Jun]', 'Kitox]'));
		expect(names(typed)).toEqual(['Mara', 'Kitox', 'Kito']);
	});

	it('still renames back to a spelling the same performer answered to', () => {
		const aliased = roster('Mara', 'Jun', 'Kito').map((record) =>
			record.displayName === 'Kito' ? { ...record, aliases: ['Junie'] } : record
		);
		const own = aliased.map((record) =>
			record.displayName === 'Jun' ? { ...record, aliases: ['Junie'] } : record
		);
		const state = createState(document, own);
		const typed = state.update({
			changes: { from: bridge + 'Jun'.length, insert: 'ie' }
		});

		expect(typed.state.doc.toString()).toBe(document.replaceAll('Jun]', 'Junie]'));
	});

	it('restores the header with a single undo', () => {
		const state = createState(document, trio);
		const reassigned = state.update({
			changes: { from: bridge, to: bridge + 'Jun'.length, insert: 'Kito' }
		}).state;
		let undone: EditorState | undefined;
		undo({
			state: reassigned,
			dispatch: (transaction) => {
				undone = transaction.state;
			}
		});
		expect(undone?.doc.toString()).toBe(document);
	});
});

describe('header rename receipt', () => {
	const verse = endOfHeaderName(document, '[Verse 1: Mara]', 'Mara');
	const renamed = () => follow(type(createState(), verse, 'h'));

	it('states what the typed name did to the other headers', () => {
		const receipt = renamed().field(headerRenameReceiptField);

		expect(receipt).toMatchObject({ kind: 'renamed', previousName: 'Mara', displayName: 'Marah' });
		expect(headerRenameReceiptText(receipt!)).toBe('Renamed Mara to Marah in 1 other header.');
	});

	it('says why nothing else changed when the name is another performer', () => {
		const from = document.indexOf('[Bridge: Jun]') + '[Bridge: '.length;
		const state = createState().update({
			changes: { from, to: from + 'Jun'.length, insert: 'Mara' }
		}).state;
		const receipt = state.field(headerRenameReceiptField);

		expect(headerRenameReceiptText(receipt!)).toBe(
			'Mara is already a performer, so only this header changed.'
		);
		expect(headerRenameReceiptAction(state, 'undo')).toBeUndefined();
		expect(headerRenameReceiptAction(state, 'only-here')).toBeUndefined();
	});

	it('outlives the rename and ends at the next edit elsewhere', () => {
		const moved = renamed().update({ selection: { anchor: 0, head: 0 } }).state;
		expect(moved.field(headerRenameSessionField)).toBeUndefined();
		expect(moved.field(headerRenameReceiptField)).toBeDefined();

		const lyric = moved.doc.toString().indexOf('opens');
		expect(type(moved, lyric, 'x').state.field(headerRenameReceiptField)).toBeUndefined();
	});

	it('keeps reading the last mirrored name while the name is unsettled', () => {
		const padded = type(renamed(), verse + 1, ' ').state;

		expect(padded.doc.toString()).toContain('[Chorus: Marah & Jun]');
		expect(headerRenameReceiptText(padded.field(headerRenameReceiptField)!)).toBe(
			'Renamed Mara to Marah in 1 other header.'
		);
	});

	it('clears when the name is typed back to where it began', () => {
		const state = renamed();
		const back = state.update({ changes: { from: verse, to: verse + 1 } }).state;

		expect(back.doc.toString()).toBe(document);
		expect(back.field(headerRenameReceiptField)).toBeUndefined();
	});

	it('undoes the rename in every header and on the roster', () => {
		const state = renamed();
		expect(names(state)).toEqual(['Marah', 'Jun']);
		const undone = follow(state.update(headerRenameReceiptAction(state, 'undo')!));

		expect(undone.doc.toString()).toBe(document);
		expect(undone.field(editorContextField)?.performers).toEqual(roster('Mara', 'Jun'));
		expect(undone.field(headerRenameReceiptField)).toBeUndefined();
		expect(undone.field(headerRenameSessionField)).toBeUndefined();
	});

	it('keeps the typed name in the edited header only', () => {
		const state = renamed();
		const transaction = state.update(headerRenameReceiptAction(state, 'only-here')!);
		const kept = follow(transaction);

		expect(kept.doc.toString()).toBe(document.replace('[Verse 1: Mara]', '[Verse 1: Marah]'));
		expect(kept.field(editorContextField)?.performers).toEqual(roster('Mara', 'Jun'));
		expect(kept.field(headerRenameReceiptField)).toBeUndefined();
		// The answer is one step of its own in history.
		let undone: EditorState | undefined;
		undo({
			state: transaction.state,
			dispatch: (step) => {
				undone = step.state;
			}
		});
		expect(undone?.doc.toString()).toBe(state.doc.toString());
	});
});

// The session and receipt effects carry positions in the document the mirrored
// edits leave behind. On one spec with those edits CodeMirror maps them
// against the document before the edits, and a position past its end throws,
// which drops the keystroke.
describe('mirrored edits that change the length of the document', () => {
	const short = [
		'[Verse 1: Mara Lune]',
		'One',
		'',
		'[Chorus: Mara Lune]',
		'Two',
		'',
		'[Outro: Mara Lune]',
		'Oh'
	].join('\n');
	const pair = roster('Mara Lune', 'Kito');
	const first = short.indexOf('Mara Lune');

	it('types another performer over a name without throwing on the last letter', () => {
		let state = follow(
			createState(short, pair).update({
				changes: { from: first, to: first + 'Mara Lune'.length, insert: 'K' }
			})
		);
		state = typeEach(state, '[Verse 1: ', 'it');
		expect(state.doc.toString()).toBe(short.replaceAll('Mara Lune', 'Kit'));

		// The `o` completes Kito's name: the other headers grow back to
		// `Mara Lune`, past the end of the document the letter was typed into.
		expect(() => typeEach(state, '[Verse 1: ', 'o')).not.toThrow();
		const typed = typeEach(state, '[Verse 1: ', 'o');
		expect(typed.doc.toString()).toBe(short.replace('Mara Lune', 'Kito'));
		expect(typed.field(editorContextField)?.performers).toEqual(pair);
		const receipt = typed.field(headerRenameReceiptField);
		expect(receipt?.kind).toBe('reassigned');
		expect(typed.doc.sliceString(receipt!.source.from, receipt!.source.to)).toBe('Kito');
		expect(receipt!.targets.map((target) => typed.doc.sliceString(target.from, target.to))).toEqual(
			['Mara Lune', 'Mara Lune']
		);
	});

	it('renames in a draft of headers alone, where one letter outgrows the document', () => {
		const headers = '[Verse 1: Mara]\n[Chorus: Mara]\n[Outro: Mara]';
		const state = createState(headers, roster('Mara'));
		const at = headers.indexOf(']');

		expect(() => type(state, at, 'h')).not.toThrow();
		const typed = type(state, at, 'h').state;
		expect(typed.doc.toString()).toBe(headers.replaceAll('Mara', 'Marah'));
		const session = typed.field(headerRenameSessionField);
		expect(
			[session!.source, ...session!.targets].map((range) =>
				typed.doc.sliceString(range.from, range.to)
			)
		).toEqual(['Marah', 'Marah', 'Marah']);
	});

	it('keeps the session on the names when the mirrored edits shrink the text', () => {
		const headers = '[Verse 1: Mara]\n[Chorus: Mara]\n[Outro: Mara]';
		const state = createState(headers, roster('Mara'));
		const from = headers.indexOf('Mara');
		const typed = state.update({ changes: { from: from + 1, to: from + 4 } }).state;

		expect(typed.doc.toString()).toBe(headers.replaceAll('Mara', 'M'));
		const session = typed.field(headerRenameSessionField);
		expect(
			[session!.source, ...session!.targets].map((range) =>
				typed.doc.sliceString(range.from, range.to)
			)
		).toEqual(['M', 'M', 'M']);
	});
});

// A performer can be spelled by its name in one header and by an alias in
// another. What is put back in a header is what that header read, never the
// edited header's spelling.
describe('headers that spell one performer differently', () => {
	const song = [
		'[Verse 1: Mara Lune]',
		'One',
		'',
		'[Chorus: Mara]',
		'Two',
		'',
		'[Bridge: Kito]',
		'Three'
	].join('\n');
	const aliased = roster('Mara Lune', 'Kito').map((record) =>
		record.displayName === 'Mara Lune' ? { ...record, aliases: ['Mara'] } : record
	);
	const verse = song.indexOf('Mara Lune');

	it('leaves the other spelling alone when the typed name is another performer', () => {
		const typed = createState(song, aliased).update({
			changes: { from: verse, to: verse + 'Mara Lune'.length, insert: 'Kito' }
		}).state;

		expect(typed.doc.toString()).toBe(song.replace('Mara Lune', 'Kito'));
	});

	it('takes back what the letters on the way renamed, each header to its own spelling', () => {
		const cleared = follow(
			createState(song, aliased).update({
				changes: { from: verse, to: verse + 'Mara Lune'.length, insert: 'K' }
			})
		);
		expect(cleared.doc.toString()).toContain('[Chorus: K]');

		const typed = typeEach(cleared, '[Verse 1: ', 'ito');
		expect(typed.doc.toString()).toBe(song.replace('Mara Lune', 'Kito'));
		expect(typed.field(editorContextField)?.performers).toEqual(aliased);
	});

	it('undoes a rename into every header in its own spelling', () => {
		const renamed = follow(type(createState(song, aliased), verse + 'Mara Lune'.length, 'x'));
		expect(renamed.doc.toString()).toContain('[Chorus: Mara Lunex]');

		const undone = follow(renamed.update(headerRenameReceiptAction(renamed, 'undo')!));
		expect(undone.doc.toString()).toBe(song);
		expect(undone.field(editorContextField)?.performers).toEqual(aliased);
	});

	it('keeps the typed name in one header and gives the others their own spelling back', () => {
		const chorus = endOfHeaderName(song, '[Chorus: Mara]', 'Mara');
		const renamed = follow(type(createState(song, aliased), chorus, 'h'));
		expect(renamed.doc.toString()).toContain('[Verse 1: Marah]');

		const kept = follow(renamed.update(headerRenameReceiptAction(renamed, 'only-here')!));
		expect(kept.doc.toString()).toBe(song.replace('[Chorus: Mara]', '[Chorus: Marah]'));
		expect(kept.field(editorContextField)?.performers).toEqual(aliased);
	});

	it('puts each spelling back when the name is typed back to where it began', () => {
		const end = verse + 'Mara Lune'.length;
		const renamed = follow(type(createState(song, aliased), end, 'x'));
		const back = follow(renamed.update({ changes: { from: end, to: end + 1 } }));

		expect(back.doc.toString()).toBe(song);
		expect(back.field(editorContextField)?.performers).toEqual(aliased);
	});

	// The shell follows the name each step reports, so a step that restores
	// must report the performer's own name and not the alias the header spelled.
	it("reports the performer's own name when an alias spelling is given back", () => {
		const chorus = song.indexOf('[Chorus: Mara]') + '[Chorus: '.length;
		const reassigned = createState(song, aliased).update({
			changes: { from: chorus, to: chorus + 'Mara'.length, insert: 'Kito' }
		});
		expect(reassigned.effects.find((effect) => effect.is(headerRenameEffect))?.value).toMatchObject(
			{ previousName: 'Mara', displayName: 'Mara Lune', reassignedTo: ['Kito'] }
		);

		const renamed = follow(type(createState(song, aliased), chorus + 'Mara'.length, 'h'));
		const undone = renamed.update(headerRenameReceiptAction(renamed, 'undo')!);
		expect(undone.effects.find((effect) => effect.is(headerRenameEffect))?.value).toMatchObject({
			previousName: 'Mara',
			displayName: 'Mara Lune'
		});
	});

	it('puts each spelling back when a new group is typed in front of the name', () => {
		let state = createState(song, aliased);
		let at = verse;
		for (const character of 'Kim,') {
			state = follow(type(state, at, character));
			at += 1;
		}

		expect(state.doc.toString()).toBe(song.replace('Mara Lune]', 'Kim,Mara Lune]'));
	});
});

// `Kito & June` over a name is two singers taking this header, not a new name
// for the performer who had it. The rule is import's own: a joint is read as
// its members only when every member is already an exact roster identity.
describe('a typed joint of existing performers', () => {
	const song = [
		'[Verse 1: Mara Lune]',
		'One',
		'',
		'[Chorus: Mara Lune & Kito]',
		'Two',
		'',
		'[Bridge: Mara Lune]',
		'Three'
	].join('\n');
	const trio = roster('Mara Lune', 'Kito', 'June');
	const verse = song.indexOf('Mara Lune');
	const others = (state: EditorState) => state.doc.toString().split('\n').slice(3).join('\n');
	const untouched = song.split('\n').slice(3).join('\n');

	/** `Kito` typed over the Verse 1 name, one letter at a time. */
	function kito(): EditorState {
		const cleared = follow(
			createState(song, trio).update({
				changes: { from: verse, to: verse + 'Mara Lune'.length, insert: 'K' }
			})
		);
		return typeEach(cleared, '[Verse 1: ', 'ito');
	}

	it('changes only this header, and no other header keeps a spelling from the way there', () => {
		const typed = typeEach(kito(), '[Verse 1: ', ' & June');

		expect(typed.doc.toString()).toBe(
			song.replace('[Verse 1: Mara Lune]', '[Verse 1: Kito & June]')
		);
		expect(typed.field(editorContextField)?.performers).toEqual(trio);
		expect(headerRenameReceiptText(typed.field(headerRenameReceiptField)!)).toBe(
			'Kito and June are already performers, so only this header changed.'
		);
		expect(headerRenameReceiptAction(typed, 'undo')).toBeUndefined();
	});

	it('reports the joint in one transaction as a reassignment, with no roster change', () => {
		const transaction = createState(song, trio).update({
			changes: { from: verse, to: verse + 'Mara Lune'.length, insert: 'Kito & June' }
		});

		expect(transaction.state.doc.toString()).toBe(
			song.replace('[Verse 1: Mara Lune]', '[Verse 1: Kito & June]')
		);
		expect(transaction.effects.some((effect) => effect.is(conversionRosterEffect))).toBe(false);
		expect(transaction.effects.find((effect) => effect.is(headerRenameEffect))?.value).toEqual({
			performerId: 'performer-0',
			previousName: 'Mara Lune',
			displayName: 'Mara Lune',
			occurrences: 2,
			started: true,
			reassignedTo: ['Kito', 'June']
		});
	});

	it('mirrors nothing while the name ends on the ampersand of a joint', () => {
		const dangling = typeEach(kito(), '[Verse 1: ', ' &');

		expect(dangling.doc.toString()).toContain('[Verse 1: Kito &]');
		expect(others(dangling)).toBe(untouched);
		expect(dangling.field(editorContextField)?.performers).toEqual(trio);
		expect(dangling.field(headerRenameSessionField)).toBeDefined();
	});

	// `Kito & J` is not yet anybody's name, so it is a rename like any other
	// spelling typed on the way, with its receipt, and the `e` takes it back.
	it('takes back what the letters of the second name renamed', () => {
		const partial = typeEach(kito(), '[Verse 1: ', ' & J');
		expect(partial.doc.toString()).toContain('[Bridge: Kito & J]');
		expect(headerRenameReceiptAction(partial, 'undo')).toBeDefined();

		const typed = typeEach(partial, '[Verse 1: ', 'une');
		expect(others(typed)).toBe(untouched);
		expect(typed.field(editorContextField)?.performers).toEqual(trio);
	});

	it('adds an existing performer after the name without renaming anyone', () => {
		const typed = typeEach(createState(song, trio), '[Bridge: ', ' & June');

		expect(typed.doc.toString()).toBe(
			song.replace('[Bridge: Mara Lune]', '[Bridge: Mara Lune & June]')
		);
		expect(typed.field(editorContextField)?.performers).toEqual(trio);
		expect(headerRenameReceiptText(typed.field(headerRenameReceiptField)!)).toBe(
			'June is already a performer, so only this header changed.'
		);
	});

	it('still renames to a joint spelling with a member the roster does not know', () => {
		const typed = typeEach(createState(song, trio), '[Bridge: ', ' & The Tide');

		expect(typed.doc.toString()).toContain('[Verse 1: Mara Lune & The Tide]');
		expect(names(typed)).toEqual(['Mara Lune & The Tide', 'Kito', 'June']);
	});
});

// A dead key, an accent popup and an IME all write through a composition. The
// rename must not end there: its session and receipt follow the provisional
// text, and the name the composition settles on is mirrored when it ends.
describe('a composed character in the middle of a rename', () => {
	const song = [
		'[Verse 1: Beyonce]',
		'One',
		'',
		'[Chorus: Beyonce]',
		'Two',
		'',
		'[Bridge: Beyonce]',
		'Three'
	].join('\n');
	const end = song.indexOf('Beyonce') + 'Beyonce'.length;

	/** Backspace the `e`, then hold a dead key over the gap it left. */
	function composing(): EditorState {
		const shortened = follow(
			createState(song, roster('Beyonce')).update({
				changes: { from: end - 1, to: end },
				selection: { anchor: end - 1 },
				userEvent: 'delete.backward'
			})
		);
		expect(shortened.doc.toString()).toBe(song.replaceAll('Beyonce', 'Beyonc'));
		expect(names(shortened)).toEqual(['Beyonc']);

		const started = shortened.update({ effects: setComposingEffect.of(true) }).state;
		return follow(
			started.update({
				changes: { from: end - 1, insert: '´' },
				selection: { anchor: end },
				userEvent: 'input.type.compose.start',
				annotations: isolateHistory.of('before')
			})
		);
	}

	it('keeps the session and the receipt while the composition is open', () => {
		const preedit = composing();

		// Provisional text is never mirrored.
		expect(preedit.doc.toString()).toContain('[Chorus: Beyonc]');
		expect(preedit.field(headerRenameSessionField)).toBeDefined();
		expect(headerRenameReceiptText(preedit.field(headerRenameReceiptField)!)).toBe(
			'Renamed Beyonce to Beyonc in 2 other headers.'
		);
	});

	it('mirrors the settled name when the composition ends', () => {
		const composed = follow(
			composing().update({
				changes: { from: end - 1, to: end, insert: 'é' },
				selection: { anchor: end },
				userEvent: 'input.type.compose'
			})
		);
		const settled = follow(composed.update({ effects: setComposingEffect.of(false) }));

		expect(settled.doc.toString()).toBe(song.replaceAll('Beyonce', 'Beyoncé'));
		expect(names(settled)).toEqual(['Beyoncé']);
		expect(headerRenameReceiptText(settled.field(headerRenameReceiptField)!)).toBe(
			'Renamed Beyonce to Beyoncé in 2 other headers.'
		);

		// The receipt still offers its answers, against every header.
		const undone = follow(settled.update(headerRenameReceiptAction(settled, 'undo')!));
		expect(undone.doc.toString()).toBe(song);
		expect(undone.field(editorContextField)?.performers).toEqual(roster('Beyonce'));
	});

	it('takes the composed letter and its mirrors back in one undo', () => {
		const composed = composing().update({
			changes: { from: end - 1, to: end, insert: 'é' },
			selection: { anchor: end },
			userEvent: 'input.type.compose'
		}).state;
		const settled = composed.update({ effects: setComposingEffect.of(false) }).state;
		expect(settled.doc.toString()).toBe(song.replaceAll('Beyonce', 'Beyoncé'));

		let undone: EditorState | undefined;
		undo({
			state: settled,
			dispatch: (transaction) => {
				undone = transaction.state;
			}
		});
		expect(undone?.doc.toString()).toBe(song.replaceAll('Beyonce', 'Beyonc'));
	});

	it('ends the rename when the composition writes somewhere else', () => {
		const started = composing();
		const lyric = started.doc.toString().indexOf('Two');
		const elsewhere = started.update({
			changes: { from: lyric, insert: 'x' },
			userEvent: 'input.type.compose'
		}).state;

		expect(elsewhere.field(headerRenameSessionField)).toBeUndefined();
		expect(elsewhere.field(headerRenameReceiptField)).toBeUndefined();
	});

	it('leaves a composition that began no rename alone', () => {
		const started = createState(song, roster('Beyonce')).update({
			effects: setComposingEffect.of(true)
		}).state;
		const composed = started.update({
			changes: { from: end, insert: 'é' },
			userEvent: 'input.type.compose.start'
		}).state;
		const settled = composed.update({ effects: setComposingEffect.of(false) });

		expect(settled.state.doc.toString()).toBe(song.replace('Beyonce]', 'Beyonceé]'));
		expect(settled.effects.some((effect) => effect.is(headerRenameEffect))).toBe(false);
	});
});

describe("a find-bar replace in a performer's header name", () => {
	const text = [
		'[Verse 1: Mara Lune]',
		'One',
		'',
		'[Chorus: Mara Lune]',
		'Two',
		'',
		'[Verse 2: Mara Lune]',
		'Three'
	].join('\n');
	const lunes = (source: string) =>
		[...source.matchAll(/Lune/gu)].map((match) => ({
			from: match.index,
			to: match.index + 4,
			insert: 'Luna'
		}));
	const replaceOne = (state: EditorState, index = 0) =>
		state.update({
			changes: lunes(state.doc.toString())[index]!,
			userEvent: 'input.replace'
		});
	const replaceAll = (state: EditorState) =>
		state.update({ changes: lunes(state.doc.toString()), userEvent: 'input.replace.all' });
	const record = (state: EditorState) => state.field(editorContextField)?.performers ?? [];

	it('changes the one match it was asked to, and renames nobody while the name is still used', () => {
		const transaction = replaceOne(createState(text, roster('Mara Lune')));

		expect(transaction.state.doc.toString()).toBe(text.replace('Lune', 'Luna'));
		expect(transaction.effects.some((effect) => effect.is(headerRenameEffect))).toBe(false);
		expect(transaction.effects.some((effect) => effect.is(conversionRosterEffect))).toBe(false);
		expect(transaction.state.field(headerRenameSessionField)).toBeUndefined();
		expect(transaction.state.field(headerRenameReceiptField)).toBeUndefined();
	});

	it('renames the performer when a replace leaves no header on the old name', () => {
		const transaction = replaceAll(createState(text, roster('Mara Lune')));
		const state = follow(transaction);

		expect(state.doc.toString()).toBe(text.replaceAll('Lune', 'Luna'));
		expect(record(state)).toEqual([
			{
				...roster('Mara Lune')[0],
				displayName: 'Mara Luna',
				normalizedKey: 'mara luna',
				aliases: ['Mara Lune']
			}
		]);
		expect(
			transaction.effects.find((effect) => effect.is(headerRenameEffect))?.value
		).toMatchObject({
			performerId: 'performer-0',
			previousName: 'Mara Lune',
			displayName: 'Mara Luna',
			started: false
		});
		// The press was the whole decision, so there is nothing to answer.
		expect(state.field(headerRenameReceiptField)).toBeUndefined();
	});

	it('gives the last single replace the result of a replace all of the same match', () => {
		const one = ['[Verse 1: Mara Lune]', 'One', '', '[Chorus: Kito]', 'Two'].join('\n');
		const single = follow(replaceOne(createState(one, roster('Mara Lune', 'Kito'))));
		const every = follow(replaceAll(createState(one, roster('Mara Lune', 'Kito'))));

		expect(single.doc.toString()).toBe(one.replace('Lune', 'Luna'));
		expect(single.doc.toString()).toBe(every.doc.toString());
		expect(names(single)).toEqual(['Mara Luna', 'Kito']);
		expect(record(single)).toEqual(record(every));
	});

	it('puts the name and the record back in one undo', () => {
		const transaction = replaceAll(createState(text, roster('Mara Lune'), conversionRosterHistory));
		const restore: Transaction[] = [];
		undo({ state: transaction.state, dispatch: (entry) => restore.push(entry) });

		expect(restore[0]?.state.doc.toString()).toBe(text);
		expect(
			restore[0]?.effects.find((effect) => effect.is(conversionRosterEffect))?.value
		).toMatchObject({ after: roster('Mara Lune') });
	});

	it('renames nobody where the new spelling is another performer or a joint of them', () => {
		const taken = replaceAll(createState(text, roster('Mara Lune', 'Mara Luna')));
		expect(taken.state.doc.toString()).toBe(text.replaceAll('Lune', 'Luna'));
		expect(taken.effects.some((effect) => effect.is(conversionRosterEffect))).toBe(false);

		const state = createState(text, roster('Mara Lune', 'Kito', 'June'));
		const joint = state.update({
			changes: [...text.matchAll(/Mara Lune/gu)].map((match) => ({
				from: match.index,
				to: match.index + 9,
				insert: 'Kito & June'
			})),
			userEvent: 'input.replace.all'
		});
		expect(joint.state.doc.toString()).toBe(text.replaceAll('Mara Lune', 'Kito & June'));
		expect(joint.effects.some((effect) => effect.is(conversionRosterEffect))).toBe(false);
	});

	it('renames nobody while another header keeps the old spelling, or two spellings change', () => {
		const state = createState(text, roster('Mara Lune'));
		const two = state.update({
			changes: lunes(text).slice(0, 2),
			userEvent: 'input.replace.all'
		});
		expect(two.effects.some((effect) => effect.is(conversionRosterEffect))).toBe(false);

		const spelled = text.replace('[Chorus: Mara Lune]', '[Chorus: M. Lune]');
		const aliased = roster('Mara Lune').map((entry) => ({ ...entry, aliases: ['M. Lune'] }));
		const both = replaceAll(createState(spelled, aliased));
		expect(both.state.doc.toString()).toBe(spelled.replaceAll('Lune', 'Luna'));
		expect(both.effects.some((effect) => effect.is(conversionRosterEffect))).toBe(false);
	});

	it('leaves lyrics and unknown names to the replace alone', () => {
		const lyrics = '[Verse 1: Mara Lune]\nLune, Lune\n\n[Chorus: Somebody Lune]\nLune';
		const state = createState(lyrics, roster('Mara Lune'));
		const body = state.update({
			changes: lunes(lyrics).slice(1),
			userEvent: 'input.replace.all'
		});

		expect(body.state.doc.toString()).toBe(
			'[Verse 1: Mara Lune]\nLuna, Luna\n\n[Chorus: Somebody Luna]\nLuna'
		);
		expect(body.effects.some((effect) => effect.is(conversionRosterEffect))).toBe(false);
	});
});

// A featured artist is usually named in one header. There is nothing to
// mirror there, but the record follows the name through the same session, so
// no spelling typed on the way is left for discovery to add as somebody new.
describe('a performer named in only one header', () => {
	const song = ['[Verse 1: Kito]', 'Walk with me', '', '[Verse 2: Mara]', 'Stay with me'].join(
		'\n'
	);
	const pair = roster('Kito', 'Mara');
	const [kito, mara] = pair;
	const verse = song.indexOf('Kito');
	const end = verse + 'Kito'.length;
	const juno = { ...kito, displayName: 'Juno', normalizedKey: 'juno', aliases: ['Kito'] };
	const record = (state: EditorState) => state.field(editorContextField)?.performers;

	/** `letters` typed over the selected Verse 1 name, one key at a time. */
	function over(letters: string, state = createState(song, pair)): EditorState {
		const first = follow(
			state.update({
				changes: { from: verse, to: end, insert: letters.slice(0, 1) },
				userEvent: 'input.type'
			})
		);
		return typeEach(first, '[Verse 1: ', letters.slice(1));
	}

	it('renames the performer letter by letter, in its place, with its id and its color', () => {
		expect(names(over('J'))).toEqual(['J', 'Mara']);
		expect(names(over('Jun'))).toEqual(['Jun', 'Mara']);

		const typed = over('Juno');
		expect(typed.doc.toString()).toBe(song.replace('Kito', 'Juno'));
		// No spelling typed on the way is an alias either.
		expect(record(typed)).toEqual([juno, mara]);

		const both = typeEach(typed, '[Verse 2: ', 'lyn');
		expect(both.doc.toString()).toBe(song.replace('Kito', 'Juno').replace('Mara]', 'Maralyn]'));
		expect(record(both)).toEqual([
			juno,
			{ ...mara, displayName: 'Maralyn', normalizedKey: 'maralyn', aliases: ['Mara'] }
		]);
	});

	it('reports each step with no other header to count, and draws no receipt', () => {
		const transaction = type(createState(song, pair), end, 's');

		expect(transaction.state.doc.toString()).toBe(song.replace('Kito', 'Kitos'));
		expect(transaction.effects.find((effect) => effect.is(headerRenameEffect))?.value).toEqual({
			performerId: 'performer-0',
			previousName: 'Kito',
			displayName: 'Kitos',
			occurrences: 0,
			started: true
		});
		expect(transaction.state.field(headerRenameSessionField)).toMatchObject({
			previousName: 'Kito',
			targets: []
		});
		expect(transaction.state.field(headerRenameReceiptField)).toBeUndefined();
		expect(headerRenameReceiptAction(transaction.state, 'undo')).toBeUndefined();
	});

	it('gives the header to another performer and the first one its record back', () => {
		expect(names(over('Mar'))).toEqual(['Mar', 'Mara']);

		const typed = over('Mara');
		expect(typed.doc.toString()).toBe(song.replace('Kito', 'Mara'));
		// Kito is who it was, named in no header now, and nobody was merged.
		expect(record(typed)).toEqual(pair);
		// Only this header could change, and it is the one being typed in.
		expect(typed.field(headerRenameReceiptField)).toBeUndefined();

		const past = typeEach(typed, '[Verse 1: ', 'h');
		expect(past.doc.toString()).toBe(song.replace('Kito', 'Marah'));
		expect(names(past)).toEqual(['Marah', 'Mara']);
	});

	it('reads a typed joint of roster performers as singers taking the header', () => {
		const dangling = typeEach(createState(song, pair), '[Verse 1: ', ' &');
		expect(dangling.field(headerRenameSessionField)).toBeDefined();
		expect(record(dangling)).toEqual(pair);

		const partial = typeEach(dangling, '[Verse 1: ', ' Mar');
		expect(names(partial)).toEqual(['Kito & Mar', 'Mara']);

		const typed = typeEach(partial, '[Verse 1: ', 'a');
		expect(typed.doc.toString()).toBe(song.replace('Kito]', 'Kito & Mara]'));
		expect(record(typed)).toEqual(pair);
		expect(typed.field(headerRenameReceiptField)).toBeUndefined();
	});

	it('keeps the rename open through an empty name, so the next name is still theirs', () => {
		const cleared = createState(song, pair).update({
			changes: { from: verse, to: end },
			userEvent: 'delete.backward'
		});
		expect(cleared.effects.some((effect) => effect.is(conversionRosterEffect))).toBe(false);
		expect(cleared.state.field(headerRenameSessionField)).toBeDefined();

		const typed = typeEach(follow(cleared), '[Verse 1: ', 'Juno');
		expect(typed.doc.toString()).toBe(song.replace('Kito', 'Juno'));
		expect(record(typed)).toEqual([juno, mara]);
	});

	it('renames in one step when the name is pasted over', () => {
		const pasted = follow(
			createState(song, pair).update({
				changes: { from: verse, to: end, insert: 'Juno' },
				userEvent: 'input.paste'
			})
		);

		expect(pasted.doc.toString()).toBe(song.replace('Kito', 'Juno'));
		expect(record(pasted)).toEqual([juno, mara]);
	});

	it('restores the record when the name is typed back to where it began', () => {
		const renamed = follow(type(createState(song, pair), end, 's'));
		expect(names(renamed)).toEqual(['Kitos', 'Mara']);

		const back = follow(renamed.update({ changes: { from: end, to: end + 1 } }));
		expect(back.doc.toString()).toBe(song);
		expect(record(back)).toEqual(pair);
	});

	it('settles a letter composed inside the name as a step of the same rename', () => {
		const shortened = follow(
			createState(song, pair).update({
				changes: { from: end - 1, to: end },
				selection: { anchor: end - 1 },
				userEvent: 'delete.backward'
			})
		);
		expect(names(shortened)).toEqual(['Kit', 'Mara']);

		const started = shortened.update({ effects: setComposingEffect.of(true) }).state;
		const preedit = follow(
			started.update({
				changes: { from: end - 1, insert: '´' },
				selection: { anchor: end },
				userEvent: 'input.type.compose.start',
				annotations: isolateHistory.of('before')
			})
		);
		// Provisional text renames nobody, and the rename is still open.
		expect(names(preedit)).toEqual(['Kit', 'Mara']);
		expect(preedit.field(headerRenameSessionField)).toBeDefined();

		const composed = follow(
			preedit.update({
				changes: { from: end - 1, to: end, insert: 'ó' },
				selection: { anchor: end },
				userEvent: 'input.type.compose'
			})
		);
		const settled = follow(composed.update({ effects: setComposingEffect.of(false) }));
		expect(settled.doc.toString()).toBe(song.replace('Kito', 'Kitó'));
		expect(record(settled)).toEqual([
			{ ...kito, displayName: 'Kitó', normalizedKey: 'kitó', aliases: ['Kito'] },
			mara
		]);
	});

	// A header that is already closed is complete at the first letter typed
	// into it, so import adds `K` before the name is finished. `K` was nobody's
	// name: kept as an alias it would answer for the next name that begins
	// with it, and the letter after that would rename Kito in every header.
	it('keeps no alias for the first letters of a name typed into a closed header', () => {
		const text = '[Verse 1: ]\nWalk with me';
		const [first] = roster('K');
		// What import does with that first letter.
		const discovered = follow(
			createState(text, []).update({
				changes: { from: text.indexOf(']'), insert: 'K' },
				effects: conversionRosterEffect.of({ before: [], after: [first!] })
			})
		);
		const second = type(discovered, discovered.doc.toString().indexOf(']'), 'i');
		expect(second.effects.find((effect) => effect.is(headerRenameEffect))?.value).toMatchObject({
			previousName: '',
			displayName: 'Ki'
		});

		const typed = typeEach(follow(second), '[Verse 1: ', 'to');
		expect(typed.doc.toString()).toBe('[Verse 1: Kito]\nWalk with me');
		expect(record(typed)).toEqual([
			{ ...first, displayName: 'Kito', normalizedKey: 'kito', aliases: [] }
		]);

		// Once the caret has left the name it is a name like any other.
		const left = typed.update({ selection: { anchor: 0 } }).state;
		const corrected = typeEach(left, '[Verse 1: ', 's');
		expect(record(corrected)).toEqual([
			{ ...first, displayName: 'Kitos', normalizedKey: 'kitos', aliases: ['Kito'] }
		]);
	});

	it('undoes and redoes the whole typed name and the record in one step each', () => {
		const typed = over('Juno', createState(song, pair, conversionRosterHistory));
		const steps: Transaction[] = [];
		undo({ state: typed, dispatch: (step) => steps.push(step) });
		const undone = follow(steps[0]!);
		expect(undone.doc.toString()).toBe(song);
		expect(record(undone)).toEqual(pair);

		redo({ state: undone, dispatch: (step) => steps.push(step) });
		const redone = follow(steps[1]!);
		expect(redone.doc.toString()).toBe(song.replace('Kito', 'Juno'));
		expect(record(redone)).toEqual([juno, mara]);
	});
});
