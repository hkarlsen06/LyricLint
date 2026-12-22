import type { RuleDefinition } from '#lib/core/types.js';
import { diagnostic, maskedMarkupText, matchesOutsideMarkup, replacementFix } from './utils.js';

/**
 * Whether the final period belongs to the word in front of it. Initials keep
 * their own dots (`U.S.`, `a.m.`, `Ph.D.`), spaced or not (German writes
 * `R. I. P.` and `k. o.`), and so do a few abbreviations that can close a
 * lyric line. Shared with the Musixmatch line-ending check.
 */
export function endsWithAbbreviation(textThroughPeriod: string): boolean {
	return (
		/(?:^|[^\p{L}\p{N}])(?:\p{Lu}\p{Ll}?\.|\p{Ll}\.){2,}$/u.test(textThroughPeriod) ||
		/(?:^|[^\p{L}\p{N}])(?:\p{L}\. )+\p{L}\.$/u.test(textThroughPeriod) ||
		/(?:^|[^\p{L}\p{N}])(?:Jr|Sr|Dr|Mr|Mrs|Ms|St|Ave|Blvd|etc|osv|usw)\.$/u.test(textThroughPeriod)
	);
}

const trailingCommaOrPeriod = /[,.](?=[\s"'“”‘’»›)\]}]*$)/gu;

export const punctuationLineEndingRule: RuleDefinition = {
	id: 'punctuation.line-ending',
	version: 3,
	defaultSeverity: 'warning',
	fixability: 'preview',
	sourceIds: ['APPLE-LINE-PUNCTUATION', 'G-QE-MARKS'],
	// Cross-platform guidance, not a Genius claim: Apple states the ban, Genius
	// does not, and docs/rules.md records the reading. The meta line says so.
	derivation: true,
	check(document, context) {
		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) => {
				const visible = maskedMarkupText(line);
				return matchesOutsideMarkup(line, trailingCommaOrPeriod)
					.filter((match) => {
						if (match.text !== '.') {
							return true;
						}
						const offset = match.from - line.from;
						return (
							visible[offset - 1] !== '.' &&
							visible[offset + 1] !== '.' &&
							!endsWithAbbreviation(visible.slice(0, offset + 1))
						);
					})
					.map((match) => {
						const name = match.text === ',' ? 'comma' : 'period';
						return diagnostic(
							this,
							match,
							`Consider removing the final ${name}.`,
							'Apple Music leaves commas and periods off the end of a line, while Genius does not forbid them. Keep the mark if it belongs to a quotation or an abbreviation, or if the way the line is sung calls for it.',
							[replacementFix(context, 'preview', `Remove the ${name}`, match, '')]
						);
					});
			})
		);
	}
};
