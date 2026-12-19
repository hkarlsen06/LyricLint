// Rules: docs/subsystems/section-links.md.
import { lineNumberAt } from '#lib/core/line-numbers.js';
import {
	bodiesAreSimilarEnoughToLink,
	linkBodySimilarity,
	MAX_LINK_DISCOVERY_TOKENS,
	MIN_LINK_SIMILARITY
} from '#lib/core/link-shape.js';
import { conversionLinkRanges } from './link-ranges.js';
import type { ConversionDocument, Projection } from './model.js';
import { projectOffset } from './projection.js';
import { sectionTypeLabel, type SectionType } from './section-types.js';
import { stanzaOutline, taggedSections } from './stanzas.js';

/**
 * Which tagged stanzas of a Musixmatch draft could be one link.
 *
 * A Genius draft finds its repeats by reading headers. Here a tag is retained
 * outside the text, so a repeat is found from the stanza itself: its tag and
 * the words under it. The Linking panel, the link review and the control on a
 * section's rule all ask this file, so none of them can offer a link another
 * would not form.
 */

/** A tagged stanza as linking reads it. */
export interface LinkStanza {
	/** Position among the document's sections, which is how a review addresses it. */
	id: number;
	sectionId: string;
	/** `Chorus 2`: its tag, numbered where the tag repeats. */
	name: string;
	/** The tag alone: `Chorus`, `Pre-Chorus`, or the section's own name. */
	tag: string;
	type?: SectionType;
	/** What a count calls it: `chorus`, `prechorus`. */
	kind: string;
	/** One-based line of its first lyric. */
	line: number;
	/** The stanza a link reaches, in the projection, and the text there. */
	from: number;
	to: number;
	text: string;
	/** Its lyric lines, trimmed and without blanks: what a copy is measured by. */
	body: string;
	/** The link it is in, where at least two drawn sections share one. */
	group?: number;
	empty: boolean;
}

/** Tags that name a part a song repeats: every one of a kind is offered together. */
const REPEATING = new Set(['chorus', 'prechorus', 'hook']);

export function repeatsAsKind(kind: string): boolean {
	return REPEATING.has(kind);
}

function lyricBody(text: string): string {
	return text
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line.length > 0)
		.join('\n');
}

/** Every section the editor draws a rule for, as linking reads it, in document order. */
export function linkStanzas(document: ConversionDocument, projection: Projection): LinkStanza[] {
	const ranges = conversionLinkRanges(document, projection);
	const position = new Map(document.sections.map((section, index) => [section.id, index]));
	const drawn = taggedSections(document, projection);
	const drawnIds = new Set(drawn.map((section) => section.id));
	const groupOf = new Map<string, number>();
	document.links.forEach((link, index) => {
		const members = link.sectionIds.filter((id) => drawnIds.has(id));
		if (members.length < 2) return;
		for (const id of members) groupOf.set(id, index);
	});
	const tags = drawn.map((section) =>
		section.type ? sectionTypeLabel(section.type) : section.name.trim() || 'Section'
	);
	const counts = new Map<string, number>();
	for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
	const seen = new Map<string, number>();
	return drawn.flatMap((section, index) => {
		const range = ranges.get(section.id);
		const id = position.get(section.id);
		if (!range || id === undefined) return [];
		const tag = tags[index]!;
		const ordinal = (seen.get(tag) ?? 0) + 1;
		seen.set(tag, ordinal);
		const from = projectOffset(projection, range.from, 1);
		const to = Math.max(from, projectOffset(projection, range.to, -1));
		const text = projection.text.slice(from, to);
		const body = lyricBody(text);
		const stanza: LinkStanza = {
			id,
			sectionId: section.id,
			name: (counts.get(tag) ?? 0) > 1 ? `${tag} ${ordinal}` : tag,
			tag,
			kind: section.type
				? section.type.toLowerCase()
				: tag.replace(/\s+\d+$/u, '').toLocaleLowerCase(),
			line: lineNumberAt(projection.text, from + (text.length - text.trimStart().length)),
			from,
			to,
			text,
			body,
			empty: body.length === 0
		};
		if (section.type) stanza.type = section.type;
		const group = groupOf.get(section.id);
		if (group !== undefined) stanza.group = group;
		return [stanza];
	});
}

export interface LinkDiscoveryRequest {
	/** The stanza the link is asked from. */
	id: number;
	/** Stanzas to include as well. */
	add?: readonly number[];
	/**
	 * Whether a stanza that is the only one of its kind may reach for the largest
	 * set of similar ones. True for a request aimed at one stanza; false for an
	 * overview, which would otherwise offer the same choruses once per stanza that
	 * resembles them.
	 */
	reach?: boolean;
}

/** One stanza a link asked from another could include. */
export interface DiscoveredStanza {
	stanza: LinkStanza;
	/** Included unless the writer says otherwise. */
	ticked: boolean;
	sameKind: boolean;
	/** Worded as a copy of the stanza the link was asked from, or still empty. */
	alike: boolean;
	/** Named by the request: the opened stanza, its link, and anything added. */
	requested: boolean;
}

export interface LinkDiscovery {
	found: DiscoveredStanza[];
	/** Members of the opened stanza's own link, in document order. */
	home: number[];
}

/**
 * The stanzas worth offering beside one, and which start included.
 *
 * The rule a Genius draft follows, read from stanza identity. Every stanza
 * with the opened one's tag is listed when that tag names a repeating part, and
 * any other stanza when its words share at least half of the shorter copy.
 * Those of the opened one's kind whose lyrics are copies of it start included;
 * one that merely shares a phrase is listed and left out. A link a listed
 * stanza belongs to comes whole.
 */
export function discoverLink(
	stanzas: readonly LinkStanza[],
	request: LinkDiscoveryRequest
): LinkDiscovery | undefined {
	const opened = stanzas.find((stanza) => stanza.id === request.id);
	if (!opened) return undefined;
	const byId = new Map(stanzas.map((stanza) => [stanza.id, stanza]));
	const membersOf = (group: number | undefined): number[] =>
		group === undefined
			? []
			: stanzas.filter((stanza) => stanza.group === group).map((stanza) => stanza.id);
	const home = membersOf(opened.group);
	const repeating = (stanza: LinkStanza): boolean =>
		REPEATING.has(opened.kind) && stanza.kind === opened.kind;
	// What a link would be written from: the opened stanza's words, or (where it
	// has none) those of the first of its kind that has any.
	const source = opened.body || stanzas.find((stanza) => repeating(stanza) && stanza.body)?.body;
	const included = new Set<number>([...home, ...(request.add ?? [])]);
	let listed: LinkStanza[] = [];
	for (let size = -1; size !== included.size;) {
		size = included.size;
		listed = stanzas.filter(
			(stanza) =>
				stanza.id === opened.id ||
				included.has(stanza.id) ||
				repeating(stanza) ||
				bodiesAreSimilarEnoughToLink(source ?? '', stanza.body, {
					maxTokens: MAX_LINK_DISCOVERY_TOKENS
				})
		);
		for (const stanza of listed) for (const member of membersOf(stanza.group)) included.add(member);
	}

	const sameKind = (stanza: LinkStanza): boolean => stanza.kind === opened.kind;
	const reference =
		opened.body || (listed.find((stanza) => sameKind(stanza) && !stanza.empty)?.body ?? '');
	const alike = (stanza: LinkStanza): boolean =>
		!stanza.body ||
		stanza.body === reference ||
		bodiesAreSimilarEnoughToLink(reference, stanza.body);
	const requested = new Set<number>([opened.id, ...home, ...(request.add ?? [])]);
	const ticked = new Set<number>(requested);
	if (home.length === 0) {
		for (const stanza of listed) if (sameKind(stanza) && alike(stanza)) ticked.add(stanza.id);
		if (ticked.size < 2 && request.reach !== false) {
			// The only stanza of its kind: reach for the largest kind among the
			// stanzas that resemble it, or for all of them where no kind repeats.
			const others = listed.filter((stanza) => !ticked.has(stanza.id) && alike(stanza));
			const sizes = new Map<string, number>();
			for (const stanza of others) sizes.set(stanza.kind, (sizes.get(stanza.kind) ?? 0) + 1);
			const largest = Math.max(0, ...sizes.values());
			const kind = [...sizes].find(([, count]) => count === largest)?.[0];
			for (const stanza of others) {
				if (largest < 2 || stanza.kind === kind) ticked.add(stanza.id);
			}
		}
		// A link joins whole.
		for (const id of [...ticked]) {
			for (const member of membersOf(byId.get(id)?.group)) ticked.add(member);
		}
	}
	return {
		found: listed.map((stanza) => ({
			stanza,
			ticked: ticked.has(stanza.id),
			sameKind: sameKind(stanza),
			alike: alike(stanza),
			requested: requested.has(stanza.id)
		})),
		home
	};
}

/** An untagged stanza that repeats a tagged one, which a link cannot reach until it has a tag. */
export interface UntaggedRepeat {
	/** Where its tag goes: the start of its first line in the projection. */
	at: number;
	/** One-based line of that first line. */
	line: number;
	/** The tagged stanza it repeats. */
	twin: LinkStanza;
	/** Worded exactly like it, whatever the spacing or case. */
	identical: boolean;
}

export interface UntaggedRepeats {
	repeats: UntaggedRepeat[];
	/** First lines of untagged stanzas that repeat each other and nothing tagged. */
	clusters: number[][];
}

function wording(body: string): string {
	return body.replace(/[^\S\n]+/gu, ' ').toLocaleLowerCase();
}

/**
 * Repeats a link cannot reach yet, because a stanza in them has no tag.
 *
 * An untagged stanza belongs to no section, so nothing compares or links it.
 * It is still found: beside the tagged stanza it repeats, with the tag that
 * would make it linkable, or with the other untagged stanzas it repeats.
 */
export function untaggedRepeats(
	document: ConversionDocument,
	projection: Projection,
	stanzas: readonly LinkStanza[] = linkStanzas(document, projection)
): UntaggedRepeats {
	const text = projection.text;
	const tagged = stanzas.filter((stanza) => !stanza.empty);
	const loose = stanzaOutline(text, taggedSections(document, projection)).flatMap((row) =>
		row.section || row.lineCount === 0
			? []
			: [{ at: row.from, line: row.line, body: lyricBody(text.slice(row.from, row.to)) }]
	);
	const similarity = (left: string, right: string): number =>
		wording(left) === wording(right)
			? 1
			: linkBodySimilarity(left, right, { maxTokens: MAX_LINK_DISCOVERY_TOKENS });
	const repeats: UntaggedRepeat[] = [];
	const alone: typeof loose = [];
	for (const stanza of loose) {
		let twin: LinkStanza | undefined;
		let best = 0;
		for (const candidate of tagged) {
			const score = similarity(candidate.body, stanza.body);
			// The first of equally good twins, so a repeat is named after the
			// earliest stanza it copies.
			if (score > best) {
				best = score;
				twin = candidate;
			}
		}
		if (twin && best >= MIN_LINK_SIMILARITY) {
			repeats.push({
				at: stanza.at,
				line: stanza.line,
				twin,
				identical: wording(twin.body) === wording(stanza.body)
			});
		} else alone.push(stanza);
	}
	const clusters: number[][] = [];
	const placed = new Set<number>();
	for (const [index, stanza] of alone.entries()) {
		if (placed.has(index)) continue;
		const cluster = [stanza.line];
		for (let other = index + 1; other < alone.length; other += 1) {
			if (placed.has(other)) continue;
			if (similarity(stanza.body, alone[other]!.body) < MIN_LINK_SIMILARITY) continue;
			placed.add(other);
			cluster.push(alone[other]!.line);
		}
		if (cluster.length > 1) clusters.push(cluster);
	}
	return { repeats, clusters };
}

/** The tagged stanza `range` sits in, when it is linked or has a copy it could be linked to. */
export function linkableSectionAt(
	document: ConversionDocument,
	projection: Projection,
	range: { from: number; to: number }
): string | undefined {
	const stanzas = linkStanzas(document, projection);
	// Up to its last lyric: the blank line after it, and the start of the next
	// section, are outside.
	const stanza = stanzas.find(
		(entry) => entry.from <= range.from && range.to <= entry.from + entry.text.trimEnd().length
	);
	if (!stanza) return undefined;
	return stanza.group !== undefined ||
		(discoverLink(stanzas, { id: stanza.id })?.found.length ?? 0) > 1
		? stanza.sectionId
		: undefined;
}
