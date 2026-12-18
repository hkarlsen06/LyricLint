import type { RuleDefinition } from '#lib/core/types.js';
import { isEnglishLanguage } from '#lib/languages/registry.js';
import { diagnostic, matchesOutsideMarkup, replacementFix } from './utils.js';

// The second lookbehind is the stutter: in `Hi-i-i-i` the trailing letters
// repeat the vowel of `Hi`, not the pronoun, so an `i` reached through a hyphen
// from a longer word is left alone. `i-i-i know` still reads as the pronoun,
// because every link of that chain is the bare letter.
const lowercasePronounI =
	/(?<![\p{L}\p{N}_])(?<![\p{L}\p{N}_]{2}(?:-[iI])*-)i(?=(?:['’](?:[mM]|[vV][eE]|[dD]|[lL][lL])(?![\p{L}\p{N}_])|(?!\.[eE]\.)(?![-'’\p{L}\p{N}_])))/gu;

const lowercasePronounIAtStart = new RegExp(`^(?:${lowercasePronounI.source})`, 'u');

/** Line-capitalization checks leave this token to the pronoun's own finding. */
export function startsWithLowercaseEnglishPronounI(text: string): boolean {
	return lowercasePronounIAtStart.test(text);
}

export const grammarEnglishPronounIRule: RuleDefinition = {
	id: 'grammar.english-pronoun-i',
	version: 2,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['G-CAPS'],
	check(document, context) {
		if (!isEnglishLanguage(context.language)) {
			return [];
		}

		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) =>
				matchesOutsideMarkup(line, lowercasePronounI).map((match) =>
					diagnostic(
						this,
						match,
						'The English first-person pronoun “I” should be capitalized.',
						'Capitalize the standalone pronoun and its initial letter in contractions such as “I’m,” “I’ve,” “I’d,” and “I’ll.”',
						[replacementFix(context, 'preview', 'Capitalize I', match, 'I')]
					)
				)
			)
		);
	}
};
