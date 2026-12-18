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
						'The comma directly after the em dash is mechanically detectable, but the punctuation change remains preview-only.',
						[replacementFix(context, 'preview', 'Remove the comma', match, '—')]
					)
				),
				...matchesOutsideMarkup(line, /(?<=\p{L})--(?=\s|$)/gu).map((match) =>
					diagnostic(
						this,
						match,
						'Review this double hyphen as a dropped-word dash.',
						'Two hyphens after a word look like an attempted em dash. Confirm the transcription and punctuation before replacing them.',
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
						'Review this dash as a dropped-word dash.',
						'A word that stops short at the end of a line takes an em dash. Confirm the word was cut off before replacing the mark.',
						[replacementFix(context, 'preview', 'Replace with an em dash', match, '—')]
					)
				),
				...matchesOutsideMarkup(line, openingElision).map((match) =>
					diagnostic(
						this,
						match,
						'Open this contraction with an apostrophe, not an em dash.',
						'An em dash marks a dropped word or line. Letters dropped from the front of a word are marked with an apostrophe.',
						[replacementFix(context, 'preview', 'Replace with an apostrophe', match, "'")]
					)
				)
			])
		);
	}
};
