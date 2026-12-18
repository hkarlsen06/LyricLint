import type { HeaderVocabulary, LanguagePack, Section, TextRange } from '#lib/core/types.js';
import { escapeRegExp, headerSemanticKey, semanticPartKey } from '#lib/languages/registry.js';

interface SectionHeaderOption {
	label: string;
	headerName: string;
	ordinal?: number;
	numberedHeaderTerms?: readonly string[];
	custom?: boolean;
	/** The header of a section worded exactly like the stanza being named. */
	suggested?: boolean;
}

interface HeaderCandidate {
	headerName: string;
	semanticPart: string;
	terms: readonly string[];
}

/**
 * Fixed song progression, with more common section types first at the same stage.
 * Flexible labels live with the intermediate passages. Aliases retain the language
 * pack's preferred order, and draft contents never change this sequence. A search
 * ranks its matches (`matchRank`) and keeps this sequence inside each rank.
 */
const SECTION_ORDER: ReadonlyMap<string, number> = new Map(
	[
		'intro',
		'instrumentalintro',
		'verse',
		'part',
		'section',
		'prechorus',
		'build',
		'chorus',
		'refrain',
		'drop',
		'postchorus',
		'interlude',
		'instrumentalbreak',
		'instrumental',
		'nonlyricalvocals',
		'spoken',
		'skit',
		'segue',
		'bridge',
		'breakdown',
		'solo',
		'scatting',
		'outro',
		'instrumentaloutro'
	].map((semantic, index) => [semantic, index])
);

function headerCandidates(pack: LanguagePack): HeaderCandidate[] {
	const seen = new Set<string>();
	const candidates: HeaderCandidate[] = [];
	for (const vocabulary of pack.headers) {
		for (const term of vocabulary.terms) {
			const trimmed = term.trim();
			const key = trimmed.toLocaleLowerCase(pack.tag);
			if (trimmed && !seen.has(key)) {
				seen.add(key);
				candidates.push({
					headerName: trimmed,
					semanticPart: vocabulary.semanticPart,
					terms: vocabulary.terms
				});
			}
		}
	}
	return candidates;
}

export function suggestNextOrdinal(headerName: string, existingHeaders: readonly string[]): number {
	const escaped = escapeRegExp(headerName);
	const pattern = new RegExp(`^${escaped}(?:\\s+(\\d+))?$`, 'iu');
	let maximum = 0;
	for (const existing of existingHeaders) {
		const match = pattern.exec(existing.trim());
		if (match) {
			maximum = Math.max(maximum, Number.parseInt(match[1] ?? '1', 10));
		}
	}
	return Math.max(1, maximum + 1);
}

function suggestOrdinalAtPosition(
	pack: LanguagePack,
	candidate: HeaderCandidate,
	existingHeaders: readonly string[],
	headersBefore: readonly string[] | undefined
): number {
	if (!headersBefore) {
		return suggestNextOrdinal(candidate.headerName, existingHeaders);
	}

	const candidateSemantic = semanticPartKey(candidate.semanticPart);
	let maximumBefore = 0;
	for (const header of headersBefore) {
		if (headerSemanticKey(pack, header) !== candidateSemantic) {
			continue;
		}
		const ordinalMatch = /\s+(\d+)$/u.exec(header.trim());
		const ordinal = ordinalMatch ? Number.parseInt(ordinalMatch[1]!, 10) : 1;
		maximumBefore = Math.max(maximumBefore, ordinal);
	}
	return Math.max(1, maximumBefore + 1);
}

function isNumberedVocabulary(vocabulary: HeaderVocabulary): boolean {
	const semantic = vocabulary.semanticPart.toLocaleLowerCase();
	return semantic.includes('verse') || semantic.includes('part') || semantic.includes('section');
}

/** Letters and digits only, so `prechorus` and `pre chorus` both spell `Pre-Chorus`. */
function compact(text: string): string {
	return text.replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * How well a header answers what was typed, best first: the whole name, the
 * start of the name, the start of a later word in it, then anywhere inside it.
 * `undefined` is no match. Both arguments are already lowercased.
 *
 * Enter takes the first row, so the first row has to be the header that was
 * typed: `chorus` names `Chorus` before the `Pre-Chorus` it is also found in.
 */
function matchRank(label: string, query: string): number | undefined {
	const letters = compact(query);
	const name = compact(label);
	if (label === query || (letters && name === letters)) return 0;
	if (label.startsWith(query) || (letters && name.startsWith(letters))) return 1;
	if (letters) {
		for (const word of label.matchAll(/[\p{L}\p{N}]+/gu)) {
			if (word.index > 0 && compact(label.slice(word.index)).startsWith(letters)) return 2;
		}
	}
	return label.includes(query) || (letters && name.includes(letters)) ? 3 : undefined;
}

/** A stanza's words as compared between sections: case and spacing set aside. */
function wording(lines: readonly { text: string }[]): string {
	return lines
		.map((line) => line.text.trim().replace(/\s+/gu, ' ').toLocaleLowerCase())
		.filter((line) => line.length > 0)
		.join('\n');
}

/**
 * The name of a headed section worded exactly like the stanza a header is being
 * chosen for, as the Musixmatch tag card suggests a repeated stanza's tag
 * (`stanzaOutline`): a repeated chorus is the same decision made twice. `range`
 * is the request's, a line of the stanza or the section's own empty header.
 */
export function repeatedSectionName(
	sections: readonly Section[],
	range: TextRange
): string | undefined {
	const target = sections.find(
		(section) =>
			(section.from <= range.from && range.from < section.to) ||
			section.lines.some((line) => line.from === range.from)
	);
	if (!target) return undefined;
	// A request inside a headed section splits it: the new header names the
	// lines from there on.
	const splits = target.header !== undefined && range.from > target.header.to;
	const words = wording(
		splits ? target.lines.filter((line) => line.from >= range.from) : target.lines
	);
	if (!words) return undefined;
	return sections.find(
		(section) =>
			section !== target && section.header?.namePart.trim() && wording(section.lines) === words
	)?.header?.namePart;
}

export function sectionHeaderOptions(
	pack: LanguagePack,
	existingHeaders: readonly string[],
	query: string,
	headersBefore?: readonly string[],
	suggested?: string
): SectionHeaderOption[] {
	const normalizedQuery = query.trim().toLocaleLowerCase(pack.tag);
	const suggestedName = suggested?.trim().toLocaleLowerCase(pack.tag);
	const numberedTerms = new Set(
		pack.headers
			.filter(isNumberedVocabulary)
			.flatMap((vocabulary) => vocabulary.terms.map((term) => term.toLocaleLowerCase(pack.tag)))
	);
	const options: SectionHeaderOption[] = headerCandidates(pack)
		.sort(
			(first, second) =>
				(SECTION_ORDER.get(semanticPartKey(first.semanticPart)) ?? SECTION_ORDER.size) -
				(SECTION_ORDER.get(semanticPartKey(second.semanticPart)) ?? SECTION_ORDER.size)
		)
		.map((candidate) => {
			const { headerName } = candidate;
			const ordinal = numberedTerms.has(headerName.toLocaleLowerCase(pack.tag))
				? suggestOrdinalAtPosition(pack, candidate, existingHeaders, headersBefore)
				: undefined;
			return {
				label: ordinal && ordinal > 1 ? `${headerName} ${ordinal}` : headerName,
				headerName,
				ordinal: ordinal && ordinal > 1 ? ordinal : undefined,
				numberedHeaderTerms:
					ordinal && ordinal > 1 ? candidate.terms.map((term) => term.trim()) : undefined,
				// A numbered part repeats under a new number, which is not the
				// same decision, so only an unnumbered name is suggested.
				suggested:
					(ordinal === undefined && headerName.toLocaleLowerCase(pack.tag) === suggestedName) ||
					undefined
			} satisfies SectionHeaderOption;
		})
		.flatMap((option) => {
			if (!normalizedQuery) return [{ option, rank: 0 }];
			const rank = matchRank(option.label.toLocaleLowerCase(pack.tag), normalizedQuery);
			return rank === undefined ? [] : [{ option, rank }];
		})
		// The sort is stable, so each rank keeps the song progression.
		.sort((first, second) => first.rank - second.rank)
		.map(({ option }) => option);

	if (
		query.trim() &&
		!options.some((option) => option.label.toLocaleLowerCase(pack.tag) === normalizedQuery)
	) {
		options.push({
			label: `Use “${query.trim()}”`,
			headerName: query.trim(),
			custom: true
		});
	}

	return options;
}
