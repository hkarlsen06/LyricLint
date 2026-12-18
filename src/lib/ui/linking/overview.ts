// Rules: docs/subsystems/section-links.md.
import { lineNumberAt } from '#lib/core/line-numbers.js';
import type { LanguagePack, ParsedDocument, SectionLink } from '#lib/core/types.js';
import { joinNames } from './names.js';
import {
	reviewFact,
	reviewModel,
	reviewState,
	type ReviewModel,
	type ReviewPlan,
	type ReviewSection
} from './review.js';

export interface OverviewMember {
	id: number;
	name: string;
	line: number;
}

/** One set of sections the overview names: a link, or a set that could be one. */
export interface OverviewRow {
	key: string;
	/** The section the review opens from. */
	headerFrom: number;
	members: OverviewMember[];
	/** `Chorus 1, 2 & 3`. */
	names: string;
	/** `3 choruses, 2 lines differ`: the one thing to know before opening it. */
	fact: string;
	/** Nothing differs, so nothing needs reading before it is linked. */
	identical: boolean;
	/** Unlinked copies of the same kind that could join this link. */
	addable?: { ids: number[]; names: string };
	/** Other sections that share some of these lyrics. Named, never preselected. */
	similar?: string;
	/** For a set that is identical: what one press of `Link` commits. */
	quick?: { plan: ReviewPlan; outcome: string };
}

export interface LinkingOverview {
	linked: OverviewRow[];
	available: OverviewRow[];
}

function members(sections: readonly ReviewSection[]): OverviewMember[] {
	return sections.map((section) => ({ id: section.id, name: section.name, line: section.line }));
}

function tickedSections(model: ReviewModel): ReviewSection[] {
	const ids = new Set(
		model.units.filter((unit) => model.initial.includes(unit.key)).flatMap((unit) => unit.ids)
	);
	return model.sections.filter((section) => ids.has(section.id));
}

/**
 * What Linking lists: every link, then every set of copies that could be one.
 *
 * Each row is the review that would open from it, summarised: the same sections
 * start ticked there and the same count of differing lines is found there, so
 * the overview cannot promise a different review from the one it opens. A set
 * is offered once however many of its sections discover it, and a section that
 * merely quotes a set is named beside it instead of being offered as a member.
 */
export function linkingOverview(
	parsed: ParsedDocument,
	pack: LanguagePack | undefined,
	links: readonly SectionLink[]
): LinkingOverview {
	const headers = parsed.sections.flatMap((section) =>
		section.header
			? [{ from: section.header.from, line: lineNumberAt(parsed.text, section.header.from) }]
			: []
	);
	const inLink = new Set<number>();
	const linked: OverviewRow[] = [];
	for (const link of links) {
		const group = headers.filter((header) => link.lines.includes(header.line));
		const first = group[0];
		if (!first || group.length < 2) continue;
		for (const header of group) inLink.add(header.from);
		const model = reviewModel(parsed, pack, links, { headerFrom: first.from, reach: false });
		if (!model) continue;
		const home = model.sections.filter((section) => model.home.includes(section.id));
		const fact = reviewFact(model, true);
		const outside = model.units.filter((unit) => !unit.home);
		const addable = outside.filter((unit) => unit.primary && !unit.elsewhere && !unit.unlike);
		const similar = outside.filter((unit) => !unit.primary || unit.elsewhere);
		linked.push({
			key: `linked:${home.map((section) => section.id).join(',')}`,
			headerFrom: first.from,
			members: members(home),
			names: joinNames(home.map((section) => section.name)),
			fact: fact.text,
			identical: fact.identical,
			addable:
				addable.length > 0
					? {
							ids: addable.flatMap((unit) => unit.ids),
							names: joinNames(addable.map((unit) => unit.label))
						}
					: undefined,
			similar: similar.length > 0 ? similar.map((unit) => unit.label).join(', ') : undefined
		});
	}
	linked.sort((left, right) => left.headerFrom - right.headerFrom);

	const available: OverviewRow[] = [];
	const covered = new Set<number>(linked.flatMap((row) => row.addable?.ids ?? []));
	const offer = (headerFrom: number, reach: boolean): void => {
		const model = reviewModel(parsed, pack, links, { headerFrom, reach });
		if (!model) return;
		const ticked = tickedSections(model);
		// A set that takes in a link is that link's `Add`, and a reached set that
		// overlaps one already listed is that set's `Also similar`.
		if (ticked.length < 2 || ticked.some((section) => inLink.has(section.id))) return;
		if (reach && ticked.some((section) => covered.has(section.id))) return;
		const key = ticked.map((section) => section.id).join(',');
		if (available.some((row) => row.key === key)) return;
		for (const section of ticked) covered.add(section.id);
		const fact = reviewFact(model, false);
		const state = reviewState(model, model.initial);
		const similar = model.units.filter(
			(unit) => !model.initial.includes(unit.key) && (!unit.primary || unit.elsewhere)
		);
		available.push({
			key,
			// The section whose review this row summarises, so pressing it opens
			// exactly the set it names.
			headerFrom,
			members: members(ticked),
			names: joinNames(ticked.map((section) => section.name)),
			fact: fact.text,
			identical: fact.identical,
			similar: similar.length > 0 ? similar.map((unit) => unit.label).join(', ') : undefined,
			quick:
				fact.identical && state.valid && !state.plan.edits
					? { plan: state.plan, outcome: state.outcome }
					: undefined
		});
	};
	for (const header of headers) {
		if (!inLink.has(header.from) && !covered.has(header.from)) offer(header.from, false);
	}
	// A section that is the only one of its kind (an intro repeated as the outro)
	// has no set of its own above, so it may reach for the sections it resembles.
	for (const header of headers) {
		if (!inLink.has(header.from) && !covered.has(header.from)) offer(header.from, true);
	}
	available.sort((left, right) => left.headerFrom - right.headerFrom);
	return { linked, available };
}

export { linkingSectionNames } from '#lib/editor/section-links.js';
