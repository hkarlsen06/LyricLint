import { beforeAll, describe, expect, it } from 'vitest';
import { parseDocument } from '#lib/core/parser.js';
import type { PerformerRecord, RuleContext } from '#lib/core/types.js';
import { loadStatisticalLanguageDetector } from '#lib/languages/detect.js';
import { enabledRules, getRule } from '../registry.js';
import { sourceRegistry } from '../data/sources.js';
// The cases live in a module of their own because the public rule reference
// derives its pages from the same examples this suite verifies. See
// `policy-cases.ts` for why the two consumers must not have separate copies.
import { policyCases as cases, type RulePolicyCase } from './policy-cases.js';

beforeAll(() => loadStatisticalLanguageDetector());

function records(names: string[]): PerformerRecord[] {
	return names.map((displayName, order) => ({
		id: `p-${order}`,
		displayName,
		normalizedKey: displayName.toLocaleLowerCase('en'),
		aliases: [],
		colorId: `c-${order}`,
		order
	}));
}

function lint(caseData: RulePolicyCase, text: string, ambiguous = false): number {
	const rule = getRule(caseData.id);
	if (!rule) {
		throw new Error(`Missing enabled rule ${caseData.id}`);
	}
	let performerNames = caseData.performers ?? ['A'];
	if (caseData.id === 'performer.header-required' && ambiguous) {
		performerNames = ['A'];
	}
	const context: RuleContext = {
		language: caseData.language ?? 'en',
		performers: records(performerNames),
		sources: sourceRegistry,
		ruleSetVersion: '2026.07.24.4',
		revision: 12
	};
	return rule.check(parseDocument(text), context).length;
}

describe('every enabled rule has valid, invalid, and ambiguous policy coverage', () => {
	it.each(cases)('$id', (caseData) => {
		expect(lint(caseData, caseData.invalid), 'invalid example').toBeGreaterThan(0);
		expect(lint(caseData, caseData.valid), 'valid example').toBe(0);
		expect(lint(caseData, caseData.ambiguous, true), 'ambiguous example').toBe(0);
	});
});

const englishGatedRuleIds = new Set(['numbers.decade-apostrophe', 'spelling.texting-shorthand']);

describe.each(['en-US', 'en-GB'])('English policy coverage under %s', (language) => {
	it.each(cases.filter((caseData) => englishGatedRuleIds.has(caseData.id)))('$id', (caseData) => {
		for (const [label, text, ambiguous] of [
			['invalid', caseData.invalid, false],
			['valid', caseData.valid, false],
			['ambiguous', caseData.ambiguous, true]
		] as const) {
			expect(lint({ ...caseData, language }, text, ambiguous), label).toBe(
				lint({ ...caseData, language: 'en' }, text, ambiguous)
			);
		}
	});
});

describe('rule regressions', () => {
	function diagnostics(id: string, text: string, language = 'en', performers: string[] = []) {
		const rule = getRule(id);
		if (!rule) {
			throw new Error(`Missing enabled rule ${id}`);
		}
		const context: RuleContext = {
			language,
			performers: records(performers),
			sources: sourceRegistry,
			ruleSetVersion: '2026.07.24.4',
			revision: 12
		};
		return rule.check(parseDocument(text), context);
	}

	it.each([
		['ar', '[Verse]\nكلمات', 'المقطع'],
		['es', '[Verse]\nLetra', 'Verso'],
		['fr', '[Verse]\nParoles', 'Couplet'],
		['pt', '[Verse]\nLetra', 'Verso'],
		['it', '[Verse]\nTesto', 'Strofa'],
		['sv', '[Verse]\nText', 'Vers'],
		['da', '[Verse]\nTekst', 'Vers']
	])('uses the reviewed %s header vocabulary', (language, input, replacement) => {
		const [finding] = diagnostics('section.header-language', input, language);
		expect(finding?.fixes?.map((fix) => fix.edit.edits[0]?.insert)).toContain(replacement);
	});

	it('leaves an unnamed header to section.header-empty rather than reviewing it', () => {
		// One card, not two, and not the wrong one. `Review the custom section
		// header “”` quoted nothing back at the user and offered `It's correct`
		// about it, which is the first thing anybody typing a header met.
		for (const input of ['[]\nA lyric', '[ ]\nA lyric', '[: Ari]\nA lyric', '[\nA lyric']) {
			expect(diagnostics('section.header-unrecognized', input), input).toEqual([]);
		}
		expect(diagnostics('section.header-empty', '[]\nA lyric')).toHaveLength(1);
		// A section that has a header line, empty or not, is not a section with
		// none, so the two picker findings never both fire on one line.
		expect(diagnostics('section.header-missing', '[]\nA lyric')).toEqual([]);
	});

	it('never flags a correct [?], wherever it stands', () => {
		const input = '[Verse]\nHomie is faded [?]\n[?]\nI heard [?] and [?] tonight';
		const flagged = enabledRules.filter(({ id }) => diagnostics(id, input).length > 0);
		expect(flagged.map(({ id }) => id)).toEqual([]);
	});

	it('reads a lone [?] line as a lyric rather than reviewing it as a header', () => {
		// A whole line nobody could make out is written `[?]` on a line of its
		// own, so the marker wears the header's brackets, and read as a header it
		// drew the custom-header review and the blank-line warning.
		const input = '[Intro]\nEikeli\n[?]\nEikeli';
		expect(diagnostics('section.header-unrecognized', input)).toEqual([]);
		expect(diagnostics('section.header-spacing', input)).toEqual([]);

		// The `[??]` near-miss on its own line belongs to `unknown.marker`'s safe
		// fix for the same reason: a header review would stand in front of the
		// one press that writes the recognized form.
		const nearMiss = '[Intro]\nEikeli\n[??]\nEikeli';
		expect(diagnostics('section.header-unrecognized', nearMiss)).toEqual([]);
		expect(diagnostics('unknown.marker', nearMiss)).toHaveLength(1);

		// The first marker closes before the line does; the final marker must not
		// lend its closing bracket to a fictitious header spanning the whole lyric.
		const bookended = '[Vers]\n[?] toppet nå [?]';
		expect(diagnostics('section.header-unrecognized', bookended, 'no')).toEqual([]);
		expect(diagnostics('section.header-spacing', bookended, 'no')).toEqual([]);
	});

	it.each([
		['Chorus', 'Refreng'],
		['Bridge', 'Bro']
	])('prefers the localized Norwegian header %s → %s', (input, replacement) => {
		const [finding] = diagnostics(
			'section.localized-header-preference',
			`[${input}: Ane]\nEn natt`,
			'no'
		);
		expect(finding).toMatchObject({
			severity: 'suggestion',
			message: `Use the Norwegian header “${replacement}” instead of “${input}”.`
		});
		expect(finding?.explanation).toContain(
			input === 'Chorus'
				? 'Norwegian Genius community'
				: `usual Norwegian header is “${replacement}”`
		);
		expect(finding?.fixes?.[0]).toMatchObject({
			kind: 'safe',
			label: `Use ${replacement}`,
			edit: { edits: [{ insert: replacement }] }
		});
	});

	it.each(['Brídge', 'Brigde'])(
		'routes a Norwegian %s header to the sourced Bro action, not custom-header review',
		(header) => {
			const input = `[${header}: Mul]\nEn natt`;
			const [finding] = diagnostics('section.localized-header-preference', input, 'no');

			expect(diagnostics('section.header-unrecognized', input, 'no')).toEqual([]);
			expect(finding).toMatchObject({
				message: `Use the Norwegian header “Bro” instead of “${header}”.`,
				sourceIds: ['G-LANG-PURPOSE', 'G-LANG-NO'],
				fixes: [
					{
						kind: 'safe',
						label: 'Use Bro',
						edit: { edits: [{ from: 1, to: 7, insert: 'Bro' }] }
					}
				]
			});
		}
	);

	it.each(['[Chorus x 2]', '[Chorus (x2)]'])(
		'reports repetition counts from the raw header name: %s',
		(input) => {
			expect(diagnostics('repeat.placeholder', input)).toHaveLength(1);
		}
	);

	it.each(['[Chorus 2x]', '(Repeat chorus)'])(
		'reports additional exact repetition placeholders: %s',
		(input) => {
			expect(diagnostics('repeat.placeholder', input)).toHaveLength(1);
		}
	);

	it.each(['[ ???? ]'])('normalizes exact unknown-marker variants: %s', (marker) => {
		expect(diagnostics('unknown.marker', `[Verse]\nI heard ${marker}`)).toHaveLength(1);
	});

	it('does not call a section headerless when it leads with a written-out label', () => {
		// The two cards read as contradictory, one denying the header the other
		// is quoting, and the one carrying the exact one-press fix was second.
		const input = 'Verse 1:\nFirst line\n\nChorus:\nSecond line';
		expect(diagnostics('section.header-missing', input)).toEqual([]);
		expect(diagnostics('section.header-prose', input).map((finding) => finding.message)).toEqual([
			'Write this section header as [Verse 1].',
			'Write this section header as [Chorus].'
		]);
	});

	it('does not call a section headerless when a bare reviewed name leads its lyric body', () => {
		const input = '[Bridge]\nFirst\n\nOutro\nLast';
		expect(diagnostics('section.header-missing', input)).toEqual([]);
		expect(diagnostics('section.header-prose', input)).toHaveLength(1);
	});

	it('still reports a headerless section whose label is further down it', () => {
		// Only the leading line is the section's own header. `Chorus:` further in
		// is a second finding about a different line, and both are true.
		const input = 'First line\nChorus:\nSecond line';
		expect(diagnostics('section.header-missing', input)).toHaveLength(1);
		expect(diagnostics('section.header-prose', input)).toHaveLength(1);
	});

	it('recognizes the label in the draft language before English', () => {
		expect(diagnostics('section.header-missing', 'Refreng:\nEn natt', 'no')).toEqual([]);
		// A name no reviewed pack knows is not a header, so the section has none.
		expect(diagnostics('section.header-missing', 'Breakdance 1:\nA lyric')).toHaveLength(1);
	});

	it('does not merge changed lyrics or different performer legends', () => {
		expect(
			diagnostics(
				'section.immediate-repeat-spacing',
				'[Chorus: A]\nAgain\nTonight\n\n[Chorus: B]\nAgain\nTonight'
			)
		).toEqual([]);
	});

	it('preserves CRLF when joining an exact immediate repeat', () => {
		const input = '[Chorus]\r\nAgain\r\nTonight\r\n\r\n[Chorus]\r\nAgain\r\nTonight';
		const [finding] = diagnostics('section.immediate-repeat-spacing', input);
		const edit = finding?.fixes?.[0]?.edit.edits[0];
		expect(edit?.insert).toBe('\r\n');
	});

	it('leaves a label-only line to the header rules instead of emptying it', () => {
		// The line parses as a section header, so the label rule never sees it and
		// its removal fix can never leave a section-splitting blank line behind.
		expect(
			diagnostics('performer.line-label-forbidden', '[Verse: Avery]\n[Avery] \nA line', 'en', [
				'Avery'
			])
		).toEqual([]);
	});

	it('keeps indentation and the lyric when removing a line label', () => {
		const [finding] = diagnostics(
			'performer.line-label-forbidden',
			'[Verse: Avery]\n  [Avery]   A line',
			'en',
			['Avery']
		);
		expect(finding?.fixes?.[0]?.edit.edits).toEqual([{ from: 17, to: 27, insert: '' }]);
	});
});
