import { describe, expect, it } from 'vitest';
import type { Diagnostic } from '#lib/core/types.js';
import {
	acceptsDiagnosticAsCorrect,
	diagnosticIgnoreKey,
	ignoredDiagnosticAccepted,
	ignoredDiagnosticText,
	matchIgnoredDiagnostics,
	unknownVoiceAcceptanceKey
} from './ignore.js';
import { unknownVoiceMessage } from '#lib/rules/catalog/performer-inline-mismatch.js';
import { diagnosticKey } from './order.js';

function diagnostic(from: number, overrides: Partial<Diagnostic> = {}): Diagnostic {
	return {
		ruleId: 'ad-libs.parentheses',
		severity: 'suggestion',
		message: 'Use parentheses for this ad-lib.',
		explanation: '',
		sourceIds: [],
		from,
		to: from + 3,
		...overrides
	};
}

describe('diagnostic ignores', () => {
	it('matches only the chosen occurrence and follows it when earlier text shifts', () => {
		const text = 'hey middle hey end';
		const first = diagnostic(0);
		const second = diagnostic(11);
		const ignored = diagnosticIgnoreKey(second, text);

		expect([...matchIgnoredDiagnostics([first, second], text, [ignored]).values()]).toEqual([
			diagnosticKey(second)
		]);

		const shiftedText = `prefix ${text}`;
		const shiftedFirst = diagnostic(7);
		const shiftedSecond = diagnostic(18);
		expect([
			...matchIgnoredDiagnostics([shiftedFirst, shiftedSecond], shiftedText, [ignored]).values()
		]).toEqual([diagnosticKey(shiftedSecond)]);
	});
});

describe('an accepted occurrence', () => {
	const text = 'hey middle hey end';

	it('is recognized by the one predicate the button and the toast read', () => {
		expect(acceptsDiagnosticAsCorrect(diagnostic(0))).toBe(false);
		expect(acceptsDiagnosticAsCorrect(diagnostic(0, { presumedCorrect: true }))).toBe(true);
		expect(
			acceptsDiagnosticAsCorrect(diagnostic(0, { ruleId: 'section.header-unrecognized' }))
		).toBe(true);
		expect(acceptsDiagnosticAsCorrect(diagnostic(0, { ruleId: 'performer.inline-mismatch' }))).toBe(
			true
		);
	});

	it('carries the marker without moving what the key matches', () => {
		const plain = diagnostic(11);
		const accepted = diagnostic(11, { presumedCorrect: true });

		expect(ignoredDiagnosticAccepted(diagnosticIgnoreKey(plain, text))).toBe(false);
		expect(ignoredDiagnosticAccepted(diagnosticIgnoreKey(accepted, text))).toBe(true);

		// The marker is presentation, so it may not decide which occurrence the key
		// finds: both answers about the same finding resolve to the same one.
		const first = diagnostic(0);
		for (const key of [diagnosticIgnoreKey(plain, text), diagnosticIgnoreKey(accepted, text)]) {
			expect([...matchIgnoredDiagnostics([first, plain], text, [key]).values()]).toEqual([
				diagnosticKey(plain)
			]);
		}
	});

	// Every key written before the two answers were told apart is six parts long,
	// and reads as the ordinary ignore it was.
	it('reads a stored six-part key as an ignore and still matches it', () => {
		const target = diagnostic(11);
		const stored = JSON.stringify(JSON.parse(diagnosticIgnoreKey(target, text)).slice(0, 6));

		expect(JSON.parse(stored)).toHaveLength(6);
		expect(ignoredDiagnosticAccepted(stored)).toBe(false);
		expect([...matchIgnoredDiagnostics([diagnostic(0), target], text, [stored]).values()]).toEqual([
			diagnosticKey(target)
		]);
	});

	it('refuses a seventh part it cannot vouch for', () => {
		const parts = JSON.parse(diagnosticIgnoreKey(diagnostic(11), text));
		const forged = JSON.stringify([...parts, 'whatever']);

		expect(ignoredDiagnosticAccepted(forged)).toBe(false);
		expect(matchIgnoredDiagnostics([diagnostic(11)], text, [forged]).size).toBe(0);
	});
});

/**
 * `performer.inline-mismatch` is about the voice, not the words it sings, and
 * an acceptance keyed on those words died on the first edit inside the tags:
 * the card asked `The performer is unknown` again after every rewrite.
 */
describe('a finding with its own identity text', () => {
	function voiceFinding(
		from: number,
		to: number,
		identityText = 'Unknown italic voice'
	): Diagnostic {
		return diagnostic(from, {
			to,
			ruleId: 'performer.inline-mismatch',
			message: unknownVoiceMessage,
			identityText
		});
	}

	it('keys on the identity and follows the finding while its lyrics change', () => {
		const text = 'lead line\n<i>hello there</i>';
		const key = diagnosticIgnoreKey(voiceFinding(10, 28), text);

		// The identity is also what the ignored list prints: what was accepted is
		// the voice, and the lyrics the key would otherwise show are long gone.
		expect(ignoredDiagnosticText(key)).toBe('Unknown italic voice');

		const editedText = 'lead line\n<i>completely new words</i>';
		const edited = voiceFinding(10, 37);
		expect([...matchIgnoredDiagnostics([edited], editedText, [key]).values()]).toEqual([
			diagnosticKey(edited)
		]);
	});

	it('mints at wrap time the acceptance the finding then arrives wearing', () => {
		const preText = 'lead line\nhello there';
		const key = unknownVoiceAcceptanceKey(preText, { from: 10, to: 21 }, 2);
		expect(ignoredDiagnosticAccepted(key)).toBe(true);

		const postText = 'lead line\n<i>hello there</i>';
		const finding = voiceFinding(10, 28);
		expect([...matchIgnoredDiagnostics([finding], postText, [key]).values()]).toEqual([
			diagnosticKey(finding)
		]);
	});

	it('keeps the acceptance when slot-order insertion restyles the unknown voice', () => {
		const text = 'lead line\n<i>unknown voice</i>';
		const key = diagnosticIgnoreKey(voiceFinding(10, 30), text);
		const restyledText = 'lead line\n<b>unknown voice</b>';
		const restyled = voiceFinding(10, 30, 'Unknown bold voice');

		expect([...matchIgnoredDiagnostics([restyled], restyledText, [key]).values()]).toEqual([
			diagnosticKey(restyled)
		]);
	});

	it('keeps a finding ignored after its message is reworded', () => {
		const text = '[Pause]\nhey middle hey end';
		const reworded: [ruleId: string, old: string, now: string][] = [
			[
				'performer.style-order',
				'Performer legend styles are out of slot order.',
				'The voices in this header are formatted in the wrong order.'
			],
			[
				'section.header-language',
				'“Pausa” conflicts with the reviewed English header pack.',
				'“Pausa” is not a header in the selected language, English.'
			],
			// Harper's own sentence cannot be turned into ours.
			['spelling.harper', 'Did you mean to spell hey this way?', '“hey” may be misspelled.']
		];
		for (const [ruleId, old, now] of reworded) {
			const key = diagnosticIgnoreKey(diagnostic(8, { ruleId, message: old }), text);
			const finding = diagnostic(8, { ruleId, message: now });
			expect([...matchIgnoredDiagnostics([finding], text, [key]).values()], old).toEqual([
				diagnosticKey(finding)
			]);
		}
	});

	it('keeps a lowercase name ignored after Harper files it under spelling', () => {
		const text = 'on monday we wept';
		const saved = (message: string) =>
			diagnosticIgnoreKey({ ...diagnostic(3, { ruleId: 'grammar.harper', message }), to: 9 }, text);
		const finding = {
			...diagnostic(3, { ruleId: 'spelling.harper', message: '“monday” may be misspelled.' }),
			to: 9
		};
		const name = saved('The canonical dictionary spelling is title case: Monday.');
		expect([...matchIgnoredDiagnostics([finding], text, [name]).values()]).toEqual([
			diagnosticKey(finding)
		]);
		// Another grammar question about the word is not an answer to its spelling.
		const grammar = saved('Did you mean to repeat this word?');
		expect(matchIgnoredDiagnostics([finding], text, [grammar]).size).toBe(0);
	});

	it('keeps the chosen question ignored now that its period is flagged', () => {
		const text = 'Where are you.\nWho are you.\nWe go home';
		const message = 'This line looks like a question and may need a question mark.';
		const at = (from: number, to: number, words = message) => ({
			...diagnostic(from, { ruleId: 'punctuation.question', message: words }),
			to
		});
		const [first, second] = [at(13, 14), at(26, 27)];
		const saved = diagnosticIgnoreKey(
			at(27, 27, 'This clearly interrogative line may need a question mark.'),
			text
		);
		expect([...matchIgnoredDiagnostics([first, second], text, [saved]).values()]).toEqual([
			diagnosticKey(second)
		]);
		// A question that had no period says nothing about one that has.
		const bare = 'Where are you\nWho are you.';
		const other = diagnosticIgnoreKey(at(13, 13), bare);
		expect(matchIgnoredDiagnostics([at(25, 26)], bare, [other]).size).toBe(0);
	});

	it('does not match a different question about the same words', () => {
		const text = 'hey middle hey end';
		for (const [ruleId, old, now] of [
			[
				'section.verse-numbering',
				'This verse should be numbered 2.',
				'This verse should be numbered 3.'
			],
			['grammar.harper', 'Did you mean “their”?', "Did you mean “they're”?"]
		] as const) {
			const key = diagnosticIgnoreKey(diagnostic(0, { ruleId, message: old }), text);
			const finding = diagnostic(0, { ruleId, message: now });
			expect(matchIgnoredDiagnostics([finding], text, [key]).size, old).toBe(0);
		}
	});
});
