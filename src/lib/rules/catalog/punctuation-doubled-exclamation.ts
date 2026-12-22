import type { RuleDefinition } from '#lib/core/types.js';
import { diagnostic, maskedMarkupText, matchesOutsideMarkup, replacementFix } from './utils.js';

/**
 * Two or more exclamation marks after a word, or after the quotation mark or
 * parenthesis closing it. A run standing on its own is left alone: it can be a
 * name, and there is no word whose excitement it repeats.
 */
const doubledExclamation = /(?<=[\p{L}\p{M}\p{N}'"’”»)])!{2,}(?![!?])/gu;

/** The `¡¡` a Spanish exclamation opened with, when nothing has closed it yet. */
const openingRun = /¡{2,}(?=[^¡!]*$)/u;

export const punctuationDoubledExclamationRule: RuleDefinition = {
	id: 'punctuation.doubled-exclamation',
	version: 2,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['G-QE-MARKS'],
	check(document, context) {
		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) =>
				matchesOutsideMarkup(line, doubledExclamation).map((match) => {
					const fix = replacementFix(context, 'preview', 'Keep one exclamation mark', match, '!');
					const opening = openingRun.exec(maskedMarkupText(line).slice(0, match.from - line.from));
					if (opening) {
						const from = line.from + opening.index;
						fix.edit.edits.unshift({ from, to: from + opening[0].length, insert: '¡' });
					}
					return diagnostic(
						this,
						match,
						`Use one exclamation mark instead of ${match.text.length}.`,
						'Genius uses a single exclamation mark, no matter how excited the singer sounds. Keep the extra marks only if they are part of a title or name.',
						[fix]
					);
				})
			)
		);
	}
};
