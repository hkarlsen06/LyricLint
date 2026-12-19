import { englishLanguagePack } from '#lib/languages/en.js';
import { headerSemanticKey, linkableSemantic } from '#lib/languages/registry.js';
import type { LanguagePack, ParsedDocument, Section, TextRange } from '#lib/core/types.js';
import { lineNumberAt } from '#lib/core/line-numbers.js';
import {
	bodiesAreSimilarEnoughToLink,
	comparableSectionBody,
	MAX_LINK_DISCOVERY_TOKENS
} from '#lib/core/link-shape.js';

function sectionForHeader(parsed: ParsedDocument, headerFrom: number): Section | undefined {
	return parsed.sections.find((section) => section.header?.from === headerFrom);
}

/**
 * The text a linked section shares with its peers: everything after the header
 * line, up to wherever the section ends.
 *
 * It starts at the *end of the header line* rather than at the first lyric, so
 * the leading line break belongs to the body. That is what lets a header with
 * no lyrics under it yet take a peer's words: replacing an empty range at the
 * end of a header line with `"\nOoh, ooh"` needs no special case, while a body
 * measured from the first lyric of a section that has none has no position to
 * describe at all.
 */
export function sectionBodyRange(
	parsed: ParsedDocument,
	headerFrom: number
): TextRange | undefined {
	const section = sectionForHeader(parsed, headerFrom);
	if (!section?.header) {
		return undefined;
	}
	const from = section.header.to;
	return { from, to: Math.max(from, section.to) };
}

/** One section the link picker can offer, numbered within the established kind. */
export interface LinkOccurrence {
	/** Offset of the header's opening bracket, the identity every hook uses. */
	headerFrom: number;
	/** 1-based header line, for the reader and for what gets written down. */
	line: number;
	/** The header as written, ordinal and all: `Chorus 2`. */
	label: string;
	/** Position among this kind's occurrences, counted from the top of the song. */
	ordinal: number;
	/** Whether the old semantic-kind discovery path is what included this row. */
	sameKind: boolean;
	/**
	 * How this section's lyrics compare with the words a link would write.
	 *
	 * `source` is the section the card was opened from, unless it has no words,
	 * in which case it reports `empty` like any other empty copy, because an
	 * empty section is not what a link is written from.
	 */
	comparison: 'source' | 'same' | 'similar' | 'empty' | 'different';
}

interface LinkOccurrenceOptions {
	/** Existing peers stay manageable even after their lyrics have diverged. */
	includeHeaderOffsets?: readonly number[];
}

/**
 * Sections worth offering beside the one at `headerFrom`, in document order.
 *
 * The established chorus/pre-/post-chorus path still includes every occurrence
 * of the same semantic kind. Any other headed section joins the list when its
 * body shares at least half of the shorter copy. Existing peers are always
 * retained: similarity discovers a link, but never gets to forget its stored
 * intent later.
 */
export function linkOccurrences(
	parsed: ParsedDocument,
	pack: LanguagePack | undefined,
	headerFrom: number,
	options: LinkOccurrenceOptions = {}
): LinkOccurrence[] {
	const opened = sectionForHeader(parsed, headerFrom);
	if (!opened?.header) {
		return [];
	}
	const semantic = linkableSemantic(pack, opened.header.rawNamePart);
	const headed = parsed.sections.filter((section) => section.header);
	const sameKind = semantic
		? headed.filter((section) => linkableSemantic(pack, section.header?.rawNamePart) === semantic)
		: [];
	// What a link would actually write: the opened section's words, or (where it
	// has none) the first copy that has any, since that is where `linkSections`
	// takes them from. Compared against an empty source every peer reads
	// `different`, which is the card telling a user filling a new `[Chorus 3]`
	// that the two identical choruses above it disagree.
	const sourceLyrics =
		comparableSectionBody(opened) ||
		comparableSectionBody(
			sameKind.find((section) => comparableSectionBody(section).length > 0) ?? opened
		);
	const included = new Set(options.includeHeaderOffsets ?? []);
	let sameKindOrdinal = 0;
	return headed.flatMap((section) => {
		const header = section.header!;
		const isSameKind =
			semantic !== undefined && linkableSemantic(pack, header.rawNamePart) === semantic;
		if (isSameKind) {
			sameKindOrdinal += 1;
		}
		const body = comparableSectionBody(section);
		const isSource = header.from === headerFrom;
		const isSimilar = bodiesAreSimilarEnoughToLink(sourceLyrics, body, {
			maxTokens: MAX_LINK_DISCOVERY_TOKENS
		});
		if (!isSource && !included.has(header.from) && !isSameKind && !isSimilar) {
			return [];
		}
		return [
			{
				headerFrom: header.from,
				line: lineNumberAt(parsed.text, header.from),
				label: header.rawNamePart.trim() || header.raw,
				ordinal: isSameKind ? sameKindOrdinal : 1,
				sameKind: isSameKind,
				comparison:
					body.length === 0
						? 'empty'
						: isSource
							? 'source'
							: body === sourceLyrics
								? 'same'
								: !isSameKind && isSimilar
									? 'similar'
									: 'different'
			}
		];
	});
}

/**
 * The linkable header the user has selected whole, if that is what this
 * selection is.
 *
 * Whole, because half a header is a word being retyped and a selection spanning
 * two lines is a passage: neither is an invitation to restructure the song.
 * A collapsed selection resolves to the header of the section the caret is in,
 * which is what the keyboard command asks for.
 */
export function linkableHeaderAt(
	parsed: ParsedDocument,
	_pack: LanguagePack | undefined,
	from: number,
	to: number
): TextRange | undefined {
	const section = parsed.sections.find((candidate) => {
		const header = candidate.header;
		if (!header) {
			return false;
		}
		return from === to
			? candidate.from <= from && from <= candidate.to
			: from <= header.from && header.to <= to;
	});
	const header = section?.header;
	if (!header) {
		return undefined;
	}
	if (from !== to && /[\r\n]/u.test(parsed.text.slice(from, to))) {
		return undefined;
	}
	return { from: header.from, to: header.to };
}

/**
 * What an aimed press means: which section's card to open, and which words the
 * user had in hand when they asked.
 *
 * A selection of *lyrics* inside a headed section resolves to that section's
 * header and reports itself. In an existing group it is the span `Edit this
 * section only` will replace; while linking new members it can still be set
 * aside as a difference immediately.
 *
 * Deliberately not `linkableHeaderAt`, which stays exactly as narrow as it was.
 * That predicate answers the *pointer* path, where a card opens uninvited on a
 * bare selection, and teaching it about lyric ranges would put the link card on
 * the most common gesture in a text editor, beside the performer picker, which
 * is already there. An aimed press has been asked; a selection has not.
 */
export function linkTargetAt(
	parsed: ParsedDocument,
	pack: LanguagePack | undefined,
	from: number,
	to: number
): { header: TextRange; selection?: TextRange } | undefined {
	const header = linkableHeaderAt(parsed, pack, from, to);
	if (header) {
		return { header };
	}
	if (from === to) {
		return undefined;
	}
	const section = parsed.sections.find(
		(candidate) => candidate.header && candidate.header.to <= from && to <= candidate.to
	);
	return section?.header
		? { header: { from: section.header.from, to: section.header.to }, selection: { from, to } }
		: undefined;
}

/**
 * What kind of part a section is, as a sentence counts it: three `Refreng` are
 * three choruses. The language pack's semantic key where the vocabulary has
 * the word, the written word without its number where it does not.
 */
export function linkingSectionKind(pack: LanguagePack | undefined, written: string): string {
	return (
		(pack ? headerSemanticKey(pack, written) : undefined) ??
		headerSemanticKey(englishLanguagePack, written) ??
		written
			.trim()
			.replace(/\s+\d+$/u, '')
			.toLocaleLowerCase()
	);
}

/** Number repeated names across the whole song, independent of the selected group. */
export function linkingSectionNames(parsed: ParsedDocument): ReadonlyMap<number, string> {
	const headers = parsed.sections.flatMap((section) => (section.header ? [section.header] : []));
	const counts = new Map<string, number>();
	const seen = new Map<string, number>();
	const name = (header: (typeof headers)[number]) => header.rawNamePart.trim() || header.raw;
	for (const header of headers) counts.set(name(header), (counts.get(name(header)) ?? 0) + 1);
	return new Map(
		headers.map((header) => {
			const label = name(header);
			const ordinal = (seen.get(label) ?? 0) + 1;
			seen.set(label, ordinal);
			return [header.from, (counts.get(label) ?? 0) > 1 ? `${label} ${ordinal}` : label];
		})
	);
}
