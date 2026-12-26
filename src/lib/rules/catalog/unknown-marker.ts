import type { RuleDefinition } from '#lib/core/types.js';
import { annotationAt, diagnostic, matchesOutsideMarkup, replacementFix } from './utils.js';

/**
 * The forms a Genius reader already reads as "unknown lyric": the parenthesized
 * one, and a bracketed one that has simply gained a question mark too many.
 */
const recognizedUnknownMarker = /\(\s*\?+\s*\)|\[\s*\?{2,}\s*\]/gu;

export const unknownMarkerRule: RuleDefinition = {
	id: 'unknown.marker',
	version: 2,
	defaultSeverity: 'warning',
	fixability: 'safe',
	sourceIds: ['G-UNKNOWN'],
	check(document, context) {
		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) =>
				matchesOutsideMarkup(line, recognizedUnknownMarker)
					// Masked tags look like spaces. Replacing them can strip a
					// voice or leave only half its wrapper. Brackets cannot nest
					// inside the fragment of a Genius annotation either.
					.filter((match) => !match.text.includes('<') && !annotationAt(document, match.from))
					.map((match) =>
						diagnostic(
							this,
							match,
							'Use [?] for a lyric you cannot make out.',
							'This is another way to mark an unclear lyric, and Genius uses [?]. The fix changes only the mark.',
							[replacementFix(context, 'safe', 'Replace with [?]', match, '[?]')]
						)
					)
			)
		);
	}
};

/**
 * A bare run of question marks standing where words would stand. A separate rule
 * because `unknown.marker`'s safe fix is only justified for exact recognized
 * forms (`I heard ???` is its `ambiguous` policy case), so this is a suggestion
 * with a preview fix. The run must be its own token, so `serious???` is left
 * alone, and a correct `[?]` draws no finding.
 */
// A single mark is a placeholder only when it occupies the whole lyric line.
const improvisedUnknownMarker =
	/(?<=^\s*)\?(?=\s*$)|(?<![\p{L}\p{M}\p{N}_?])\?{2,}(?![\p{L}\p{M}\p{N}_?])/gu;

export const unknownImprovisedMarkerRule: RuleDefinition = {
	id: 'unknown.improvised-marker',
	version: 3,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['G-UNKNOWN'],
	check(document, context) {
		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) => {
				// What the recognized-marker rule has already taken. `( ?? )` and
				// `[???]` are its findings, and a second diagnostic over the same
				// characters would be two cards arguing about one span.
				const claimed = matchesOutsideMarkup(line, recognizedUnknownMarker);
				return matchesOutsideMarkup(line, improvisedUnknownMarker)
					.filter(
						(match) =>
							!annotationAt(document, match.from) &&
							!claimed.some((marker) => marker.from <= match.from && marker.to >= match.to)
					)
					.map((match) =>
						diagnostic(
							this,
							match,
							`Genius marks an unclear lyric with [?], not «${match.text}».`,
							'Question marks can also be normal punctuation. Check that they stand for a lyric you cannot make out before you replace them.',
							[replacementFix(context, 'preview', 'Replace with [?]', match, '[?]')]
						)
					);
			})
		);
	}
};
