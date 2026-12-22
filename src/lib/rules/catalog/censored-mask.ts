import type { RuleDefinition } from '#lib/core/types.js';
import { diagnostic, maskedMarkupText, matchesOutsideMarkup, replacementFix } from './utils.js';
import {
	censoredWordCandidate,
	isInsideStarWrappedPhrase,
	isMaskedCensorCandidate
} from '#lib/profiles/censorship.js';

export const censoredMaskRule: RuleDefinition = {
	id: 'censored.mask',
	version: 3,
	defaultSeverity: 'warning',
	fixability: 'preview',
	sourceIds: ['G-CENSORED'],
	check(document, context) {
		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) => {
				if (!line.text.includes('*')) return [];
				return matchesOutsideMarkup(line, censoredWordCandidate)
					.filter(
						(match) =>
							isMaskedCensorCandidate(match.text) &&
							/\p{L}/u.test(match.text) &&
							!isInsideStarWrappedPhrase(maskedMarkupText(line), {
								from: match.from - line.from,
								to: match.to - line.from
							})
					)
					.map((match) => {
						const range = { from: match.from, to: match.to };
						return diagnostic(
							this,
							range,
							'A censored word should use exactly four asterisks.',
							'This word mixes letters and asterisks. Genius writes the whole censored word as four asterisks, with no letters left. Check that the word is censored before you replace it.',
							[replacementFix(context, 'preview', 'Use four asterisks', range, '****')]
						);
					});
			})
		);
	}
};
