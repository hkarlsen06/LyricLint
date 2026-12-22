import type { RuleDefinition } from '#lib/core/types.js';
import { diagnostic, matchesOutsideMarkup } from './utils.js';

export const spellingLanguageVariantRule: RuleDefinition = {
	id: 'spelling.language-variant',
	version: 1,
	defaultSeverity: 'manual-review',
	fixability: 'none',
	sourceIds: ['G-SPELLING'],
	check(document, context) {
		const british = /^en-gb$/iu.test(context.language);
		const american = /^en-us$/iu.test(context.language);
		if (!british && !american) {
			return [];
		}

		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) => {
				if (british) {
					// Either apostrophe glyph is the same American spelling. Waiting for
					// `quotes.typewriter` to straighten the curly form first would leave
					// the review unreachable whenever that rule is ignored for a session.
					return matchesOutsideMarkup(line, /(?<![\p{L}\p{N}_])['’]til(?![\p{L}\p{N}_])/giu).map(
						(match) =>
							diagnostic(
								this,
								match,
								'This is the American spelling, but British English is selected.',
								'British English accepts “till,” while American English uses “’til.” Use the same spelling through the whole song.'
							)
					);
				}

				return matchesOutsideMarkup(
					line,
					/\b(?:stay|wait|work|dance|sing|hold|keep)\s+(?<variant>till)\b/giu
				).map((match) => {
					const variant = match.groups.variant ?? 'till';
					const local = match.text
						.toLocaleLowerCase('en')
						.lastIndexOf(variant.toLocaleLowerCase('en'));
					const range = { from: match.from + local, to: match.from + local + variant.length };
					return diagnostic(
						this,
						range,
						'This looks like the British spelling, but American English is selected.',
						'When it means “until,” American English prefers “’til.” Keep “till” if it means something else here.'
					);
				});
			})
		);
	}
};
