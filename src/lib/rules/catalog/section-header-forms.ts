import { reviewedLanguagePacks } from '#lib/languages/registry.js';

/**
 * Header forms the guides document that are not one catalog term: a name built
 * from a term and something else. A pack lists terms the section picker offers
 * and the language rule translates, and none of these is either, so they live
 * here and the header rules ask this file.
 */

const romanNumerals = [
	['X', 10],
	['IX', 9],
	['V', 5],
	['IV', 4],
	['I', 1]
] as const;

/** The largest Part number written as a numeral here. Past it the number is left alone. */
const LARGEST_PART = 39;

/** `2` as `II`, for the Part headers the section guide numbers in Roman numerals. */
export function romanNumeral(value: number): string | undefined {
	if (!Number.isInteger(value) || value < 1 || value > LARGEST_PART) {
		return undefined;
	}
	let rest = value;
	let numeral = '';
	for (const [glyph, worth] of romanNumerals) {
		while (rest >= worth) {
			numeral += glyph;
			rest -= worth;
		}
	}
	return numeral;
}

const romanNumeralPattern = /^(?:X{1,3}(?:IX|IV|V?I{0,3})|IX|IV|V?I{1,3}|V)$/u;

const partTerms = new Set(
	reviewedLanguagePacks.flatMap((pack) =>
		pack.headers
			.filter((header) => header.semanticPart === 'Part')
			.flatMap((header) => header.terms.map((term) => term.toLocaleLowerCase('en')))
	)
);

/** `Part II` and `Teil IV`: a reviewed Part term carrying its Roman numeral. */
function isNumeralPartHeader(name: string): boolean {
	const split = name.lastIndexOf(' ');
	if (split < 0) {
		return false;
	}
	return (
		partTerms.has(name.slice(0, split).trim().toLocaleLowerCase('en')) &&
		romanNumeralPattern.test(name.slice(split + 1))
	);
}

/**
 * `Guitar Solo` and `Bass Guitar Solo`: the English catalog lists `Solo` with
 * the instruction to put the instrument in front of it. German writes the same
 * header as one word, `Gitarrensolo`.
 */
function isInstrumentSoloHeader(name: string, language: string): boolean {
	return (
		/^\p{Lu}[\p{L}'’-]*(?: [\p{L}'’-]+)? Solo$/u.test(name) ||
		(language === 'de' && /^\p{Lu}\p{Ll}{2,}solo$/u.test(name))
	);
}

/**
 * The bracketed stand-ins the yodeling and scatting guidance offers a
 * transcriber who will not write the passage out. They sit on a line of their
 * own, so they parse as headers.
 */
const passagePlaceholders = new Set(['yodeling', 'scatting']);

/**
 * What a language calls the verse of a song that has only one. French does not
 * leave that header bare: its catalog gives `Couplet unique` beside `Couplet X`.
 */
const loneVerseTerms: ReadonlyMap<string, string> = new Map([['fr', 'Couplet unique']]);

export function loneVerseTerm(language: string): string | undefined {
	return loneVerseTerms.get(language);
}

/** Whether a header name is one of the documented built forms above. */
export function isDocumentedHeaderForm(name: string, language: string): boolean {
	const trimmed = name.trim();
	const lowered = trimmed.toLocaleLowerCase('en');
	return (
		isNumeralPartHeader(trimmed) ||
		isInstrumentSoloHeader(trimmed, language) ||
		passagePlaceholders.has(lowered) ||
		[...loneVerseTerms.values()].some((term) => term.toLocaleLowerCase('en') === lowered)
	);
}
