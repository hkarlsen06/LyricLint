import { describe, expect, it } from 'vitest';
import { applyRuleFixes, checkRule, markedText } from '../rule-test-utils.js';
import { punctuationDoubledExclamationRule as rule } from './punctuation-doubled-exclamation.js';

describe('punctuation.doubled-exclamation', () => {
	it.each([
		['Turn it up!!', '!!', 'Turn it up!'],
		['Hey!!! Over here', '!!!', 'Hey! Over here'],
		['She yelled "Run"!!', '!!', 'She yelled "Run"!'],
		['(<i>Louder!!</i>)', '!!', '(<i>Louder!</i>)']
	])('previews one mark in %s', (line, marks, fixed) => {
		const text = `[Verse]\n${line}`;
		const findings = checkRule(rule, text);
		expect(markedText(text, findings)).toEqual([marks]);
		expect(findings[0]?.fixes?.[0]?.kind).toBe('preview');
		expect(applyRuleFixes(rule, text)).toBe(`[Verse]\n${fixed}`);
	});

	it.each(['Turn it up!', 'What?!', 'We saw !!! last night', '<u>Louder!!</u>'])(
		'leaves %s alone',
		(line) => {
			expect(checkRule(rule, `[Verse]\n${line}`)).toEqual([]);
		}
	);
});
