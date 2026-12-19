import { legendRemovalRange } from '#lib/core/legend.js';
import type {
	ParsedDocument,
	Section,
	StyleSlot,
	SupportedStyleSpan,
	TextEdit
} from '#lib/core/types.js';
import { joinLegendGroups } from '#lib/serialization/genius-markup.js';

function supportedSpans(section: Section): { line: number; spans: SupportedStyleSpan[] }[] {
	return section.lines.map((line, index) => ({
		line: index,
		spans: line.styleSpans.filter((span): span is SupportedStyleSpan => !('unsupported' in span))
	}));
}

/**
 * A section is only eligible for legend pruning when every part of it parses
 * cleanly: a closed header with a legend, no malformed or unsupported markup
 * anywhere in the body, and at least one non-blank lyric line. A header whose
 * body is still empty is never pruned, since the user has likely just typed the
 * legend and not written the lyrics yet.
 */
function sectionIsSafeToPrune(section: Section): boolean {
	const header = section.header;
	if (!header || !header.closed || !header.legendRange || header.legendGroups.length === 0) {
		return false;
	}
	if (header.legendGroups.some((group) => !group.markupSupported)) {
		return false;
	}
	if (section.lines.some((line) => line.styleSpans.some((span) => 'unsupported' in span))) {
		return false;
	}
	return section.lines.some((line) => line.text.trim().length > 0);
}

/**
 * Style slots that still occur in the section body. Slots 2–4 are used when
 * any supported inline span carries them; slot 1 (plain) is used when any
 * lyric line contains non-whitespace text outside every styled span.
 */
export function usedStyleSlots(section: Section): Set<StyleSlot> {
	const used = new Set<StyleSlot>();
	for (const { line, spans } of supportedSpans(section)) {
		const lyricLine = section.lines[line];
		if (!lyricLine) {
			continue;
		}
		let masked = lyricLine.text;
		for (const span of spans) {
			used.add(span.slot);
			const localFrom = span.from - lyricLine.from;
			const localTo = span.to - lyricLine.from;
			masked = masked.slice(0, localFrom) + ' '.repeat(localTo - localFrom) + masked.slice(localTo);
		}
		// Only sung text is a plain voice: the parentheses around a styled ad-lib
		// and an annotation's `](id)` are syntax, not lyrics.
		if (/[\p{L}\p{N}]/u.test(masked.replace(/\]\(\d+\)/gu, ''))) {
			used.add(1);
		}
	}
	return used;
}

/**
 * Styled slots (2–4) the section body uses that its header's legend does not
 * name, each with the first supported span that carries it, in slot order.
 *
 * This is the workbench's definition of an *unknown voice*: styling in the
 * lyrics is a claim that a distinct voice sings there, and a slot the legend
 * has no group for is a voice nobody has identified yet. One owner, consumed
 * by `performer.inline-mismatch` (one finding per unaccounted slot) and by the
 * picker's unknown-voice offers (`unknownVoiceOffers` in `transform.ts`). A
 * second derivation would let the two surfaces disagree about which voices
 * are unknown.
 */
export function unaccountedStyledSlots(
	section: Section
): { slot: StyleSlot; firstSpan: SupportedStyleSpan }[] {
	const legendSlots = new Set((section.header?.legendGroups ?? []).map((group) => group.styleSlot));
	const found = new Map<StyleSlot, SupportedStyleSpan>();
	for (const line of section.lines) {
		for (const span of line.styleSpans) {
			if ('unsupported' in span || span.slot === 1 || legendSlots.has(span.slot)) {
				continue;
			}
			if (!found.has(span.slot)) {
				found.set(span.slot, span);
			}
		}
	}
	return [...found.entries()]
		.sort(([left], [right]) => left - right)
		.map(([slot, firstSpan]) => ({ slot, firstSpan }));
}

/**
 * What the workbench calls an unknown voice when it has to name one in prose.
 *
 * One owner beside the predicate that finds them: the picker's chips say it to
 * the screen reader, `performer.inline-mismatch` keys its findings' ignores on
 * it, and the acceptance the picker writes at mint time has to produce the
 * very string the rule will key, since two wordings would quietly unmatch them.
 */
export function unknownVoiceName(slot: StyleSlot): string {
	return slot === 4
		? 'Unknown bold italic voice'
		: slot === 3
			? 'Unknown bold voice'
			: 'Unknown italic voice';
}

/**
 * A styled voice travelling with lyrics that were cut or copied: the legend
 * group that named its slot in the section the lyrics left.
 */
export interface ArrivingVoice {
	slot: StyleSlot;
	/** The legend group exactly as the source header spelled it. */
	raw: string;
	/** The group's name text, to tell the same singer from another. */
	name: string;
}

/**
 * The styled voices of the lyrics in `from`–`to`, each with the legend group
 * that names it. Only for a range inside one section's lyrics: a range that
 * reaches a header carries its own legend, and one outside every section has
 * none. The plain voice is not carried, because plain lyrics take the singer
 * of the section they land in.
 */
export function voicesInRange(
	document: ParsedDocument,
	from: number,
	to: number
): ArrivingVoice[] | undefined {
	const section = document.sections.find(
		(candidate) =>
			candidate.header !== undefined && candidate.header.to <= from && to <= candidate.to
	);
	const header = section?.header;
	if (!section || !header || from >= to) {
		return undefined;
	}
	const voices = new Map<StyleSlot, ArrivingVoice>();
	for (const line of section.lines) {
		for (const span of line.styleSpans) {
			if ('unsupported' in span || span.slot === 1 || span.to <= from || span.from >= to) {
				continue;
			}
			const group = header.legendGroups.find(
				(candidate) => candidate.styleSlot === span.slot && candidate.markupSupported
			);
			if (group) {
				voices.set(span.slot, { slot: span.slot, raw: group.raw, name: group.rawNameText });
			}
		}
	}
	return voices.size > 0 ? [...voices.values()].sort((a, b) => a.slot - b.slot) : undefined;
}

/**
 * Compute the edits that drop legend slots no longer used by a section body.
 *
 * `usedBefore` narrows this to what one edit changed: given it, a group is only
 * dropped when its slot was used before the edit and is not after it, so a
 * legend typed ahead of its lyrics, or an unused slot the user chose to keep,
 * is never pruned by an unrelated keystroke. It answers `undefined` for a
 * section that did not exist before, which is left alone.
 *
 * The rule implemented: for every cleanly parsed section whose body has any
 * non-blank content, a legend group is kept only while its style slot still
 * occurs in the body (plain text for slot 1, inline spans for slots 2–4).
 * Kept groups preserve their exact raw text and are rejoined with the
 * canonical separators (`joinLegendGroups`). When every group is dropped
 * the whole legend collapses to the bare header (the `: …` part is removed).
 * Sections containing malformed or unsupported markup, unclosed headers, or a
 * still-empty body are never touched. The function is a fixpoint: applying
 * its edits and recomputing yields no further edits, so callers can safely
 * run it on every document revision without looping.
 *
 * `arriving` is the reverse for lyrics that came in with a voice of their own
 * (a cut or copied passage pasted back): a slot this edit began to use, which
 * the legend has no group for, gets the group the passage had where it came
 * from. A singer the legend already names under another style is left for the
 * user, since writing the name twice would say two voices where there is one.
 */
export function cleanupLegendSlots(
	document: ParsedDocument,
	usedBefore?: (section: Section) => ReadonlySet<StyleSlot> | undefined,
	arriving?: readonly ArrivingVoice[]
): TextEdit[] {
	const edits: TextEdit[] = [];

	for (const section of document.sections) {
		if (!sectionIsSafeToPrune(section)) {
			continue;
		}
		const header = section.header;
		const legendRange = header?.legendRange;
		if (!header || !legendRange) {
			continue;
		}

		const used = usedStyleSlots(section);
		const before = usedBefore ? usedBefore(section) : undefined;
		if (usedBefore && !before) {
			continue;
		}
		const kept = header.legendGroups.filter(
			(group) => used.has(group.styleSlot) || (before !== undefined && !before.has(group.styleSlot))
		);
		const added = (arriving ?? []).filter(
			(voice) =>
				before !== undefined &&
				used.has(voice.slot) &&
				!before.has(voice.slot) &&
				!header.legendGroups.some(
					(group) => group.styleSlot === voice.slot || group.rawNameText === voice.name
				)
		);
		if (kept.length === header.legendGroups.length && added.length === 0) {
			continue;
		}

		if (kept.length === 0 && added.length === 0) {
			const removal = legendRemovalRange(header);
			if (removal) {
				edits.push({ ...removal, insert: '' });
			}
			continue;
		}

		// Each arriving group goes after the last group of a lower style, so the
		// order the user gave the legend is kept.
		const groups = kept.map((group) => ({ slot: group.styleSlot, raw: group.raw }));
		for (const voice of added) {
			const after = groups.findLastIndex((group) => group.slot <= voice.slot);
			groups.splice(after + 1, 0, { slot: voice.slot, raw: voice.raw });
		}
		const insert = joinLegendGroups(groups.map((group) => group.raw));
		if (insert === document.text.slice(legendRange.from, legendRange.to)) {
			continue;
		}
		edits.push({ from: legendRange.from, to: legendRange.to, insert });
	}

	return edits;
}
