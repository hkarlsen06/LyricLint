import type { RuleDefinition } from '#lib/core/types.js';
import { diagnostic, matchesOutsideMarkup, replacementFix } from './utils.js';

/**
 * Two or more exclamation marks after a word, or after the quotation mark or
 * parenthesis closing it. A run standing on its own is left alone: it can be a
 * name, and there is no word whose excitement it repeats.
 */
const doubledExclamation = /(?<=[\p{L}\p{M}\p{N}'"’”»)])!{2,}(?![!?])/gu;

export const punctuationDoubledExclamationRule: RuleDefinition = {
	id: 'punctuation.doubled-exclamation',
	version: 1,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['G-QE-MARKS'],
	check(document, context) {
		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) =>
				matchesOutsideMarkup(line, doubledExclamation).map((match) =>
					diagnostic(
						this,
						match,
						`Use one exclamation mark instead of ${match.text.length}.`,
						'Genius keeps a single exclamation mark for an excited delivery, however strong it is. A title or name that carries its own marks can be an exception, so the edit requires preview.',
						[replacementFix(context, 'preview', 'Keep one exclamation mark', match, '!')]
					)
				)
			)
		);
	}
};
