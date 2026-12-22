import { describe, expect, it } from 'vitest';
import { applyRuleFixes, checkRule, markedText } from '../rule-test-utils.js';
import { quotesTypewriterRule as rule } from './quotes-typewriter.js';
import { collectSafeFixes } from '../engine.js';

function messages(text: string): string[] {
	return checkRule(rule, text).map((finding) => finding.message);
}

describe('quotes.typewriter', () => {
	it('straightens every curly mark', () => {
		expect(applyRuleFixes(rule, '[Verse]\nShe said “hold on”')).toBe('[Verse]\nShe said "hold on"');
		expect(applyRuleFixes(rule, '[Verse]\nThe ‘line’ holds')).toBe("[Verse]\nThe 'line' holds");
		expect(applyRuleFixes(rule, '[Verse]\nI don’t go')).toBe("[Verse]\nI don't go");
	});

	it('straightens guillemets, low quotes, and single guillemets', () => {
		expect(applyRuleFixes(rule, '[Verse]\nDe sa «ta av deg den lua»')).toBe(
			'[Verse]\nDe sa "ta av deg den lua"'
		);
		expect(messages('[Verse]\nDe sa «ta av deg den lua» og «velkommen inn»')).toEqual([
			'Use a straight " instead of the opening double guillemet.',
			'Use a straight " instead of the closing double guillemet.',
			'Use a straight " instead of the opening double guillemet.',
			'Use a straight " instead of the closing double guillemet.'
		]);
		expect(applyRuleFixes(rule, '[Strophe]\nEr sagte „komm her“')).toBe(
			'[Strophe]\nEr sagte "komm her"'
		);
		expect(applyRuleFixes(rule, '[Verse]\n‹single› and ‚low‚')).toBe("[Verse]\n'single' and 'low'");
	});

	it('keeps guillemet replacements safe, so a quoted pair batches together', () => {
		const findings = checkRule(rule, '[Verse]\nDe sa «ta av deg den lua»');
		expect(findings.map((finding) => finding.fixes?.[0]?.kind)).toEqual(['safe', 'safe']);
		expect(collectSafeFixes(findings)).toHaveLength(2);
		expect(markedText('[Verse]\nDe sa «ta av deg den lua»', findings)).toEqual(['«', '»']);
	});

	describe('in a Nordic language', () => {
		it.each(['no', 'nb-NO', 'da', 'sv', 'is'])(
			'turns every double mark into a guillemet (%s)',
			(language) => {
				expect(applyRuleFixes(rule, '[Vers]\nHun sa “kom hit” og „bli her“', { language })).toBe(
					'[Vers]\nHun sa «kom hit» og «bli her»'
				);
			}
		);

		it('previews alternating opening and closing guillemets for straight pairs', () => {
			const text = '[Vers]\nHun sa "kom hit" og "bli her"';
			const findings = checkRule(rule, text, { language: 'no' });
			expect(findings.map((finding) => finding.message)).toEqual([
				'Use « instead of the straight double quote.',
				'Use » instead of the straight double quote.',
				'Use « instead of the straight double quote.',
				'Use » instead of the straight double quote.'
			]);
			expect(findings.map((finding) => finding.fixes?.[0]?.kind)).toEqual([
				'preview',
				'preview',
				'preview',
				'preview'
			]);
			expect(applyRuleFixes(rule, text, { language: 'no' })).toBe(
				'[Vers]\nHun sa «kom hit» og «bli her»'
			);
		});

		it('keeps curly-to-guillemet fixes safe and leaves guillemets alone', () => {
			const findings = checkRule(rule, '[Vers]\nHun sa “kom hit” og «bli her»', { language: 'no' });
			expect(markedText('[Vers]\nHun sa “kom hit” og «bli her»', findings)).toEqual(['“', '”']);
			expect(collectSafeFixes(findings)).toHaveLength(2);
		});

		it.each([
			['Jeg sa «rist litt på bunda"', 'Jeg sa «rist litt på bunda»', '»'],
			['Hun sa "kom hit» og "bli her"', 'Hun sa «kom hit» og «bli her»', '«'],
			['Hun sa “kom hit"', 'Hun sa «kom hit»', '»'],
			['Hun sa «bruk «ordet» her"', 'Hun sa «bruk «ordet» her»', '»'],
			['Hun sa „bruk "ordet" her“', 'Hun sa «bruk «ordet» her»', '«']
		])('previews the straight mark in a mixed quote: %s', (input, expected, replacement) => {
			const text = `[Vers]\n${input}`;
			const findings = checkRule(rule, text, { language: 'no' });
			expect(findings.find((finding) => finding.fixes?.[0]?.kind === 'preview')).toMatchObject({
				message: `Use ${replacement} instead of the straight double quote.`,
				fixes: [{ label: `Replace with ${replacement}` }]
			});
			expect(applyRuleFixes(rule, text, { language: 'no' })).toBe(`[Vers]\n${expected}`);
		});

		it('keeps the next pair correct after the low opener is fixed on its own', () => {
			const text = '[Vers]\nHun sa «hei“ og "kom hit"';
			const findings = checkRule(rule, text, { language: 'no' });
			expect(findings.map((finding) => finding.fixes?.[0]?.label)).toEqual([
				'Replace with »',
				'Replace with «',
				'Replace with »'
			]);
			expect(collectSafeFixes(findings)).toEqual([]);
		});

		it('still straightens single marks to an apostrophe', () => {
			expect(applyRuleFixes(rule, '[Vers]\nDet ‘går’ ikke', { language: 'no' })).toBe(
				"[Vers]\nDet 'går' ikke"
			);
		});

		it('leaves English straight quotes alone', () => {
			expect(messages('[Verse]\nShe said "hold on"')).toEqual([]);
		});
	});

	describe('in German', () => {
		const de = { language: 'de' };

		it('leaves the German pair alone, on one line and across two', () => {
			expect(checkRule(rule, '[Part]\nEr sagt: „Bleib hier“, und geht', de)).toEqual([]);
			expect(checkRule(rule, '[Part]\nEr sagt: „Bleib hier\nUnd geh nicht weg“', de)).toEqual([]);
		});

		it('previews the German pair for straight quotes', () => {
			const text = '[Part]\nEr sagt: "Bleib hier" und "geh nicht"';
			const findings = checkRule(rule, text, de);
			expect(findings.map((finding) => finding.message)).toEqual([
				'Use „ instead of the straight double quote.',
				'Use “ instead of the straight double quote.',
				'Use „ instead of the straight double quote.',
				'Use “ instead of the straight double quote.'
			]);
			expect(findings.every((finding) => finding.fixes?.[0]?.kind === 'preview')).toBe(true);
			expect(findings[0]?.sourceIds).toEqual(['G-DE-QUOTES']);
			expect(applyRuleFixes(rule, text, de)).toBe('[Part]\nEr sagt: „Bleib hier“ und „geh nicht“');
		});

		it.each([
			['Er sagt: “Bleib hier”', 'Er sagt: „Bleib hier“'],
			['Er sagt: „Bleib hier”', 'Er sagt: „Bleib hier“'],
			['Er sagt: »Bleib hier«', 'Er sagt: „Bleib hier“'],
			['Er sagt: «Bleib hier»', 'Er sagt: „Bleib hier“'],
			['Und geh nicht weg"', 'Und geh nicht weg“'],
			['"Bleib hier', '„Bleib hier']
		])('rewrites %s', (input, expected) => {
			expect(applyRuleFixes(rule, `[Part]\n${input}`, de)).toBe(`[Part]\n${expected}`);
		});

		it('still straightens single marks and cites the typewriter guidance for them', () => {
			const findings = checkRule(rule, '[Part]\nDas geht’s nicht', de);
			expect(findings[0]?.sourceIds).toEqual(['G-TYPEWRITER']);
			expect(applyRuleFixes(rule, '[Part]\nDas geht’s nicht', de)).toBe("[Part]\nDas geht's nicht");
		});
	});

	it('flags the spacing acute accent in the Norwegian line and previews only that character', () => {
		const text = '[Pre-Chorus]\nSe de fant, de fant no´ hoes, hoes, hoes';
		const findings = checkRule(rule, text, { language: 'no' });
		expect(markedText(text, findings)).toEqual(['´']);
		expect(findings[0]).toMatchObject({
			message: "Use a straight ' instead of the acute accent.",
			settlesOn: 'line',
			fixes: [{ kind: 'preview' }]
		});
		expect(applyRuleFixes(rule, text, { language: 'no' })).toBe(
			"[Pre-Chorus]\nSe de fant, de fant no' hoes, hoes, hoes"
		);
		expect(collectSafeFixes(findings)).toEqual([]);
	});

	it.each([
		['I don´t go', "I don't go"],
		['Hold ´em close', "Hold 'em close"],
		['Keep runnin´', "Keep runnin'"],
		['🌙 <i>no´</i>', "🌙 <i>no'</i>"],
		['𐐀´', "𐐀'"],
		['e\u0301´', "e\u0301'"]
	])('finds word-adjacent accents with exact offsets in %s', (input, expected) => {
		const text = `[Verse]\n${input}`;
		expect(markedText(text, checkRule(rule, text))).toEqual(['´']);
		expect(applyRuleFixes(rule, text)).toBe(`[Verse]\n${expected}`);
	});

	it.each(['café og òg', 'cafe\u0301', 'A standalone ´ mark', '5′ 2″', '<u>no´</u>'])(
		'leaves genuine accents, notation, and unsupported markup alone: %s',
		(input) => {
			expect(messages(`[Verse]\n${input}`)).toEqual([]);
		}
	);

	it('keeps curly quote replacements safe beside a previewed accent', () => {
		const findings = checkRule(rule, '[Verse]\n“no´”');
		expect(findings.map((finding) => finding.fixes?.[0]?.kind)).toEqual([
			'safe',
			'preview',
			'safe'
		]);
		expect(collectSafeFixes(findings)).toHaveLength(2);
	});

	// The pair sits on one line, so severity, line number and citation are the
	// same on both rows and the message is all that is left to tell them apart.
	it('names which mark it found, so a pair on one line reads as two findings', () => {
		expect(messages('[Verse]\nShe said “hold on”')).toEqual([
			'Use a straight " instead of the opening curly double quote.',
			'Use a straight " instead of the closing curly double quote.'
		]);
		expect(messages('[Verse]\nThe ‘line’ holds')).toEqual([
			"Use a straight ' instead of the opening curly single quote.",
			"Use a straight ' instead of the closing curly single quote."
		]);
	});

	// Most of what this rule points at in real lyrics is an apostrophe, and
	// calling one a closing quote would be confidently wrong rather than merely
	// indistinguishable.
	it('calls ’ between letters an apostrophe', () => {
		expect(messages('[Verse]\nI don’t go')).toEqual([
			"Use a straight ' instead of the curly apostrophe."
		]);
		expect(messages('[Verse]\nHold ’em close')).toEqual([
			"Use a straight ' instead of the closing curly single quote."
		]);
	});

	// The label is what `Fix all N` batches on, and replacing either half of a
	// pair with `"` is the same command, so the messages differ and the labels
	// deliberately do not.
	it('keeps one fix label per replacement, so a pair batches together', () => {
		expect(
			checkRule(rule, '[Verse]\nShe said “hold on”').map((finding) => finding.fixes?.[0]?.label)
		).toEqual(['Replace with "', 'Replace with "']);
	});

	it('marks the mark alone', () => {
		const text = '[Verse]\nShe said “hold on”';
		expect(markedText(text, checkRule(rule, text))).toEqual(['“', '”']);
	});

	it('leaves a line carrying unsupported markup alone', () => {
		expect(messages('[Verse]\n<u>“Hello”</u>')).toEqual([]);
	});
});

it('closes a Nordic quotation that began on the line above', () => {
	const text = '[Vers]\nHan ropte "vent på meg\nJeg har glemt nøklene"';
	expect(applyRuleFixes(rule, text, { language: 'no' })).toBe(
		'[Vers]\nHan ropte «vent på meg\nJeg har glemt nøklene»'
	);
});
