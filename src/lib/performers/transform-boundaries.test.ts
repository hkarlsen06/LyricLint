import { parseDocument } from '#lib/core/parser.js';
import type {
	AtomicDocumentEdit,
	PerformerRecord,
	SerializedSelection,
	TextEdit
} from '#lib/core/types.js';
import {
	assignVoiceGroup,
	assignVoiceLegend,
	assignmentEntry,
	assignmentSelectionRange,
	canAssignVoiceGroup,
	sectionVoiceTarget
} from './transform.js';
import { narrowEdit } from './transform.js';
import { describe, expect, it } from 'vitest';

const header = '[Verse: A & <i>B</i>]\n';

const roster: PerformerRecord[] = ['A', 'B'].map((displayName, order) => ({
	id: displayName,
	displayName,
	normalizedKey: displayName.toLocaleLowerCase(),
	aliases: [],
	colorId: `color-${order}`,
	order
}));

function applyEdits(text: string, edits: readonly TextEdit[]): string {
	let output = text;
	for (const edit of [...edits].sort((left, right) => right.from - left.from)) {
		output = `${output.slice(0, edit.from)}${edit.insert}${output.slice(edit.to)}`;
	}
	return output;
}

function inverseEdits(original: string, atomic: AtomicDocumentEdit): TextEdit[] {
	let delta = 0;
	return atomic.edits.map((edit) => {
		const from = edit.from + delta;
		const inverse = {
			from,
			to: from + edit.insert.length,
			insert: original.slice(edit.from, edit.to)
		};
		delta += edit.insert.length - (edit.to - edit.from);
		return inverse;
	});
}

function visibleText(text: string): string {
	return text.replaceAll(/<\/?(?:i|b)>/gu, '');
}

interface BoundaryCase {
	name: string;
	input: string;
	selection(input: string): SerializedSelection;
	expected: string;
	selectedText: string;
	/**
	 * The exact text each edit replaces, which is what changed and not the line
	 * it was computed over.
	 *
	 * An edit's range is read downstream as a claim about what the user wrote
	 * over: `carryHoles` in `extensions/section-links.ts` keeps a divergent run a
	 * change is contained in and destroys one it merely overlaps, and line
	 * anchors map the same way. A whole-line claim for two inserted tags
	 * therefore mirrored a one-copy ad-lib into every linked chorus. These are
	 * the seeds `narrowEdit` leaves, and each is clamped so the selection stays
	 * inside its own edit, which is why case three keeps the tail it does.
	 */
	undoSeeds: string[];
}

const boundaryCases: BoundaryCase[] = [
	{
		name: 'partial ASCII word',
		input: `${header}Hello world`,
		selection(input) {
			const from = input.indexOf('ell');
			return { anchor: from, head: from + 3 };
		},
		expected: `${header}H<i>ell</i>o world`,
		selectedText: 'ell',
		undoSeeds: ['ell']
	},
	{
		name: 'leading and trailing whitespace',
		input: `${header} Hello world `,
		selection(input) {
			return { anchor: header.length, head: input.length };
		},
		expected: `${header} <i>Hello world</i> `,
		selectedText: 'Hello world',
		undoSeeds: ['Hello world']
	},
	{
		name: 'selection crossing an existing italic span boundary',
		input: `${header}He<i>llo wo</i>rld`,
		selection(input) {
			return {
				anchor: input.indexOf('lo'),
				head: input.indexOf('rld') + 'rld'.length
			};
		},
		expected: `${header}He<i>llo world</i>`,
		selectedText: 'lo world',
		undoSeeds: ['lo wo</i>rld']
	},
	{
		name: 'equivalent spans adjacent on both sides',
		input: `${header}<i>Hi</i>there<i>!</i>`,
		selection(input) {
			const from = input.indexOf('there');
			return { anchor: from, head: from + 'there'.length };
		},
		expected: `${header}<i>Hithere!</i>`,
		selectedText: 'there',
		undoSeeds: ['</i>there<i>']
	},
	{
		name: 'partial ZWJ emoji grapheme',
		input: `${header}A 👩‍🎤 sings`,
		selection(input) {
			const from = input.indexOf('👩‍🎤');
			return { anchor: from + 1, head: from + '👩‍🎤'.length - 1 };
		},
		expected: `${header}A <i>👩‍🎤</i> sings`,
		selectedText: '👩‍🎤',
		undoSeeds: ['👩‍🎤']
	},
	{
		name: 'partial flag grapheme',
		input: `${header}A 🇳🇴 sings`,
		selection(input) {
			const from = input.indexOf('🇳🇴');
			return { anchor: from + 1, head: from + '🇳🇴'.length - 1 };
		},
		expected: `${header}A <i>🇳🇴</i> sings`,
		selectedText: '🇳🇴',
		undoSeeds: ['🇳🇴']
	}
];

describe('destructive performer transform boundaries', () => {
	it.each(
		['Ah', '(Ah)', 'Ah)', '(Ah'].flatMap((selected) =>
			[false, true].map((backwards) => ({ selected, backwards }))
		)
	)(
		'reassigns the complete ad-lib selected as $selected (backwards: $backwards)',
		({ selected, backwards }) => {
			const input = `${header}First voice\n<i>First italic line\nSecond italic line (Okay)\nJeg og Santana i en helt ny by (Ah)</i>`;
			const from = input.indexOf(selected);
			const to = from + selected.length;
			const result = assignVoiceGroup({
				revision: 41,
				text: input,
				document: parseDocument(input),
				selection: backwards ? { anchor: to, head: from } : { anchor: from, head: to },
				performerIds: ['A'],
				roster
			});
			expect(result.status).toBe('applied');
			if (result.status !== 'applied') throw new Error(result.reason);
			const output = applyEdits(input, result.edit.edits);
			expect(output).toBe(
				`${header}First voice\n<i>First italic line\nSecond italic line (Okay)\nJeg og Santana i en helt ny by</i> (Ah)`
			);
			expect(visibleText(output)).toBe(visibleText(input));
			expect(parseDocument(output).syntaxIssues).toEqual([]);
			const after = result.edit.selectionAfter!;
			expect(
				output.slice(Math.min(after.anchor, after.head), Math.max(after.anchor, after.head))
			).toBe('Ah');
			expect(after.anchor > after.head).toBe(backwards);
			expect(result.edit.edits.every((edit) => edit.from >= input.indexOf(' by ') + 3)).toBe(true);
			expect(applyEdits(output, inverseEdits(input, result.edit))).toBe(input);
		}
	);

	it.each(boundaryCases)(
		'keeps wrappers and undo bytes exact for $name',
		({ input, selection, expected, selectedText, undoSeeds }) => {
			const result = assignVoiceGroup({
				revision: 41,
				text: input,
				document: parseDocument(input),
				selection: selection(input),
				performerIds: ['B'],
				roster
			});

			expect(result.status).toBe('applied');
			if (result.status !== 'applied') {
				throw new Error(`Boundary transform was blocked: ${result.reason}`);
			}

			const output = applyEdits(input, result.edit.edits);
			expect(output).toBe(expected);
			expect(result.edit.baseRevision).toBe(41);
			expect(result.edit.edits.map((edit) => input.slice(edit.from, edit.to))).toEqual(undoSeeds);
			expect(visibleText(output)).toBe(visibleText(input));
			expect(parseDocument(output).syntaxIssues).toEqual([]);
			expect(
				output.slice(result.edit.selectionAfter?.anchor, result.edit.selectionAfter?.head)
			).toBe(selectedText);
			expect(applyEdits(output, inverseEdits(input, result.edit))).toBe(input);
		}
	);

	it.each([
		['at the start', '<i>(Ah) First\nSecond</i>', 'Ah', '(Ah) <i>First\nSecond</i>'],
		[
			'in the middle',
			'<i>First\nSecond (Ah) tail\nThird</i>',
			'Ah',
			'<i>First\nSecond</i> (Ah) <i>tail\nThird</i>'
		],
		[
			'with nested parentheses',
			'<i>First\nSecond ((Ah)) tail</i>',
			'Ah',
			'<i>First\nSecond</i> ((Ah)) <i>tail</i>'
		],
		[
			'inside a partial ad-lib',
			'<i>First\nSecond (Ah yeah)</i>',
			'Ah',
			'<i>First\nSecond (</i>Ah <i>yeah)</i>'
		],
		['with trailing whitespace', '<i>Word \r\n</i>', 'Word', 'Word \r\n'],
		['with leading whitespace', '<i> Word</i>', 'Word', ' Word'],
		['with CRLF', '<i>First\r\nSecond (Ah)</i>', 'Ah)', '<i>First\r\nSecond</i> (Ah)']
	])('preserves surrounding lyrics %s', (_label, body, selected, expected) => {
		const input = header + body;
		const from = input.indexOf(selected);
		const result = assignVoiceGroup({
			revision: 41,
			text: input,
			document: parseDocument(input),
			selection: { anchor: from, head: from + selected.length },
			performerIds: ['A'],
			roster
		});
		expect(result.status).toBe('applied');
		if (result.status !== 'applied') throw new Error(result.reason);
		const output = applyEdits(input, result.edit.edits);
		expect(output).toBe(header + expected);
		expect(visibleText(output)).toBe(visibleText(input));
		expect(parseDocument(output).syntaxIssues).toEqual([]);
		expect(output.slice(result.edit.selectionAfter?.anchor, result.edit.selectionAfter?.head)).toBe(
			selected.replace(/[()]/gu, '')
		);
		expect(applyEdits(output, inverseEdits(input, result.edit))).toBe(input);
	});

	it('switches an ad-lib to another styled voice without fragmenting the surrounding voice', () => {
		const legend = '[Verse: A, <i>B</i> & <b>C</b>]\n';
		const input = `${legend}<i>First\nSecond (Ah)\nThird</i>`;
		const from = input.indexOf('Ah)');
		const result = assignVoiceGroup({
			revision: 41,
			text: input,
			document: parseDocument(input),
			selection: { anchor: from, head: from + 3 },
			performerIds: ['C'],
			roster: [
				...roster,
				{ ...roster[0]!, id: 'C', displayName: 'C', normalizedKey: 'c', order: 2 }
			]
		});
		expect(result.status).toBe('applied');
		if (result.status !== 'applied') throw new Error(result.reason);
		const output = applyEdits(input, result.edit.edits);
		expect(output).toBe(`${legend}<i>First\nSecond</i> (<b>Ah</b>)\n<i>Third</i>`);
		expect(output.slice(result.edit.selectionAfter?.anchor, result.edit.selectionAfter?.head)).toBe(
			'Ah'
		);
		expect(parseDocument(output).syntaxIssues).toEqual([]);
		expect(applyEdits(output, inverseEdits(input, result.edit))).toBe(input);
	});

	it('leaves an ad-lib in its existing multiline voice unchanged', () => {
		const input = `${header}<i>First\nSecond (Ah)\nThird</i>`;
		const from = input.indexOf('Ah');
		expect(
			assignVoiceGroup({
				revision: 41,
				text: input,
				document: parseDocument(input),
				selection: { anchor: from, head: from + 2 },
				performerIds: ['B'],
				roster
			})
		).toEqual({ status: 'blocked', reason: 'invalid-range' });
	});
});

// The cases above run through the transform, which only ever hands `narrowEdit`
// a pair of strings that agree about their surrogates. A caller that does not
// (the section-link mirror writes a peer's whole shared run against another
// copy's text) can put the boundary between the halves of a pair in *one* of
// them, and the guards used to read `insert` alone.
describe('narrowEdit surrogate boundaries', () => {
	/** Every index a pair straddles in a string, for the assertion below. */
	function splitPoints(text: string): number[] {
		const inside: number[] = [];
		for (let at = 1; at < text.length; at += 1) {
			const high = text.charCodeAt(at - 1);
			const low = text.charCodeAt(at);
			if (high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff) inside.push(at);
		}
		return inside;
	}

	it.each([
		// The pair is `original`'s: the strings part at the low half, so `insert`
		// carries an ordinary character where the guard used to look.
		['a pair only the original completes', 'a😀', 'a\uD83Dx'],
		// And the same from the other end, where the shared character at the
		// boundary is the low half and only `original` has the high one before it.
		['a pair only the original opens', '😀b', 'x\uDE00b']
	])('never cuts %s', (_case, original, insert) => {
		const edit = narrowEdit(0, original, insert);

		// The edit still says what it says: applied, it produces `insert`.
		expect(`${original.slice(0, edit.from)}${edit.insert}${original.slice(edit.to)}`).toBe(insert);
		expect(splitPoints(original)).not.toContain(edit.from);
		expect(splitPoints(original)).not.toContain(edit.to);
		expect(splitPoints(insert)).not.toContain(edit.from);
	});

	// The clamp the rendered-line callers depend on: the mapped selection stays
	// inside the edit, so a narrower range may never start after it or end
	// before it.
	it('keeps the selected span inside the edit it narrowed to', () => {
		const original = 'Hello world';
		const insert = 'Hello <i>world</i>';
		// `world` where it lands in the rendered text, which is what
		// `insertedOffset` measures a mapped selection against.
		const edit = narrowEdit(0, original, insert, { from: 9, to: 14 });

		expect(edit.from).toBeLessThanOrEqual(9);
		expect(insert.length - (original.length - edit.to)).toBeGreaterThanOrEqual(14);
	});
});

// The picker asks this before it opens itself over a selection nobody invited
// it to, so every `false` here has to be a range `assignVoiceGroup` would have
// refused: a card that could only fail is worse than no card.
describe('canAssignVoiceGroup', () => {
	const text = '[Verse: A]\nFirst line\nSecond line\n\n[Chorus: A]\nThird line';
	const document = parseDocument(text);

	function range(needle: string): SerializedSelection {
		const anchor = text.indexOf(needle);
		return { anchor, head: anchor + needle.length };
	}

	it.each([
		['lyric text', range('First')],
		['a whole lyric line', range('First line')],
		['two lyric lines in one section', range('First line\nSecond line')]
	])('offers an assignment for %s', (_label, selection) => {
		expect(canAssignVoiceGroup(document, selection)).toBe(true);
	});

	it.each([
		['a section header', range('[Verse: A]')],
		['the legend inside a header', range('A]')],
		['a selection crossing two sections', range('Second line\n\n[Chorus: A]\nThird')],
		['whitespace', range('\n\n')]
	])('refuses %s', (_label, selection) => {
		expect(canAssignVoiceGroup(document, selection)).toBe(false);
	});

	// A caret normalizes to its own line, exactly as it does for the transform.
	// Ruling collapsed selections out is the anchor reporter's job and stays
	// there: this answers what a range could take, not whether one was made.
	it('answers for a caret as it does for the line the caret is in', () => {
		expect(canAssignVoiceGroup(document, { anchor: 12, head: 12 })).toBe(true);
		expect(canAssignVoiceGroup(document, { anchor: 2, head: 2 })).toBe(false);
	});

	it('refuses a document with no section header to write the legend into', () => {
		const bare = 'First line\nSecond line';

		expect(canAssignVoiceGroup(parseDocument(bare), { anchor: 0, head: 5 })).toBe(false);
	});

	it.each([
		['a section header', range('[Verse: A]')],
		['a selection crossing two sections', range('Second line\n\n[Chorus: A]\nThird')]
	])('agrees with the transform, which blocks %s', (_label, selection) => {
		const result = assignVoiceGroup({
			revision: 0,
			text,
			document,
			selection,
			performerIds: ['A'],
			roster
		});

		expect(result.status).toBe('blocked');
	});
});

// A caret names no passage, so the question it carries is its section's: who
// sings it. Every target here has to be a section `assignVoiceLegend` would
// write the plain group into, for the reason above: the card must not open on
// a question that can only be refused.
describe('sectionVoiceTarget', () => {
	const text = 'Intro words\n\n[Verse 1]\nFirst line\nSecond line\n\n[Chorus: A]\nThird line';
	const document = parseDocument(text);
	const verse = text.indexOf('[Verse 1]');
	const chorus = text.indexOf('[Chorus: A]');

	it.each([
		['on the header line', verse + 3],
		['at the start of a lyric line', text.indexOf('First line')],
		['inside a lyric line', text.indexOf('Second') + 3],
		['at the end of the section', text.indexOf('Second line') + 'Second line'.length]
	])('names the section for a caret %s', (_label, position) => {
		expect(sectionVoiceTarget(document, position)).toEqual({ sectionFrom: verse });
	});

	it('names a section that already has a plain voice, so the name can be changed', () => {
		expect(sectionVoiceTarget(document, text.length)).toEqual({ sectionFrom: chorus });
	});

	it('has no section for lyrics that stand under no header', () => {
		expect(sectionVoiceTarget(document, 3)).toBeUndefined();
	});

	it.each([
		['a header that is not closed', '[Verse 1\nFirst line'],
		['a section styled all the way through', '[Verse 1]\n<i>First line</i>'],
		['a section with no lyrics yet', '[Verse 1]\n'],
		['a legend that names one slot twice', '[Verse 1: A & B, C & D]\nFirst line']
	])('has no question to ask of %s', (_label, source) => {
		expect(sectionVoiceTarget(parseDocument(source), source.length)).toBeUndefined();
	});

	it('leaves Musixmatch to its selections: there is no header to write', () => {
		const musixmatch = parseDocument('#VERSE\nFirst line', { profile: 'musixmatch' });

		expect(sectionVoiceTarget(musixmatch, 9)).toBeUndefined();
	});

	it('names only sections the legend transform will write', () => {
		for (const position of [verse + 3, text.length]) {
			const target = sectionVoiceTarget(document, position);
			expect(target).toBeDefined();
			const result = assignVoiceLegend({
				revision: 1,
				text,
				document,
				roster,
				sectionFrom: target!.sectionFrom,
				assignments: [{ styleSlot: 1, performerIds: [roster[0].id] }],
				unwrapSlots: []
			});
			// The chorus already says `A`, so the same answer writes nothing and
			// the card keeps Apply disabled for it; a new section takes the name.
			expect(result.status).toBe(position === text.length ? 'blocked' : 'applied');
		}
	});
});

describe('assignmentEntry', () => {
	const text = '[Verse 1]\nFirst line\nSecond line\n\nLoose line';
	const document = parseDocument(text);

	it('asks about the selected lyrics when there are any', () => {
		const anchor = text.indexOf('First');

		expect(assignmentEntry(document, { anchor, head: anchor + 5 })).toEqual({ kind: 'selection' });
	});

	it('asks about the section for a bare caret, wherever in it the caret stands', () => {
		const head = text.indexOf('Second') + 2;

		expect(assignmentEntry(document, { anchor: head, head })).toEqual({
			kind: 'section',
			sectionFrom: 0
		});
	});

	it('treats a whitespace-only selection as the caret it amounts to', () => {
		const anchor = text.indexOf('\nSecond');

		expect(assignmentEntry(document, { anchor, head: anchor + 1 })).toEqual({
			kind: 'section',
			sectionFrom: 0
		});
	});

	it('offers nothing for a selection the transform would refuse', () => {
		expect(assignmentEntry(document, { anchor: 0, head: 9 })).toBeUndefined();
	});

	it('offers nothing for a caret under no header', () => {
		const headless = parseDocument('Loose line');

		expect(assignmentEntry(headless, { anchor: 4, head: 4 })).toBeUndefined();
	});
});

// The picker's pre-selection is derived against this range, not the raw
// selection: the chips lit on open are part of what Apply writes, so which
// voice groups they are read from has to be the transform's own answer.
describe('assignmentSelectionRange', () => {
	const text = '[Verse: A]\nFirst line\nSecond line (<i>Yeah</i>)';
	const document = parseDocument(text);

	it('returns a trimmed selection as the transform will act on it', () => {
		const from = text.indexOf('First line');

		expect(
			assignmentSelectionRange(document, { anchor: from, head: from + 'First line\n'.length })
		).toEqual({ from, to: from + 'First line'.length });
	});

	it('grows a caret to the line the transform would rewrite', () => {
		const from = text.indexOf('First line');

		expect(assignmentSelectionRange(document, { anchor: from + 2, head: from + 2 })).toEqual({
			from,
			to: from + 'First line'.length
		});
	});

	it('shrinks a lone parenthetical inside its parens, as the assignment does', () => {
		const parenthetical = '(<i>Yeah</i>)';
		const from = text.indexOf(parenthetical);

		expect(
			assignmentSelectionRange(document, { anchor: from, head: from + parenthetical.length })
		).toEqual({ from: from + 1, to: from + parenthetical.length - 1 });
	});

	it('answers a refused selection with undefined', () => {
		const from = text.indexOf('\n');

		expect(assignmentSelectionRange(document, { anchor: from, head: from + 1 })).toBeUndefined();
	});
});
