import type { RuleDefinition } from '#lib/core/types.js';
import { isEnglishLanguage } from '#lib/languages/registry.js';
import { isProseHeaderLine } from './section-header-prose.js';
import {
	annotationAt,
	diagnostic,
	maskedMarkupText,
	matchesOutsideMarkup,
	replacementFix
} from './utils.js';

export const numberWords = [
	'zero',
	'one',
	'two',
	'three',
	'four',
	'five',
	'six',
	'seven',
	'eight',
	'nine',
	'ten'
] as const;

function documentedNumericContext(text: string, from: number, to: number): boolean {
	const before = text.slice(Math.max(0, from - 2), from);
	const after = text.slice(to, Math.min(text.length, to + 9));
	// The trailing side mirrors the leading separators so the first digit of a
	// compound number such as `5.5` or `2-5` is exempt just like the last one.
	// `G-NUMBERS` keeps the digit before `o'clock` and strikes the spelled hour,
	// and a height such as `5'9"` is a measurement or a name, so both digits stay.
	return (
		/(?:[$€£#:/.-]\s*|\d['’′])$/u.test(before) ||
		/^(?:\s*(?:%|[:/.-]\d|,\d{3}|[ap]\.?m(?![\p{L}\p{M}\p{N}_])|o['’]clock(?![\p{L}\p{N}_]))|['’′]\d)/iu.test(
			after
		)
	);
}

/**
 * `G-NUMBERS` keeps the digits of proper nouns, model numbers and ammunition.
 * A capital in the middle of a line is the name in front of its number, as in
 * `Air Max 1`, unless a counted noun follows: `I told Mira 3 times`.
 */
function belongsToName(text: string, from: number, to: number): boolean {
	const after = text.slice(to);
	if (/^\s*(?:mm|millis?|millimeters?)(?![\p{L}\p{N}_])/iu.test(after)) return true;
	return (
		/[\p{L}\p{M}\p{N},'’)]\s+(?!I(?:['’]\p{L}+)?\s)\p{Lu}[\p{L}\p{M}\p{N}'’-]*\s$/u.test(
			text.slice(0, from)
		) &&
		!/^\s+(?!(?:is|was|as|his|this|us|has|yes)(?![\p{L}\p{N}_]))(?:[\p{L}\p{M}'’]*s|hundred|thousand|[mb]illion|more|other|little|big|different)(?![\p{L}\p{N}_])/iu.test(
			after
		)
	);
}

export const numbersSpellOutRule: RuleDefinition = {
	id: 'numbers.spell-out',
	version: 5,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['G-NUMBERS'],
	check(document, context) {
		if (!isEnglishLanguage(context.language)) {
			return [];
		}
		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) => {
				// The ordinal in a written-out label, as in `Verse 1:`, is part of a
				// header, not a number in a lyric, so spelling it out would produce
				// `Verse one:`. It is the very first thing on a pasted transcription,
				// which is the worst possible moment to be confidently wrong.
				if (isProseHeaderLine(line, context.language)) {
					return [];
				}
				return matchesOutsideMarkup(line, /(?<![\p{L}\p{N}_])(?:10|[0-9])(?![\p{L}\p{N}_])/gu)
					.filter((match) => {
						if (annotationAt(document, match.from)?.idRange.from === match.from) return false;
						const localFrom = match.from - line.from;
						const localTo = localFrom + match.text.length;
						return (
							!documentedNumericContext(line.text, localFrom, localTo) &&
							!belongsToName(maskedMarkupText(line), localFrom, localTo)
						);
					})
					.map((match) => {
						const replacement = numberWords[Number.parseInt(match.text, 10)] ?? match.text;
						return diagnostic(
							this,
							match,
							`Consider spelling out “${match.text}” as “${replacement}”.`,
							'Genius writes small numbers as words, except in times, prices, percentages, dates, and compound numbers. Keep the digits if they are part of a name or the way the line is sung calls for them.',
							[
								replacementFix(
									context,
									'preview',
									`Replace with ${replacement}`,
									match,
									replacement
								)
							]
						);
					});
			})
		);
	}
};
