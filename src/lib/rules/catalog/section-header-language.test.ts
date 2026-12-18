import { describe, expect, it } from 'vitest';
import { applyEdits, applyRuleFixes, checkRule, markedText } from '../rule-test-utils.js';
import { reviewedLanguagePacks } from '#lib/languages/registry.js';
import { sectionHeaderLanguageRule as rule } from './section-header-language.js';

describe('section.header-language', () => {
	it('normalizes a recognized header to its reviewed capitalization', () => {
		const input = '[bridge]\nA lyric';
		const findings = checkRule(rule, input);

		expect(markedText(input, findings)).toEqual(['bridge']);
		expect(findings[0]).toMatchObject({
			message: 'Use the reviewed capitalization “Bridge”.',
			fixes: [{ kind: 'safe', label: 'Use Bridge' }]
		});
		expect(applyRuleFixes(rule, input)).toBe('[Bridge]\nA lyric');
	});

	it('preserves a correctly capitalized reviewed header', () => {
		expect(checkRule(rule, '[Bridge]\nA lyric')).toEqual([]);
	});

	it('normalizes only the name and preserves an ordinal and performer legend', () => {
		expect(applyRuleFixes(rule, '[pre-chorus 2: Avery]\nA lyric')).toBe(
			'[Pre-Chorus 2: Avery]\nA lyric'
		);
	});

	it.each([
		['ar', 'Bridge', ['جسر']],
		['de', 'Verse', ['Part', 'Strophe']],
		['de', 'Pre-Chorus', ['Pre-Hook', 'Pre-Refrain']],
		['es', 'Chorus', ['Coro', 'Estribillo']],
		['es', 'Interlude', ['Interludio']],
		['fr', 'Pre-Chorus', ['Pré-refrain']],
		['fr', 'Instrumental Break', ['Pause instrumentale', 'Coupure']],
		['ja', 'Couplet', ['Verse']],
		['ko', 'Pont', ['Bridge', '브릿지']],
		['pt', 'Couplet', ['Verso', 'Estrofe']],
		['pt', 'Chorus', ['Refrão']],
		['it', 'Instrumental', ['Strumentale']],
		['it', 'Refrain', ['Ritornello']],
		['sv', 'Refreng', ['Refräng']],
		['sv', 'Bridge', ['Stick']],
		['da', 'Chorus', ['Omkvæd']],
		['da', 'Interlude', ['Mellemstykke', 'Mellemspil']],
		['en', 'Intermède', ['Interlude']]
	] as const)('offers reviewed %s alternatives for %s', (language, input, replacements) => {
		const text = `[${input} 2: Avery]\nA lyric`;
		const findings = checkRule(rule, text, { language });
		expect(findings).toHaveLength(1);
		expect(findings[0].fixes?.map((fix) => fix.kind)).toEqual(replacements.map(() => 'preview'));
		expect(findings[0].fixes?.map((fix) => applyEdits(text, fix.edit.edits))).toEqual(
			replacements.map((replacement) => `[${replacement} 2: Avery]\nA lyric`)
		);
		for (const replacement of replacements) {
			expect(checkRule(rule, `[${replacement}]\nA lyric`, { language })).toEqual([]);
		}
	});

	it('reads Bro as each claiming pack reads it and keeps Norwegian first for the rest', () => {
		expect(checkRule(rule, '[Bro]\nA lyric', { language: 'da' })).toEqual([]);
		expect(checkRule(rule, '[Bro]\nA lyric', { language: 'no' })).toEqual([]);
		const [finding] = checkRule(rule, '[Bro]\nA lyric', { language: 'en' });
		expect(finding?.explanation).toContain('recognized Norwegian Bridge header');
		expect(finding?.fixes?.map((fix) => fix.label)).toEqual(['Replace with Bridge']);
	});

	it('leaves an English header alone where the selected pack has no term for its part', () => {
		for (const header of ['Skit', 'Solo', 'Instrumental Intro', 'Segue']) {
			expect(checkRule(rule, `[${header}]\nEine Nacht`, { language: 'de' }), header).toEqual([]);
		}
		expect(checkRule(rule, '[Breakdown]\nEn natt', { language: 'no' })).toEqual([]);
	});

	it("still names another language's header the selected pack cannot translate", () => {
		const [finding] = checkRule(rule, '[Pausa]\nA lyric', { language: 'en' });
		expect(finding?.message).toBe('“Pausa” conflicts with the reviewed English header pack.');
		expect(finding?.explanation).toContain('the reviewed English pack has no term for that part');
		expect(finding?.fixes).toBeUndefined();
	});

	it.each(reviewedLanguagePacks.map((pack) => [pack.tag, pack] as const))(
		'accepts every reviewed %s term with its own pack selected',
		(language, pack) => {
			for (const term of pack.headers.flatMap((header) => header.terms)) {
				expect(checkRule(rule, `[${term} 2]\nA lyric`, { language }), term).toEqual([]);
			}
		}
	);
});
