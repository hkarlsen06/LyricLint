import { describe, expect, it } from 'vitest';
import { checkRule, markedText } from '../rule-test-utils.js';
import { sectionHeaderUnrecognizedRule as rule } from './section-header-unrecognized.js';

describe('section.header-unrecognized', () => {
	it('marks only the custom name and quotes it in the message', () => {
		const text = '[Chor 2: Ane]\nEn natt';
		const findings = checkRule(rule, text, { language: 'no' });

		expect(markedText(text, findings)).toEqual(['Chor']);
		expect(findings[0]).toMatchObject({
			message: 'LyricLint does not know the section header “Chor”.',
			severity: 'manual-review'
		});
		expect(findings[0]?.sourceIds.slice(0, 2)).toEqual(['G-SECTIONS', 'G-LANG-NO']);
		expect(findings[0]?.fixes).toBeUndefined();
	});

	it('accepts a quoted title header only as the first non-English section', () => {
		expect(checkRule(rule, '[Letra de “Chantaje” ft. Maluma]\nHola', { language: 'es' })).toEqual(
			[]
		);
		const text = '[Intro]\nHola\n\n[Letra de “Chantaje” ft. Maluma]\nMás';
		expect(markedText(text, checkRule(rule, text, { language: 'es' }))).toEqual([
			'Letra de “Chantaje” ft. Maluma'
		]);
	});

	it('accepts recognized, localized-preference, empty, and absent headers', () => {
		expect(checkRule(rule, '[Refreng]\nEn natt', { language: 'no' })).toEqual([]);
		expect(checkRule(rule, '[Bridge]\nEn natt', { language: 'no' })).toEqual([]);
		expect(checkRule(rule, '[]\nEn natt', { language: 'no' })).toEqual([]);
		expect(checkRule(rule, 'En natt', { language: 'no' })).toEqual([]);
	});

	it.each([
		'[Tekst til «Sangnavn"»av Artist]',
		'[Tekst til «Sangnavn» av Artist]',
		'[Tekst til "Sangnavn" av Artist]',
		'[Tekst til “Sangnavn” av Artist]',
		'[Tekst til «Sangnavn: Del 2» av Artist]'
	])('accepts the opening Norwegian title header %s', (header) => {
		const text = `${header}\n\n[Vers]\nEn natt`;
		expect(checkRule(rule, text, { language: 'no' })).toEqual([]);
		expect(checkRule(rule, `[Intro]\nEn natt\n\n${text}`, { language: 'no' })).toHaveLength(1);
		expect(checkRule(rule, `${header}\nA night`, { language: 'en' })).toHaveLength(1);
		expect(checkRule(rule, `${header}\nA night`, { language: 'und' })).toHaveLength(1);
	});

	it('accepts a German title header in German quotation marks', () => {
		expect(
			checkRule(rule, '[Songtext zu „Astronaut“]\n\n[Part]\nEine Nacht', { language: 'de' })
		).toEqual([]);
	});

	it.each([
		['en', '[Part II]'],
		['en', '[Part XIV: The Return]'],
		['de', '[Teil IV]'],
		['en', '[Guitar Solo]'],
		['en', '[Bass Guitar Solo: Flea]'],
		['de', '[Gitarrensolo]'],
		['en', '[Yodeling]'],
		['en', '[Scatting]'],
		['fr', '[Couplet unique]']
	])('accepts the documented %s header form %s', (language, header) => {
		expect(checkRule(rule, `${header}\nA lyric`, { language })).toEqual([]);
	});

	it.each([
		['en', '[Part IIII]'],
		['en', '[Parte II]'],
		['en', '[Gitarrensolo]'],
		['en', '[guitar Solo]'],
		['en', '[A Very Long Guitar Solo]'],
		['en', '[Yodel]']
	])('still asks about the %s header %s', (language, header) => {
		expect(checkRule(rule, `${header}\nA lyric`, { language })).toHaveLength(1);
	});

	it('does not mistake a quoted performer for a title header', () => {
		expect(checkRule(rule, '[Eget parti: «Artist»]\nEn natt', { language: 'no' })).toHaveLength(1);
	});
});
