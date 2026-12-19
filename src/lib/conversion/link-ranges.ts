// Rules: docs/subsystems/section-links.md.
import type { TextRange } from '#lib/core/types.js';
import type { ConversionDocument, LinkMember, Projection } from './model.js';
import { contentOffset, projectOffset } from './projection.js';

/**
 * What a section owns: its lyrics up to the next section, blank separators
 * included and a retained literal header excluded. Voices, empty-section
 * bookkeeping and the export read this. Linking reads `conversionLinkRanges`.
 */
export function conversionSectionRanges(
	document: ConversionDocument
): ReadonlyMap<string, TextRange> {
	return new Map(
		document.sections.map((section, index) => [
			section.id,
			{
				from: section.literalHeaderRange?.to ?? section.at,
				to: document.sections[index + 1]?.at ?? document.content.length
			}
		])
	);
}

/** Offset in `text` where the first stanza ends, when another stanza follows it. */
export function firstStanzaEnd(text: string): number | undefined {
	let offset = 0;
	let end: number | undefined;
	let closed = false;
	for (const raw of text.split('\n')) {
		const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
		if (line.trim()) {
			if (closed) return end;
			end = offset + line.length;
		} else if (end !== undefined) closed = true;
		offset += raw.length + 1;
	}
	return undefined;
}

/**
 * What linking reaches in each section: its own stanza, in shared coordinates.
 *
 * A tag belongs to a stanza, which is how the Song outline counts them. Where an
 * untagged stanza follows inside the section, the range ends on the last line
 * of the tagged one, so the untagged lines are never compared, mirrored or
 * filled over. A section with no untagged stanza keeps everything it owns.
 * Stanzas are read from the projection because that is the text the writer
 * tags, and a blank line there is what ends one. In the Genius view a header
 * owns every line up to the next header, so the range is the owned one.
 */
export function conversionLinkRanges(
	document: ConversionDocument,
	projection: Projection
): ReadonlyMap<string, TextRange> {
	const owned = conversionSectionRanges(document);
	if (projection.profile !== 'musixmatch') return owned;
	return new Map(
		document.sections.map((section) => {
			const range = owned.get(section.id)!;
			const from = projectOffset(projection, range.from, 1);
			const to = Math.max(from, projectOffset(projection, range.to, -1));
			const end = firstStanzaEnd(projection.text.slice(from, to));
			return [
				section.id,
				end === undefined
					? range
					: {
							from: range.from,
							to: Math.max(range.from, contentOffset(projection, from + end, -1))
						}
			];
		})
	);
}

/**
 * Keeps every stored link member inside the section that owns it.
 *
 * A boundary placed inside linked lyrics (a tag on the stanza that follows a
 * linked one, a boundary moved down a line) takes those lyrics out of the
 * section, and so out of its link. Each passage is cut where an owner's range
 * now ends: the part every member still owns stays one passage, the rest stays
 * connected among the members that still own it, and no lyric changes.
 */
export function retainLinksInsideSections(document: ConversionDocument): void {
	const owned = conversionSectionRanges(document);
	const inside = (member: LinkMember): TextRange | undefined => {
		const range = owned.get(member.sectionId);
		if (!range) return undefined;
		const from = Math.max(member.from, range.from);
		const to = Math.min(member.to, range.to);
		return from <= to ? { from: from - member.from, to: to - member.from } : undefined;
	};
	document.links = document.links.map((link) => {
		const next = { ...link };
		if (link.passages)
			next.passages = link.passages.flatMap((passage) => {
				const kept = passage.members.map(inside);
				if (
					kept.every((range, index) => {
						const member = passage.members[index]!;
						return range?.from === 0 && range.to === member.to - member.from;
					})
				)
					return [passage];
				const length = passage.members[0]!.to - passage.members[0]!.from;
				const cuts = [
					...new Set([0, length, ...kept.flatMap((range) => (range ? [range.from, range.to] : []))])
				].sort((a, b) => a - b);
				const pieces =
					length === 0 ? [[0, 0]] : cuts.slice(1).map((to, index) => [cuts[index]!, to]);
				return pieces.flatMap(([from, to]) => {
					const members = passage.members.flatMap((member, index) => {
						const range = kept[index];
						return range && range.from <= from! && to! <= range.to
							? [{ ...member, from: member.from + from!, to: member.from + to! }]
							: [];
					});
					return members.length >= 2 ? [{ members }] : [];
				});
			});
		if (link.detached)
			next.detached = link.detached.flatMap((member) => {
				const range = inside(member);
				return range
					? [{ ...member, from: member.from + range.from, to: member.from + range.to }]
					: [];
			});
		return next;
	});
}
