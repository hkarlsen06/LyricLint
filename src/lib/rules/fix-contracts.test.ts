import { parseDocument } from '#lib/core/parser.js';
import type { Diagnostic, DiagnosticFix, RuleContext } from '#lib/core/types.js';
import { collectSafeFixes, runRules } from './engine.js';
import { getRule } from './registry.js';
import { sourceRegistry } from './data/sources.js';
import { applyEdits, performerRecords, ruleContext, testRevision } from './rule-test-utils.js';
import { describe, expect, it } from 'vitest';

interface FixContract {
	id: string;
	input: string;
	language: string;
	range: [number, number];
	expected: string;
	kind: 'safe' | 'preview';
	performers?: string[];
	label?: string;
}

const contracts: FixContract[] = [
	{
		id: 'syntax.unbalanced-brackets',
		input: '[Verse\nLine',
		language: 'en',
		range: [6, 6],
		expected: '[Verse]\nLine',
		kind: 'safe'
	},
	{
		id: 'syntax.unsupported-voice-markup',
		input: '[Verse]\n<u>Voice',
		language: 'en',
		range: [8, 11],
		expected: '[Verse]\nVoice',
		kind: 'preview',
		label: 'Remove the tags'
	},
	{
		id: 'section.header-language',
		input: '[Verse]\nEn natt',
		language: 'no',
		range: [1, 6],
		expected: '[Vers]\nEn natt',
		kind: 'preview'
	},
	{
		id: 'section.localized-header-preference',
		input: '[Chorus: Ane]\nEn natt',
		language: 'no',
		range: [1, 7],
		expected: '[Refreng: Ane]\nEn natt',
		kind: 'safe'
	},
	{
		id: 'section.header-spacing',
		input: '[Verse]\nFirst\n[Chorus]\nSecond',
		language: 'en',
		range: [14, 22],
		expected: '[Verse]\nFirst\n\n[Chorus]\nSecond',
		kind: 'safe',
		label: 'Add blank line'
	},
	{
		id: 'section.header-missing',
		input: '[Verse]\nFirst\n\nSecond',
		language: 'en',
		range: [15, 15],
		expected: '[Verse]\nFirst\nSecond',
		kind: 'preview',
		label: 'Remove blank line'
	},
	{
		id: 'section.immediate-repeat-spacing',
		input: '[Chorus]\nAgain\nTonight\n\n[Chorus]\nAgain\nTonight',
		language: 'en',
		range: [24, 32],
		expected: '[Chorus]\nAgain\nTonight\nAgain\nTonight',
		kind: 'safe'
	},
	{
		id: 'performer.style-order',
		input: '[Chorus: A, <b>B</b> & <i>C</i>]\nLine',
		language: 'en',
		range: [12, 20],
		expected: '[Chorus: A, <i>C</i> & <b>B</b>]\nLine',
		kind: 'preview',
		label: 'Reorder the names'
	},
	{
		id: 'performer.style-order',
		input: '[Verse: <i>Blair</i>]\n<i>First light</i>\n<i>Then dark</i>',
		language: 'en',
		range: [8, 20],
		expected: '[Verse: Blair]\nFirst light\nThen dark',
		kind: 'preview',
		label: 'Remove performer formatting'
	},
	{
		id: 'performer.style-order',
		input: '[Verse: <i>A</i> & <b>B</b>]\n<i>One</i>\n<b>Two</b>',
		language: 'en',
		range: [8, 16],
		expected: '[Verse: A & <i>B</i>]\nOne\n<i>Two</i>',
		kind: 'preview',
		label: 'Fix the formatting order'
	},
	{
		id: 'performer.redundant-markup',
		input: '[Verse: A & <i>B</i>]\n<i>First</i>\n<i>Second</i>',
		language: 'en',
		range: [30, 38],
		expected: '[Verse: A & <i>B</i>]\n<i>First\nSecond</i>',
		kind: 'safe'
	},
	{
		id: 'performer.parenthetical-boundary',
		input: '[Verse: A & <i>B</i>]\nA <i>(Voice)</i>',
		language: 'en',
		range: [24, 38],
		expected: '[Verse: A & <i>B</i>]\nA (<i>Voice</i>)',
		kind: 'safe',
		label: 'Move formatting inside the parentheses'
	},
	{
		id: 'performer.header-required',
		input: '[Verse]\n<i>First voice\nSecond voice</i>\n<b>Third voice</b>',
		language: 'en',
		range: [1, 6],
		expected: '[Verse]\nFirst voice\nSecond voice\nThird voice',
		kind: 'safe',
		performers: ['A', 'B'],
		label: 'Remove performer formatting'
	},
	{
		id: 'performer.unused-legend-slot',
		input: '[Verse: A & <i>B</i>]\nOnly A sings',
		language: 'en',
		range: [8, 20],
		expected: '[Verse: A]\nOnly A sings',
		kind: 'safe'
	},
	{
		id: 'performer.line-label-forbidden',
		input: '[Verse: Avery]\n[Avery] A line',
		language: 'en',
		range: [15, 22],
		expected: '[Verse: Avery]\nA line',
		kind: 'preview',
		performers: ['Avery'],
		label: 'Remove the line label'
	},
	{
		id: 'spelling.standardized',
		input: '[Verse]\nImma go',
		language: 'en',
		range: [8, 12],
		expected: "[Verse]\nI'ma go",
		kind: 'safe'
	},
	{
		id: 'spelling.standardized',
		input: '[Verse]\nCuz I said so',
		language: 'en',
		range: [8, 11],
		expected: "[Verse]\n'Cause I said so",
		kind: 'preview',
		label: "Replace with 'Cause"
	},
	{
		id: 'symbols.special-characters',
		input: '[Verse]\nYou & me',
		language: 'en',
		range: [12, 13],
		expected: '[Verse]\nYou and me',
		kind: 'preview',
		label: 'Replace with and'
	},
	{
		id: 'quotes.typewriter',
		input: '[Verse]\n“Hello',
		language: 'en',
		range: [8, 9],
		expected: '[Verse]\n"Hello',
		kind: 'safe'
	},
	{
		id: 'contraction.apostrophe',
		input: '[Verse]\nDont go',
		language: 'en',
		range: [8, 12],
		expected: "[Verse]\nDon't go",
		kind: 'preview'
	},
	{
		id: 'grammar.english-pronoun-i',
		input: '[Verse]\nyou and i',
		language: 'en-US',
		range: [16, 17],
		expected: '[Verse]\nyou and I',
		kind: 'preview'
	},
	{
		id: 'spelling.english-common',
		input: '[Verse]\nI will definately stay',
		language: 'en',
		range: [15, 25],
		expected: '[Verse]\nI will definitely stay',
		kind: 'preview'
	},
	{
		id: 'spelling.norwegian-common',
		input: '[Vers]\nDet er desverre sant',
		language: 'no',
		range: [14, 22],
		expected: '[Vers]\nDet er dessverre sant',
		kind: 'preview'
	},
	{
		id: 'spelling.german-common',
		input: '[Strophe]\nDas ist garnicht wahr',
		language: 'de',
		range: [18, 26],
		expected: '[Strophe]\nDas ist gar nicht wahr',
		kind: 'preview'
	},
	{
		id: 'grammar.spanish-contractions',
		input: '[Verso]\nVoy a el mar',
		language: 'es',
		range: [12, 16],
		expected: '[Verso]\nVoy al mar',
		kind: 'preview'
	},
	{
		id: 'spelling.spanish-common',
		input: '[Verso]\nPorfavor ven',
		language: 'es',
		range: [8, 16],
		expected: '[Verso]\nPor favor ven',
		kind: 'preview'
	},
	{
		id: 'spelling.french-common',
		input: '[Couplet]\nJe sais, sa va',
		language: 'fr',
		range: [19, 24],
		expected: '[Couplet]\nJe sais, ça va',
		kind: 'preview'
	},
	{
		id: 'spelling.arabic-common',
		input: '[المقطع]\nلاكن أحبك',
		language: 'ar',
		range: [9, 13],
		expected: '[المقطع]\nلكن أحبك',
		kind: 'preview'
	},
	{
		id: 'spelling.japanese-common',
		input: '[Verse]\nこんにちわ',
		language: 'ja',
		range: [8, 13],
		expected: '[Verse]\nこんにちは',
		kind: 'preview'
	},
	{
		id: 'spelling.korean-common',
		input: '[벌스]\n됬어',
		language: 'ko',
		range: [5, 6],
		expected: '[벌스]\n됐어',
		kind: 'preview'
	},
	{
		id: 'unknown.marker',
		input: '[Verse]\nI heard (?)',
		language: 'en',
		range: [16, 19],
		expected: '[Verse]\nI heard [?]',
		kind: 'safe'
	},
	{
		id: 'sound-effect.asterisks',
		input: '[Verse]\n{laughs}',
		language: 'en',
		range: [8, 16],
		expected: '[Verse]\n*laughs*',
		kind: 'preview'
	},
	{
		id: 'censored.mask',
		input: '[Verse]\nf*** this',
		language: 'en',
		range: [8, 12],
		expected: '[Verse]\n**** this',
		kind: 'preview'
	},
	{
		id: 'adlib.parentheses',
		input: '[Verse]\n(yeah)',
		language: 'en',
		range: [9, 13],
		expected: '[Verse]\n(Yeah)',
		kind: 'preview'
	},
	{
		id: 'capitalization.line-start',
		input: '[Verse]\nthe night is young',
		language: 'en',
		range: [8, 9],
		expected: '[Verse]\nThe night is young',
		kind: 'preview'
	},
	{
		id: 'punctuation.line-ending',
		input: '[Verse]\nLine.',
		language: 'en',
		range: [12, 13],
		expected: '[Verse]\nLine',
		kind: 'preview',
		label: 'Remove the period'
	},
	{
		id: 'punctuation.question',
		input: '[Verse]\nWhere are you',
		language: 'en',
		range: [21, 21],
		expected: '[Verse]\nWhere are you?',
		kind: 'preview'
	},
	{
		id: 'punctuation.doubled-exclamation',
		input: '[Verse]\nTurn it up!!',
		language: 'en',
		range: [18, 20],
		expected: '[Verse]\nTurn it up!',
		kind: 'preview'
	},
	{
		id: 'punctuation.dropped-word-dash',
		input: '[Verse]\nA word—, then silence',
		language: 'en',
		range: [14, 16],
		expected: '[Verse]\nA word— then silence',
		kind: 'preview'
	},
	{
		id: 'text.multiple-spaces',
		input: '[Verse]\nTwo  words',
		language: 'en',
		range: [11, 13],
		expected: '[Verse]\nTwo words',
		kind: 'safe',
		label: 'Use one space'
	},
	{
		id: 'numbers.spell-out',
		input: '[Verse]\nI need 5 reasons',
		language: 'en',
		range: [15, 16],
		expected: '[Verse]\nI need five reasons',
		kind: 'preview'
	}
];

describe('rule fix contracts', () => {
	it.each(contracts)(
		'keeps $id range, severity, provenance, output, and safety classification exact',
		({ id, input, language, range, expected, kind, performers = [], label }) => {
			const rule = getRule(id);
			if (!rule) throw new Error(`Missing rule ${id}`);
			const context: RuleContext = {
				language,
				performers: performerRecords(performers),
				sources: sourceRegistry,
				ruleSetVersion: 'contract-test',
				revision: 73
			};
			const diagnostics = rule.check(parseDocument(input), context);
			expect(diagnostics).toHaveLength(1);
			const diagnostic = diagnostics[0]!;

			expect([diagnostic.from, diagnostic.to]).toEqual(range);
			expect(diagnostic.severity).toBe(rule.defaultSeverity);
			expect(diagnostic.sourceIds.length).toBeGreaterThan(0);
			for (const sourceId of diagnostic.sourceIds) {
				expect(sourceRegistry.get(sourceId), sourceId).toMatchObject({ reviewStatus: 'reviewed' });
			}

			expect(diagnostic.fixes).toHaveLength(1);
			const fix = diagnostic.fixes![0]!;
			expect(fix.kind).toBe(kind);
			if (label) {
				expect(fix.label).toBe(label);
			}
			expect(fix.edit.baseRevision).toBe(73);
			const output = applyEdits(input, fix.edit.edits);
			expect(output).toBe(expected);
			expect(parseDocument(output).text).toBe(expected);
			expect(parseDocument(output).syntaxIssues).toEqual([]);
			expect(rule.check(parseDocument(output), context)).toEqual([]);

			if (kind === 'preview') {
				expect(collectSafeFixes([diagnostic])).toEqual([]);
			} else {
				expect(collectSafeFixes([diagnostic])).toEqual([fix]);
			}
		}
	);
});

interface SafeFixBatch {
	id: string;
	input: string;
	expected: string;
	fixes: number;
	language?: string;
	performers?: string[];
}

/**
 * One multi-match document per rule that emits safe fixes. A single occurrence
 * is covered above; these pin what `collectSafeFixes` hands a bulk applier when
 * the same rule fires several times in one document.
 */
const safeFixBatches: SafeFixBatch[] = [
	{
		id: 'syntax.unbalanced-brackets',
		input: '[Verse\nLine\n\n[Chorus\nMore',
		expected: '[Verse]\nLine\n\n[Chorus]\nMore',
		fixes: 2
	},
	{
		id: 'section.localized-header-preference',
		input: '[Chorus: Ane]\nEn natt\n\n[Bridge]\nEn dag',
		expected: '[Refreng: Ane]\nEn natt\n\n[Bro]\nEn dag',
		fixes: 2,
		language: 'no'
	},
	{
		id: 'section.header-spacing',
		input: '[Intro]\nOpen\n[Verse]\nFirst\n[Chorus]\nSecond',
		expected: '[Intro]\nOpen\n\n[Verse]\nFirst\n\n[Chorus]\nSecond',
		fixes: 2
	},
	{
		id: 'section.immediate-repeat-spacing',
		input: '[Chorus]\nA\nB\n\n[Chorus]\nA\nB\n\n[Verse]\nC\n\n[Verse]\nC',
		expected: '[Chorus]\nA\nB\nA\nB\n\n[Verse]\nC\nC',
		fixes: 2
	},
	{
		id: 'performer.header-required',
		input: '[Verse]\n<i>First</i>\n\n[Chorus]\n<b>Second</b>',
		expected: '[Verse]\nFirst\n\n[Chorus]\nSecond',
		fixes: 2,
		performers: ['A', 'B']
	},
	{
		id: 'performer.redundant-markup',
		input:
			'[Verse: A & <i>B</i>]\n<i>First</i>\n<i>Second</i>\n\n[Chorus: A & <i>B</i>]\n<i>Third</i> <i>Fourth</i>',
		expected:
			'[Verse: A & <i>B</i>]\n<i>First\nSecond</i>\n\n[Chorus: A & <i>B</i>]\n<i>Third Fourth</i>',
		fixes: 2,
		performers: ['A', 'B']
	},
	{
		id: 'performer.parenthetical-boundary',
		input: '[Verse: A & <i>B</i>]\nA <i>(First)</i>\nB <i>(Second)</i>',
		expected: '[Verse: A & <i>B</i>]\nA (<i>First</i>)\nB (<i>Second</i>)',
		fixes: 2,
		performers: ['A', 'B']
	},
	{
		id: 'performer.unused-legend-slot',
		input: '[Verse: A & <i>B</i>]\nOnly A sings\n\n[Chorus: C & <i>D</i>]\nOnly C sings',
		expected: '[Verse: A]\nOnly A sings\n\n[Chorus: C]\nOnly C sings',
		fixes: 2,
		performers: ['A', 'B', 'C', 'D']
	},
	{
		id: 'spelling.standardized',
		input: '[Verse]\nlil whoa oughtta\nboujee skrt trynna ya’ll tho',
		expected: "[Verse]\nlil' woah oughta\nbougie skrrt tryna y'all though",
		fixes: 8
	},
	{
		id: 'spelling.standardized',
		input: '[Verse]\nok\nok then\nWell ok',
		expected: '[Verse]\nOkay\nOkay then\nWell okay',
		fixes: 3
	},
	{
		id: 'quotes.typewriter',
		input: '[Verse]\n‘a’ said “b”\nAnd ’tis “c”',
		expected: '[Verse]\n\'a\' said "b"\nAnd \'tis "c"',
		fixes: 7
	},
	{
		id: 'text.multiple-spaces',
		input: '[Verse]\nOne  two   three',
		expected: '[Verse]\nOne two three',
		fixes: 2
	},
	{
		id: 'unknown.marker',
		input: '[Verse]\nI heard (?) and (??)\nAgain (????)',
		expected: '[Verse]\nI heard [?] and [?]\nAgain [?]',
		fixes: 3
	}
];

describe('batched safe fixes', () => {
	it.each(safeFixBatches)(
		'$id rewrites every match at once and reaches a fixed point',
		({ id, input, expected, fixes: expectedCount, language = 'en', performers = [] }) => {
			const rule = getRule(id);
			if (!rule) throw new Error(`Missing rule ${id}`);
			const context = ruleContext({ language, performers });
			const diagnostics = rule.check(parseDocument(input), context);
			const fixes = collectSafeFixes(diagnostics);

			expect(fixes).toHaveLength(expectedCount);
			expect(diagnostics.flatMap((diagnostic) => diagnostic.fixes ?? [])).toEqual(fixes);
			expect(fixes.every((fix) => fix.edit.baseRevision === testRevision)).toBe(true);

			// A single rule's own safe fixes must be disjoint, or a bulk applier
			// would have to arbitrate between them.
			const edits = fixes
				.flatMap((fix) => fix.edit.edits)
				.sort((left, right) => left.from - right.from);
			expect(edits.every((edit, index) => index === 0 || edit.from >= edits[index - 1]!.to)).toBe(
				true
			);

			const output = applyEdits(input, edits);
			expect(output).toBe(expected);
			expect(parseDocument(output).syntaxIssues).toEqual([]);
			expect(rule.check(parseDocument(output), context)).toEqual([]);
		}
	);
});

function safeFixesOffered(diagnostics: readonly Diagnostic[]): DiagnosticFix[] {
	return diagnostics.flatMap(
		(diagnostic) => diagnostic.fixes?.filter((fix) => fix.kind === 'safe') ?? []
	);
}

function disjoint(fixes: readonly DiagnosticFix[]): boolean {
	const edits = fixes
		.flatMap((fix) => fix.edit.edits)
		.sort((left, right) => left.from - right.from);
	return edits.every((edit, index) => index === 0 || edit.from >= edits[index - 1]!.to);
}

describe('cross-rule safe fixes', () => {
	// Two rules legitimately target the same text here: the repeat-spacing join
	// deletes the second header that the localization rule wants to rename.
	const input = '[Chorus]\nEn natt\n\n[Chorus]\nEn natt';

	it('offers overlapping fixes individually but never batches them together', () => {
		const context = ruleContext({ language: 'no' });
		const diagnostics = runRules(parseDocument(input), context);
		const offered = safeFixesOffered(diagnostics);
		const batch = collectSafeFixes(diagnostics);

		// Every fix stays available for individual application; the batch is the
		// subset that can be applied as one atomic edit.
		expect(disjoint(offered)).toBe(false);
		expect(batch.length).toBeLessThan(offered.length);
		expect(disjoint(batch)).toBe(true);
		expect(batch.every((fix) => offered.includes(fix))).toBe(true);
	});

	it('applies as one atomic edit without corrupting the document', () => {
		const context = ruleContext({ language: 'no' });
		const batch = collectSafeFixes(runRules(parseDocument(input), context));
		const output = applyEdits(
			input,
			batch.flatMap((fix) => fix.edit.edits)
		);

		expect(output).toBe('[Refreng]\nEn natt\nEn natt');
		// The regression this guards: applying every offered fix used to yield
		// '[Refreng]\nEn natt\n\nEn natt', a half-applied join.
		expect(output).not.toContain('\n\n');
		expect(parseDocument(output).syntaxIssues).toEqual([]);
	});

	it('leaves no safe fix that the batch silently swallowed', () => {
		const context = ruleContext({ language: 'no' });
		const batch = collectSafeFixes(runRules(parseDocument(input), context));
		const output = applyEdits(
			input,
			batch.flatMap((fix) => fix.edit.edits)
		);

		// A dropped fix is deferred, not discarded: re-running the engine against
		// the new text must either re-offer it or show it is no longer needed.
		const remaining = runRules(parseDocument(output), ruleContext({ language: 'no' }));
		expect(safeFixesOffered(remaining)).toEqual([]);
	});

	it('converges a split parenthetical on the guide’s form, parentheses outside', () => {
		// Two wrappers filling one parenthetical are redundant-markup's finding
		// alone; the parentheses are already outside the formatting, which is the
		// form the guide's own examples write, so the boundary rule has nothing to
		// say before the merge or after it.
		const source = '[Verse: A & <i>B</i>]\nA sings\n(<i>Call</i> <i>back</i>)';
		const context = ruleContext({ performers: ['A', 'B'] });
		const diagnostics = runRules(parseDocument(source), context);
		const batch = collectSafeFixes(diagnostics);

		expect(diagnostics.map((finding) => finding.ruleId)).not.toContain(
			'performer.parenthetical-boundary'
		);
		expect(diagnostics.map((finding) => finding.ruleId)).toContain('performer.redundant-markup');
		const merged = applyEdits(source, batch[0]!.edit.edits);
		expect(merged).toBe('[Verse: A & <i>B</i>]\nA sings\n(<i>Call back</i>)');
		const remaining = runRules(parseDocument(merged), context);
		expect(remaining.map((finding) => finding.ruleId)).not.toContain(
			'performer.parenthetical-boundary'
		);
	});

	it('refuses two insertions competing for one offset', () => {
		// No enabled rule pair produces this today, but zero-width edits do not
		// overlap by range arithmetic, so the ordering ambiguity needs its own guard.
		const insertion = (ruleId: string, insert: string): Diagnostic => ({
			ruleId,
			severity: 'warning',
			from: 4,
			to: 4,
			message: `${ruleId} message`,
			explanation: `${ruleId} explanation`,
			sourceIds: [],
			fixes: [
				{
					kind: 'safe',
					label: `Insert ${insert}`,
					edit: { baseRevision: testRevision, edits: [{ from: 4, to: 4, insert }] }
				}
			]
		});

		const batch = collectSafeFixes([insertion('a.rule', 'X'), insertion('b.rule', 'Y')]);

		expect(batch).toHaveLength(1);
		expect(batch[0]?.label).toBe('Insert X');
	});
});

describe('Genius annotation and performer boundaries', () => {
	it.each([
		['unknown.marker', '[I heard (?) again](123456)'],
		['unknown.improvised-marker', '[I heard\n??? again](123456)'],
		['section.header-prose', '[I heard\nVERSE 1:\nagain](123456)'],
		['sound-effect.asterisks', 'I love [music](123456)'],
		['numbers.spell-out', 'I heard [you](5)'],
		['punctuation.parenthesis-spacing', '[Sing](123456)ing']
	])('keeps %s from rewriting annotation syntax in %s', (id, lyric) => {
		const text = '[Verse]\n' + lyric;
		const diagnostics = runRules(parseDocument(text), ruleContext());
		expect(
			diagnostics.filter((item) => item.ruleId === id).flatMap((item) => item.fixes ?? [])
		).toEqual([]);
	});

	it('still checks sung words inside a link and plain markers beside it', () => {
		const text = '[Verse]\n[Only 5 reasons](5) (?)';
		const findings = runRules(parseDocument(text), ruleContext()).filter(
			(item) => item.ruleId === 'numbers.spell-out' || item.ruleId === 'unknown.marker'
		);
		const edits = findings.flatMap((finding) => finding.fixes?.[0]?.edit.edits ?? []);
		expect(applyEdits(text, edits)).toBe('[Verse]\n[Only five reasons](5) [?]');
	});

	it.each(['(<i>?</i>)', '(<i>??) tonight</i>', '<i>I hear (??</i>) tonight'])(
		'keeps performer tags intact around %s in a bulk fix',
		(lyric) => {
			const text = '[Verse: A & <i>B</i>]\nA sings\n' + lyric + ' (?)';
			const batch = collectSafeFixes(
				runRules(parseDocument(text), ruleContext({ performers: ['A', 'B'] }))
			);
			const fixed = applyEdits(
				text,
				batch.flatMap((fix) => fix.edit.edits)
			);
			expect(fixed).toBe(text.slice(0, -3) + '[?]');
			expect(
				collectSafeFixes(runRules(parseDocument(fixed), ruleContext({ performers: ['A', 'B'] })))
			).toEqual([]);
		}
	);
});
