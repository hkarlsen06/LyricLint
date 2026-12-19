import { narrowEdit } from '#lib/performers/transform.js';
import { alignBodies } from '#lib/core/link-shape.js';
import { describeLinkDifferences } from '#lib/core/link-differences.js';
import type {
	LinkDifference,
	LinkUnification,
	SectionLinkChoice,
	TextEdit,
	TextRange
} from '#lib/core/types.js';
import { projectOffset } from './projection.js';
import { applyTextEdits, reconcileEdit } from './reconcile.js';
import { alignPassages, type PassageMember, type SharedPassage } from '#lib/core/link-passages.js';
import { extendPassages } from '#lib/core/link-passage-extension.js';
import { detachPassageRange, type PassageState } from '#lib/core/passage-targets.js';
import {
	allocateId,
	refuse,
	type ConversionDocument,
	type EngineResult,
	type LinkMember,
	type Projection,
	type ReconciledDocument
} from './model.js';
import { renderProfile } from './projection.js';
import { conversionLinkRanges, conversionSectionRanges } from './link-ranges.js';

/**
 * One answered link review. A position indexes the action's `sectionIds`, which
 * is how the review addresses the sections it listed.
 */
export interface LinkReviewPlan {
	/** The sections that are one link afterwards. Empty when none is formed or extended. */
	headers: readonly number[];
	unify?: readonly LinkUnification[];
	fills?: readonly { header: number; from: number }[];
	/** Members that leave their link, lyrics untouched. */
	unlink?: readonly number[];
}

export type LinkDecision =
	| { kind: 'linkSections'; sectionIds: string[] }
	| { kind: 'unlinkSection'; sectionId: string }
	| { kind: 'reviewLinkDifferences'; sectionIds: string[]; choice: SectionLinkChoice }
	| { kind: 'reviewLinks'; sectionIds: string[]; plan: LinkReviewPlan };

/** Retained section identity supplies comparison bounds, never hidden header parsing. */
export function conversionLinkDifferences(
	document: ConversionDocument,
	projection: Projection,
	sectionIds: readonly string[]
): LinkDifference[] {
	const ranges = conversionLinkRanges(document, projection);
	const members = sectionIds.flatMap((id, header) => {
		const range = ranges.get(id);
		if (!range) return [];
		const from = projectOffset(projection, range.from, 1);
		const end = projectOffset(projection, range.to, -1);
		const body = { from, to: from + projection.text.slice(from, end).trimEnd().length };
		return [{ header, body, holes: [] }];
	});
	const holes = alignBodies(
		members.map((member) => projection.text.slice(member.body.from, member.body.to))
	);
	return describeLinkDifferences(
		projection.text,
		members.map((member, index) => ({ ...member, holes: holes[index] ?? [] }))
	);
}

/**
 * The edits a review's line answers ask for, in this projection.
 *
 * Each answer names the differing words of one line per member, and each fill
 * names an empty member and the member whose lyrics it takes. Positions index
 * `sectionIds`. Anything outside a member's own stanza was read from another
 * projection, and nothing is applied.
 */
function answeredEdits(
	document: ConversionDocument,
	projection: Projection,
	ranges: ReadonlyMap<string, TextRange>,
	sectionIds: readonly string[],
	answers: Pick<LinkReviewPlan, 'unify' | 'fills'>
): EngineResult<{ changes: TextEdit[]; sectionFills: { sectionId: string; text: string }[] }> {
	const changes: TextEdit[] = [];
	const sectionFills: { sectionId: string; text: string }[] = [];
	const bodies = sectionIds.map((id) => {
		const range = ranges.get(id);
		return range
			? {
					from: projectOffset(projection, range.from, 1),
					to: projectOffset(projection, range.to, -1)
				}
			: undefined;
	});
	const cutsUnit = (edit: TextEdit): boolean =>
		projection.segments.some(
			(segment) =>
				segment.kind === 'transformed' &&
				((segment.from < edit.from && edit.from < segment.to) ||
					(segment.from < edit.to && edit.to < segment.to))
		);
	for (const answer of answers.unify ?? []) {
		for (const range of answer.ranges) {
			const body = bodies[range.header];
			if (!body || range.from > range.to || range.from < body.from || range.to > body.to)
				return refuse('stale-basis', 'These sections changed. Open the link review again.');
			if (projection.text.slice(range.from, range.to) === answer.text) continue;
			const narrow = { from: range.from, to: range.to, insert: answer.text };
			if (!cutsUnit(narrow)) {
				changes.push(narrow);
				continue;
			}
			// A rewritten unit is replaced with its line, never cut through.
			const start = projection.text.lastIndexOf('\n', range.from - 1) + 1;
			const stop = projection.text.indexOf('\n', range.to);
			const end = stop < 0 ? projection.text.length : stop;
			changes.push({
				from: start,
				to: end,
				insert:
					projection.text.slice(start, range.from) +
					answer.text +
					projection.text.slice(range.to, end)
			});
		}
	}
	for (const fill of answers.fills ?? []) {
		const sectionId = sectionIds[fill.header];
		const source = bodies[fill.from];
		const target = sectionId ? ranges.get(sectionId) : undefined;
		if (!sectionId || !source || !target)
			return refuse('stale-basis', 'These sections changed. Open the link review again.');
		if (document.content.slice(target.from, target.to).trim())
			return refuse('invalid-input', 'Only an empty section can receive this lyric copy.');
		const text = applyTextEdits(
			projection.text.slice(source.from, source.to),
			changes
				.filter((change) => source.from <= change.from && change.to <= source.to)
				.sort((a, b) => a.from - b.from)
				.map((change) => ({
					from: change.from - source.from,
					to: change.to - source.from,
					insert: change.insert
				}))
		).trim();
		if (!text) return refuse('invalid-input', 'An empty section cannot replace populated lyrics.');
		sectionFills.push({ sectionId, text });
	}
	return { ok: true, value: { changes, sectionFills } };
}

/** Explicit membership changes discover correspondence once; rendering never calls the aligner. */
export function resolveLinkDecision(
	document: ConversionDocument,
	projection: Projection,
	action: LinkDecision
): EngineResult<ReconciledDocument> {
	const current = renderProfile(document, projection.profile);
	if (!current.ok) return current;
	if (current.value.text !== projection.text)
		return refuse('stale-basis', 'The lyrics changed. Review the current sections before linking.');
	// A link reaches a section's own stanza. What the section owns beyond it (an
	// untagged stanza) is never compared, filled over or aligned.
	const ranges = conversionLinkRanges(document, projection);
	if (action.kind === 'reviewLinks') {
		const ids = action.sectionIds;
		const { plan } = action;
		const positions = [...plan.headers, ...(plan.unlink ?? [])];
		if (
			new Set(ids).size !== ids.length ||
			ids.some((id) => !ranges.has(id)) ||
			positions.some((position) => !Number.isSafeInteger(position) || ids[position] === undefined)
		)
			return refuse('stale-basis', 'These sections changed. Open the link review again.');
		const answered = answeredEdits(document, projection, ranges, ids, plan);
		if (!answered.ok) return answered;
		// Wording first, while no new connection can carry it anywhere: a section
		// that joins afterwards is aligned on the lyrics it ends up with.
		let state: ReconciledDocument = { document, projection: current.value, changes: [] };
		if (answered.value.changes.length || answered.value.sectionFills.length) {
			const edited = reconcileEdit(document, projection, {
				changes: answered.value.changes.sort((a, b) => a.from - b.from),
				sectionFills: answered.value.sectionFills,
				mirror: false
			});
			if (!edited.ok) return edited;
			state = edited.value;
		}
		const changes = state.changes;
		const linkedTogether = (document: ConversionDocument, members: readonly string[]) =>
			document.links.some((link) => members.every((id) => link.sectionIds.includes(id)));
		for (const position of plan.unlink ?? []) {
			const sectionId = ids[position]!;
			// The last member of a link that was just taken apart has already left it.
			if (!linkedTogether(state.document, [sectionId])) continue;
			const left = resolveLinkDecision(state.document, state.projection, {
				kind: 'unlinkSection',
				sectionId
			});
			if (!left.ok) return left;
			state = left.value;
		}
		const members = plan.headers.map((position) => ids[position]!);
		if (members.length > 1 && !linkedTogether(state.document, members)) {
			const joined = resolveLinkDecision(state.document, state.projection, {
				kind: 'linkSections',
				sectionIds: members
			});
			if (!joined.ok) return joined;
			state = joined.value;
		}
		return { ok: true, value: { ...state, changes } };
	}
	if (action.kind === 'reviewLinkDifferences') {
		const group = document.links.find(
			(link) =>
				link.sectionIds.length === action.sectionIds.length &&
				link.sectionIds.every((id, index) => id === action.sectionIds[index])
		);
		if (
			!group ||
			action.choice.headers.length !== group.sectionIds.length ||
			action.choice.headers.some((header, index) => header !== index)
		)
			return refuse('stale-basis', 'This linked group changed. Open Manage again.');
		const differences = conversionLinkDifferences(document, projection, group.sectionIds);
		const answered = answeredEdits(document, projection, ranges, group.sectionIds, action.choice);
		if (!answered.ok) return answered;
		const { changes, sectionFills } = answered.value;
		for (const difference of differences) {
			if (action.choice.keepDifferent?.[difference.index] !== false) continue;
			const winner = action.choice.replaceFromByDifference?.[difference.index];
			const source = difference.wordings.find((wording) => wording.headerFrom === winner);
			if (!source) return refuse('invalid-input', 'Choose a current wording for each correction.');
			// An empty section cannot erase a populated performance.
			const range = ranges.get(group.sectionIds[source.headerFrom]);
			if (!range || !document.content.slice(range.from, range.to).trim())
				return refuse('invalid-input', 'An empty section cannot replace populated lyrics.');
			for (const wording of difference.wordings) {
				if (wording.text === source.text) continue;
				const sectionId = group.sectionIds[wording.headerFrom];
				const target = ranges.get(sectionId)!;
				if (!document.content.slice(target.from, target.to).trim()) {
					sectionFills.push({ sectionId, text: source.text });
					continue;
				}
				const full = {
					from: wording.from,
					to: wording.from + wording.text.length,
					insert: source.text
				};
				const narrow = narrowEdit(wording.from, wording.text, source.text);
				const cutsUnit = projection.segments.some(
					(segment) =>
						segment.kind === 'transformed' &&
						((segment.from < narrow.from && narrow.from < segment.to) ||
							(segment.from < narrow.to && narrow.to < segment.to))
				);
				changes.push(cutsUnit ? full : narrow);
			}
		}
		return reconcileEdit(document, projection, {
			changes: changes.sort((a, b) => a.from - b.from),
			sectionFills,
			mirror: false
		});
	}
	const byId = new Map(document.sections.map((section, index) => [section.id, index]));
	const owned = conversionSectionRanges(document);
	const next = { ...document };
	if (action.kind === 'unlinkSection') {
		if (
			!byId.has(action.sectionId) ||
			!document.links.some((link) => link.sectionIds.includes(action.sectionId))
		)
			return refuse('invalid-input', 'This section is no longer part of a linked group.');
		next.links = next.links.flatMap((link) => {
			if (!link.sectionIds.includes(action.sectionId)) return [link];
			const sectionIds = link.sectionIds.filter((id) => id !== action.sectionId);
			if (sectionIds.length < 2) return [];
			return [
				{
					...link,
					sectionIds,
					passages: (link.passages ?? []).flatMap((passage) => {
						const members = passage.members.filter(
							(member) => member.sectionId !== action.sectionId
						);
						return members.length >= 2 ? [{ members }] : [];
					}),
					detached: link.detached?.filter((member) => member.sectionId !== action.sectionId)
				}
			];
		});
	} else {
		if (
			action.sectionIds.length < 2 ||
			new Set(action.sectionIds).size !== action.sectionIds.length ||
			action.sectionIds.some((id) => !byId.has(id))
		)
			return refuse('invalid-input', 'Choose at least two distinct current sections to link.');
		const selected = new Set(action.sectionIds);
		// Selecting any existing member adds the whole group; no unselected peer loses intent.
		let size = -1;
		while (size !== selected.size) {
			size = selected.size;
			for (const link of document.links)
				if (link.sectionIds.some((id) => selected.has(id)))
					for (const id of link.sectionIds) selected.add(id);
		}
		const sectionIds = document.sections
			.filter((section) => selected.has(section.id))
			.map((section) => section.id);
		const old = document.links.filter((link) => link.sectionIds.some((id) => selected.has(id)));
		const numeric = (member: LinkMember): PassageMember => ({
			header: byId.get(member.sectionId)!,
			from: member.from,
			to: member.to
		});
		const stable = (member: PassageMember): LinkMember => ({
			sectionId: document.sections[member.header]!.id,
			from: member.from,
			to: member.to
		});
		const seeds: SharedPassage[] = old.flatMap((link) =>
			(link.passages ?? []).map((passage) => ({ members: passage.members.map(numeric) }))
		);
		const detached = old.flatMap((link) => (link.detached ?? []).map(numeric));
		let candidates: PassageState = {
			passages: alignPassages(
				sectionIds.map((id) => {
					const range = ranges.get(id)!;
					return {
						header: byId.get(id)!,
						from: range.from,
						text: document.content.slice(range.from, range.to)
					};
				})
			),
			detached: []
		};
		for (const member of detached) candidates = detachPassageRange(candidates, member);
		// Older records without passages carry exclusions directly in holes. They cannot reconnect.
		for (const link of old.filter((entry) => entry.passages === undefined)) {
			for (const id of link.sectionIds) {
				const range = ranges.get(id)!;
				for (const hole of link.holes) {
					const from = Math.max(range.from, hole.from);
					const to = Math.min(range.to, hole.to);
					if (from <= to)
						candidates = detachPassageRange(candidates, { header: byId.get(id)!, from, to });
				}
			}
		}
		const passages = extendPassages(
			seeds,
			candidates.passages,
			old.map((link) => link.sectionIds.map((id) => byId.get(id)!)),
			detached
		);
		next.links = [
			...next.links.filter((link) => !link.sectionIds.some((id) => selected.has(id))),
			{
				id: old[0]?.id ?? allocateId(next, 'link'),
				sectionIds,
				// Old readers see local bodies instead of interpreting missing passages as full sharing.
				// They cover everything the section owns, so such a reader shares nothing.
				holes: sectionIds.map((id) => ({ ...owned.get(id)! })),
				passages: passages.map((passage) => ({ members: passage.members.map(stable) })),
				detached: detached.map(stable)
			}
		];
	}
	const rendered = renderProfile(next, projection.profile);
	return rendered.ok
		? { ok: true, value: { document: next, projection: rendered.value, changes: [] } }
		: rendered;
}
