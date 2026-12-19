// Rules: docs/subsystems/section-links.md.
import {
	discoverLink,
	repeatsAsKind,
	type LinkDiscoveryRequest,
	type LinkStanza
} from '#lib/conversion/link-discovery.js';
import { joinNames } from './names.js';
import { overviewOf, type LinkingOverview } from './overview.js';
import type { ReviewModel, ReviewUnit } from './review.js';

/**
 * The link review and the Linking overview of a Musixmatch draft.
 *
 * Both are the shapes a Genius draft produces, built from tagged stanzas
 * instead of headers, so one dialog and one panel draw either. A section is
 * addressed by its position among the document's sections, which is what the
 * `reviewLinks` decision takes back.
 */

/** The review a tagged stanza opens, ticked as `discoverLink` includes them. */
export function stanzaReviewModel(
	stanzas: readonly LinkStanza[],
	request: LinkDiscoveryRequest
): ReviewModel | undefined {
	const discovery = discoverLink(stanzas, request);
	const opened = stanzas.find((stanza) => stanza.id === request.id);
	if (!discovery || !opened) return undefined;
	const sections = discovery.found.map((entry) => entry.stanza);
	const flags = new Map(discovery.found.map((entry) => [entry.stanza.id, entry]));
	const units: ReviewUnit[] = [];
	const seen = new Set<number>();
	for (const entry of discovery.found) {
		const { stanza } = entry;
		if (seen.has(stanza.id)) continue;
		// A link the review is not managing joins whole or stays as it is.
		const elsewhere = stanza.group !== undefined && stanza.group !== opened.group;
		const members = elsewhere
			? sections.filter((candidate) => candidate.group === stanza.group)
			: [stanza];
		for (const member of members) seen.add(member.id);
		units.push({
			key: members.map((member) => member.id).join(','),
			ids: members.map((member) => member.id),
			label: joinNames(members.map((member) => member.name)),
			line: stanza.line,
			primary:
				members.some((member) => {
					const flag = flags.get(member.id);
					return flag?.ticked || flag?.requested;
				}) || entry.sameKind,
			home: stanza.group !== undefined && stanza.group === opened.group,
			elsewhere,
			empty: members.every((member) => member.empty),
			unlike: !elsewhere && entry.sameKind && !entry.requested && !entry.alike
		});
	}
	return {
		sections,
		units,
		initial: units
			.filter((unit) => unit.ids.every((id) => flags.get(id)?.ticked))
			.map((unit) => unit.key),
		home: discovery.home,
		locked: false
	};
}

/** What Linking lists for a Musixmatch draft: every link, then every set that could be one. */
export function stanzaOverview(stanzas: readonly LinkStanza[]): LinkingOverview {
	const groups = new Map<number, number[]>();
	for (const stanza of stanzas) {
		if (stanza.group === undefined) continue;
		groups.set(stanza.group, [...(groups.get(stanza.group) ?? []), stanza.id]);
	}
	return overviewOf(
		stanzas.map((stanza) => stanza.id),
		[...groups.values()],
		(id, reach) => stanzaReviewModel(stanzas, { id, reach })
	);
}

/** One repeat Review points at, with the review its action opens. */
export interface LinkSuggestion {
	key: string;
	/** The section the review opens from, and any that start added to its link. */
	sectionId: string;
	add?: string[];
	message: string;
}

/**
 * The repeats Review suggests linking: a part a song repeats (chorus,
 * pre-chorus, hook) whose copies are not one link yet. An intro quoted by the
 * outro stays an offer in Linking and is not raised here, as in a Genius draft.
 */
export function linkSuggestions(
	stanzas: readonly LinkStanza[],
	overview: LinkingOverview = stanzaOverview(stanzas)
): LinkSuggestion[] {
	const byId = new Map(stanzas.map((stanza) => [stanza.id, stanza]));
	const repeating = (ids: readonly number[]): boolean =>
		ids.every((id) => repeatsAsKind(byId.get(id)?.kind ?? ''));
	const found: LinkSuggestion[] = [];
	for (const row of overview.available) {
		const opened = byId.get(row.headerFrom);
		if (!opened || !repeating(row.members.map((member) => member.id))) continue;
		found.push({
			key: `link:${row.key}`,
			sectionId: opened.sectionId,
			message: `${row.names} are not linked (${row.fact}). Link these repeats so one correction reaches them all.`
		});
	}
	for (const row of overview.linked) {
		const opened = byId.get(row.headerFrom);
		if (!opened || !row.addable || !repeating(row.addable.ids)) continue;
		found.push({
			key: `add:${row.key}:${row.addable.ids.join(',')}`,
			sectionId: opened.sectionId,
			add: row.addable.ids.flatMap((id) => byId.get(id)?.sectionId ?? []),
			message: `${row.addable.names} ${row.addable.ids.length === 1 ? 'repeats' : 'repeat'} ${row.names} and ${row.addable.ids.length === 1 ? 'is' : 'are'} not in their link. Add ${row.addable.ids.length === 1 ? 'it' : 'them'} so one correction reaches every copy.`
		});
	}
	return found;
}
