import type { RuleDefinition } from '#lib/core/types.js';
import { diagnostic, matchesOutsideMarkup, replacementFix } from './utils.js';

// The elisions an apostrophe opens. `G-DASHES` rules out an em dash in that
// position, and a closed list keeps a dash before any other word (an aside, a
// resumed line) out of it.
const openingElision =
	/(?<![\p{L}\p{N}_])—(?=(?:cause|cuz|til|em|bout|round|fore|tis|twas|cross|gainst|nother|stead)(?![\p{L}\p{N}_]))/giu;

export const punctuationDroppedWordDashRule: RuleDefinition = {
	id: 'punctuation.dropped-word-dash',
	version: 2,
	defaultSeverity: 'warning',
	fixability: 'preview',
	sourceIds: ['G-DASHES'],
	check(document, context) {
		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) => [
				...matchesOutsideMarkup(line, /—,/gu).map((match) =>
					diagnostic(
						this,
						match,
						'Do not follow an em dash with a comma.',
						'An em dash that marks a dropped word or line has no comma after it.',
						[replacementFix(context, 'preview', 'Remove the comma', match, '—')]
					)
				),
				...matchesOutsideMarkup(line, /(?<=\p{L})--(?=\s|$)/gu).map((match) =>
					diagnostic(
						this,
						match,
						'This double hyphen may need to be an em dash.',
						'Genius uses an em dash where a word or line is cut off. Check that this is what you hear before you replace the hyphens.',
						[replacementFix(context, 'preview', 'Replace with an em dash', match, '—')]
					)
				),
				// Only at the end of the line, where a word that stops short is the one
				// reading. Mid-line, a hyphen after a word can be a suspended compound
				// and an en dash can be a spaced dash that lost its space.
				...matchesOutsideMarkup(line, /(?<=\p{L})[–-](?=\s*$)/gu).map((match) =>
					diagnostic(
						this,
						match,
						'This dash may need to be an em dash.',
						'A word that is cut off at the end of a line takes an em dash. Check that you hear it cut off before you replace the mark.',
						[replacementFix(context, 'preview', 'Replace with an em dash', match, '—')]
					)
				),
				...matchesOutsideMarkup(line, openingElision).map((match) =>
					diagnostic(
						this,
						match,
						'Start this word with an apostrophe, not an em dash.',
						'An em dash marks a dropped word or line. Letters dropped from the front of a word are marked with an apostrophe.',
						[replacementFix(context, 'preview', 'Replace with an apostrophe', match, "'")]
					)
				)
			])
		);
	}
};
