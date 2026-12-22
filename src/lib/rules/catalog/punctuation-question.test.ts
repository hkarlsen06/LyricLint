import { describe, expect, it } from 'vitest';
import { applyEdits, checkRule, markedText, testRevision } from '../rule-test-utils.js';
import { punctuationQuestionRule as rule } from './punctuation-question.js';

describe('punctuation.question', () => {
	it('inserts a question mark at the zero-width end of a clear question', () => {
		const text = '[Verse]\nWhere are you';
		const [finding] = checkRule(rule, text);

		expect(markedText(text, [finding!])).toEqual(['']);
		expect(finding).toMatchObject({
			from: text.length,
			to: text.length,
			message: 'This line looks like a question and may need a question mark.',
			fixes: [
				{
					kind: 'preview',
					label: 'Add a question mark',
					edit: { baseRevision: testRevision }
				}
			]
		});
		expect(applyEdits(text, finding?.fixes?.[0]?.edit.edits ?? [])).toBe('[Verse]\nWhere are you?');
	});

	it('places the insertion inside closing markup and before trailing whitespace', () => {
		const text = '[Verse]\n<i>How do you know</i>   ';
		const [finding] = checkRule(rule, text);
		expect(text.slice((finding?.from ?? 0) - 4, finding?.from)).toBe('know');
		expect(applyEdits(text, finding?.fixes?.[0]?.edit.edits ?? [])).toBe(
			'[Verse]\n<i>How do you know?</i>   '
		);
	});

	it('accepts punctuated, hedged, and unsupported-markup lines', () => {
		expect(checkRule(rule, '[Verse]\nWhere are you?')).toEqual([]);
		expect(checkRule(rule, '[Verse]\nWhere are you—')).toEqual([]);
		expect(checkRule(rule, '[Verse]\nI wonder why')).toEqual([]);
		expect(checkRule(rule, '[Verse]\n<u>Where are you</u>')).toEqual([]);
	});
});

describe('punctuation at the end of the lead vocal', () => {
	it.each([
		'Have you ever played "Guess Who?"',
		'Do you remember “Yahoo!”',
		'Where are you? (<i>Yeah</i>) (Oh)',
		'Where are [you?](123456)',
		'Where are you–'
	])('does not add a second mark or finish a continuation in %s', (lyric) => {
		expect(checkRule(rule, '[Verse]\n' + lyric)).toEqual([]);
	});

	it.each([
		['Where are you.', 'Where are you?'],
		['Where are you...', 'Where are you...?'],
		['Do you live in the U.S.A.', 'Do you live in the U.S.A.?'],
		['Where are you going, Mr.', 'Where are you going, Mr.?'],
		['Did you get your Ph.D.', 'Did you get your Ph.D.?'],
		['Are you k. o.', 'Are you k. o.?'],
		['<i>Where are you</i> (Yeah)', '<i>Where are you?</i> (Yeah)']
	])('punctuates the question in %s once', (lyric, expected) => {
		const text = '[Verse]\n' + lyric;
		const [finding] = checkRule(rule, text);
		const fixed = applyEdits(text, finding?.fixes?.[0]?.edit.edits ?? []);
		expect(fixed).toBe('[Verse]\n' + expected);
		expect(checkRule(rule, fixed)).toEqual([]);
	});
});

describe('openings that only look like a question', () => {
	it.each([
		'What is mine is yours',
		'What will be will be',
		'Were it not for the rain',
		'Should you leave, I will follow',
		'Do it again tonight',
		'Have it your way',
		"Do you, and I'll do me",
		'Can I come in? The door was open'
	])('leaves %s alone', (line) => {
		expect(checkRule(rule, `[Verse]\n${line}`)).toEqual([]);
	});

	it.each(['What is love', 'What was the name of the road', 'Should I stay', 'Can it be true'])(
		'still marks %s',
		(line) => {
			expect(checkRule(rule, `[Verse]\n${line}`)).toHaveLength(1);
		}
	);

	it('reads a question that runs onto the next line', () => {
		expect(checkRule(rule, '[Verse]\nDo you remember when we ran\nDown to the river?')).toEqual([]);
		// The second line asks its own question, so the first still needs a mark.
		expect(checkRule(rule, '[Verse]\nWhere are you\nAre you alone?')).toHaveLength(1);
	});
});
