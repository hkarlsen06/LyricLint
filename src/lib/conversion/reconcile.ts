import { scanPhysicalLines } from '#lib/core/parser.js';
import { retainProjectionUnits } from './projection-units.js';
import {
	applyPassageTransfer,
	mapPassageState,
	passageTargets,
	type PassageState
} from '#lib/core/passage-targets.js';
import type { PassageMember } from '#lib/core/link-passages.js';
import type { TextEdit, TextRange } from '#lib/core/types.js';
import { importDocument } from './import.js';
import {
	allocateId,
	CONVERSION_LIMITS,
	refuse,
	type CommittedEdit,
	type ContentOwner,
	type ContentLine,
	type ConversionDocument,
	type ConversionDecision,
	type EngineResult,
	type LinkRecord,
	type Projection,
	type ReconciledDocument
} from './model.js';
import {
	canRenderSection,
	retainSectionPlacement,
	sectionContainsWrapper
} from './section-placement.js';
import { contentOffset, projectOffset, renderProfile } from './projection.js';
import { conversionLinkRanges, conversionSectionRanges } from './link-ranges.js';

export function applyTextEdits(text: string, edits: readonly TextEdit[]): string {
	const parts: string[] = [];
	let cursor = 0;
	for (const edit of edits) {
		parts.push(text.slice(cursor, edit.from), edit.insert);
		cursor = edit.to;
	}
	parts.push(text.slice(cursor));
	return parts.join('');
}

/** Same UTF-16 boundary affinities as editor changes, without an editor dependency. */
export function mapEditPosition(
	at: number,
	edits: readonly TextEdit[],
	affinity: -1 | 1 = 1
): number {
	let delta = 0;
	for (const edit of edits) {
		if (at < edit.from) break;
		if (at > edit.to || (at === edit.to && edit.from !== edit.to)) {
			delta += edit.insert.length - (edit.to - edit.from);
			continue;
		}
		if (at === edit.from && edit.from !== edit.to) return edit.from + delta;
		return edit.from + delta + (affinity < 0 ? 0 : edit.insert.length);
	}
	return at + delta;
}

function validEdits(text: string, edits: readonly TextEdit[]): boolean {
	let previousTo = -1;
	let previousFrom = -1;
	return edits.every((edit) => {
		const valid =
			Number.isSafeInteger(edit.from) &&
			Number.isSafeInteger(edit.to) &&
			edit.from >= 0 &&
			edit.from <= edit.to &&
			edit.to <= text.length &&
			typeof edit.insert === 'string' &&
			edit.from >= previousTo &&
			edit.from !== previousFrom;
		previousFrom = edit.from;
		previousTo = edit.to;
		return valid;
	});
}

function overlaps(range: TextRange, edit: TextEdit): boolean {
	return edit.from === edit.to
		? range.from < edit.from && edit.from < range.to
		: range.from < edit.to && edit.from < range.to;
}

function retainedWrappers(
	document: ConversionDocument,
	content: string,
	changes: readonly TextEdit[],
	map: (at: number, affinity: -1 | 1) => number
): ConversionDocument['wrappers'] {
	const mapped = document.wrappers.flatMap((wrapper) => {
		const deleted = changes.some(
			(change) =>
				change.from <= wrapper.from &&
				wrapper.to <= change.to &&
				change.from !== change.to &&
				(change.insert.length === 0 || change.from < wrapper.from || change.to > wrapper.to)
		);
		if (deleted) return [];
		const before = {
			...wrapper,
			from: map(wrapper.from, 1),
			to: map(wrapper.to, wrapper.from === wrapper.to ? 1 : -1)
		};
		if (before.from > before.to) return [];
		let { from, to } = before;
		if (wrapper.kind === 'annotation') {
			// A clipped annotation keeps surviving words, while their separator stays plain.
			if (changes.some((change) => change.from <= wrapper.from && wrapper.from < change.to))
				while (from < to && /\s/u.test(content[from]!)) from++;
			if (changes.some((change) => change.from < wrapper.to && wrapper.to <= change.to))
				while (from < to && /\s/u.test(content[to - 1]!)) to--;
		}
		return [{ before, after: { ...before, from, to } }];
	});
	const trimmed = mapped.filter(
		({ before, after }) => before.from !== after.from || before.to !== after.to
	);
	return mapped.flatMap(({ before, after }) => {
		// Nested syntax follows a trimmed parent, so moving its delimiter cannot cross a child.
		for (const parent of trimmed) {
			if (
				(parent.before.from < before.from ||
					(parent.before.from === before.from && parent.before.openOrder <= before.openOrder)) &&
				(before.to < parent.before.to ||
					(before.to === parent.before.to && before.closeOrder <= parent.before.closeOrder))
			) {
				after = {
					...after,
					from: Math.min(parent.after.to, Math.max(after.from, parent.after.from)),
					to: Math.max(parent.after.from, Math.min(after.to, parent.after.to))
				};
			}
		}
		return after.from < after.to || (before.from === before.to && after.from === after.to)
			? [after]
			: [];
	});
}

export function updateEmptySections(document: ConversionDocument): void {
	document.sections = document.sections.map((section, index) => ({
		...section,
		explicitEmpty:
			document.content
				.slice(
					section.literalHeaderRange?.to ?? section.at,
					document.sections[index + 1]?.at ?? document.content.length
				)
				.trim().length === 0
	}));
}

/** Each record's visible extent, from its first segment to its last. */
function projectedRanges(projection: Projection): Map<string, TextRange> {
	const ranges = new Map<string, TextRange>();
	for (const { recordId, from, to } of projection.segments) {
		if (recordId === undefined) continue;
		const range = ranges.get(recordId);
		if (range) range.to = to;
		else ranges.set(recordId, { from, to });
	}
	return ranges;
}

function sharedChanges(projection: Projection, changes: readonly TextEdit[]): TextEdit[] {
	// Editing part of an existing spelling materializes its whole unit. Combine
	// multiple edits to that same unit before applying the exact visible changes.
	const groups: { from: number; to: number; edits: TextEdit[] }[] = [];
	for (const edit of changes) {
		let from = edit.from;
		let to = edit.to;
		for (const segment of projection.segments)
			if (segment.kind === 'transformed' && overlaps(segment, edit)) {
				from = Math.min(from, segment.from);
				to = Math.max(to, segment.to);
			}
		const previous = groups.at(-1);
		if (previous && from < previous.to) {
			previous.to = Math.max(previous.to, to);
			previous.edits.push(edit);
		} else groups.push({ from, to, edits: [edit] });
	}
	return groups.map((group) => ({
		from: Math.min(
			contentOffset(projection, group.from, -1),
			...projection.hidden
				.filter(
					(entry) => entry.contentTo !== undefined && group.from <= entry.at && entry.at <= group.to
				)
				.map((entry) => entry.contentAt)
		),
		to: Math.max(
			contentOffset(projection, group.to, 1),
			...projection.hidden
				.filter(
					(entry) => entry.contentTo !== undefined && group.from <= entry.at && entry.at <= group.to
				)
				.map((entry) => entry.contentTo!)
		),
		insert: applyTextEdits(
			projection.text.slice(group.from, group.to),
			group.edits.map((edit) => ({
				from: edit.from - group.from,
				to: edit.to - group.from,
				insert: edit.insert
			}))
		)
	}));
}

function passageState(link: LinkRecord, sectionTokens: Map<string, number>): PassageState {
	const member = (entry: { sectionId: string; from: number; to: number }) => ({
		from: entry.from,
		to: entry.to,
		header: sectionTokens.get(entry.sectionId)!
	});
	return {
		passages: (link.passages ?? []).map((passage) => ({ members: passage.members.map(member) })),
		detached: (link.detached ?? []).map(member)
	};
}

interface MirrorPlan {
	changes: TextEdit[];
	transfers: { linkId: string; members: PassageMember[] }[];
}

/**
 * The mirror's reading of one document: which section a change is made in and
 * the copies it may be written to. `expandMirrors` plans a committed edit with
 * it and `linkedReachReader` answers the editor's scope readout with it, so the
 * readout cannot name a copy the next key will not change.
 */
function mirrorPlanner(document: ConversionDocument, projection: Projection) {
	const tokens = new Map(document.sections.map((section, index) => [section.id, -index - 1]));
	// A link reaches each section's own stanza. An edit in an untagged stanza
	// that follows it belongs to no link, whatever an older record stored there.
	const reach = document.links.length ? conversionLinkRanges(document, projection) : undefined;
	const owned = reach && conversionSectionRanges(document);
	const outside = (sectionId: string, range: TextRange): boolean =>
		range.to > (reach?.get(sectionId)?.to ?? Infinity);
	/**
	 * A line break with no words, at the end of a stanza an untagged one follows.
	 * The stanza does not grow over it, so the line it opens is outside the link:
	 * what is typed there, and the key that takes the break back, stay in one
	 * section. The break stays with them, in the section it is typed in and in
	 * any copy it would be written to. A break that comes with words is the
	 * stanza growing, and mirrors.
	 */
	const opensLine = (sectionId: string, change: TextRange, insert: string): boolean => {
		const to = reach?.get(sectionId)?.to;
		return (
			change.from === to &&
			change.to === to &&
			to < owned!.get(sectionId)!.to &&
			insert.includes('\n') &&
			!insert.trim()
		);
	};
	const sectionAt = (at: number) => document.sections.findLast((entry) => entry.at <= at);
	/** The section a change is made in, when a link could reach it there. */
	const sectionOf = (change: TextRange, insert = '') => {
		const section = sectionAt(change.from);
		const nextSection = section
			? document.sections[document.sections.indexOf(section) + 1]
			: undefined;
		return !section ||
			(nextSection && change.to > nextSection.at) ||
			outside(section.id, change) ||
			opensLine(section.id, change, insert)
			? undefined
			: section;
	};
	/**
	 * The section whose stanza a caret stands directly under, on the line a
	 * break at the stanza's end opens. That line is past the link's reach, so
	 * the mirror leaves a key typed there where it is.
	 */
	const sectionAbove = (change: TextRange) => {
		const section = change.from === change.to ? sectionAt(change.from) : undefined;
		const to = section && reach?.get(section.id)?.to;
		return to !== undefined && to < change.from && document.content.slice(to, change.from) === '\n'
			? section
			: undefined;
	};
	const states = new Map<LinkRecord, PassageState>();
	const stateOf = (link: LinkRecord): PassageState => {
		let state = states.get(link);
		if (!state) states.set(link, (state = passageState(link, tokens)));
		return state;
	};
	/** Per link the section is in: the change as that section's member, and the copies it reaches. */
	const targetsOf = (sectionId: string, change: TextRange, insert = '') => {
		const header = tokens.get(sectionId)!;
		const mirrored: { linkId: string; source: PassageMember; targets: PassageMember[] }[] = [];
		for (const link of document.links) {
			if (!link.sectionIds.includes(sectionId)) continue;
			const targets = passageTargets(stateOf(link), document.content, header, change);
			if (!targets.length) continue;
			mirrored.push({
				linkId: link.id,
				source: { header, from: change.from, to: change.to },
				targets: targets.filter(
					(target) =>
						!outside(document.sections[-target.header - 1]!.id, target) &&
						!opensLine(document.sections[-target.header - 1]!.id, target, insert) &&
						// A peer's alternate wording is indivisible. Interior shared offsets
						// cannot identify characters in its visible spelling.
						!projection.segments.some(
							(segment) =>
								segment.kind === 'transformed' &&
								((segment.contentFrom < target.from && target.from < segment.contentTo) ||
									(segment.contentFrom < target.to && target.to < segment.contentTo))
						) &&
						!projection.hidden.some(
							(entry) =>
								entry.contentTo !== undefined &&
								((entry.contentAt < target.from && target.from < entry.contentTo) ||
									(entry.contentAt < target.to && target.to < entry.contentTo))
						)
				)
			});
		}
		return mirrored;
	};
	return { sectionOf, sectionAbove, targetsOf };
}

function expandMirrors(
	document: ConversionDocument,
	projection: Projection,
	changes: TextEdit[],
	onlySectionId?: string
): EngineResult<MirrorPlan> {
	const planner = mirrorPlanner(document, projection);
	const added: TextEdit[] = [...changes];
	const transfers: MirrorPlan['transfers'] = [];
	for (const change of changes) {
		const section = planner.sectionOf(change, change.insert);
		if (!section || section.id === onlySectionId) continue;
		for (const { linkId, source, targets } of planner.targetsOf(
			section.id,
			change,
			change.insert
		)) {
			const recipients: PassageMember[] = [source];
			for (const target of targets) {
				const identical = added.find(
					(entry) =>
						entry.from === target.from && entry.to === target.to && entry.insert === change.insert
				);
				if (
					!identical &&
					added.some(
						(entry) =>
							(entry.from < target.to && target.from < entry.to) || entry.from === target.from
					)
				)
					return refuse('invalid-input', 'Linked edits overlap with another committed change.');
				if (!identical) added.push({ from: target.from, to: target.to, insert: change.insert });
				recipients.push(target);
			}
			transfers.push({ linkId, members: recipients });
		}
	}
	added.sort((a, b) => a.from - b.from || a.to - b.to);
	return { ok: true, value: { changes: added, transfers } };
}

/** Where one change to a linked section lands. */
export interface LinkedReach {
	/** The linked section the change is made in. */
	sectionId: string;
	/** The other sections the mirror writes it to, in document order. */
	recipients: string[];
}

/**
 * Reads the mirror's plan for a Musixmatch projection without editing it.
 *
 * The answer for a range is the one `reconcileEdit` acts on when that range is
 * typed over, deleted or (where it is empty) typed into, with no section edited
 * alone: the same widening to a rewritten unit, the same section, the same
 * recipients. A range no link reaches has no answer, with one exception: a
 * caret on the line a break opens directly under a linked stanza is answered
 * for that stanza's section with no recipients, because the mirror leaves that
 * line to the section it is typed in.
 */
export function linkedReachReader(
	document: ConversionDocument,
	projection: Projection
): (range: TextRange) => LinkedReach | undefined {
	if (!document.links.length || projection.profile !== 'musixmatch') return () => undefined;
	const planner = mirrorPlanner(document, projection);
	const order = new Map(document.sections.map((section, index) => [section.id, index]));
	return (range) => {
		const [change] = sharedChanges(projection, [{ from: range.from, to: range.to, insert: '' }]);
		const linked = (sectionId: string) =>
			document.links.some((link) => link.sectionIds.includes(sectionId));
		const section = change && planner.sectionOf(change);
		if (!section) {
			const above = change && planner.sectionAbove(change);
			return above && linked(above.id) ? { sectionId: above.id, recipients: [] } : undefined;
		}
		if (!linked(section.id)) return undefined;
		const recipients = new Set<string>();
		for (const { targets } of planner.targetsOf(section.id, change))
			for (const target of targets) recipients.add(document.sections[-target.header - 1]!.id);
		return {
			sectionId: section.id,
			recipients: [...recipients].sort((left, right) => order.get(left)! - order.get(right)!)
		};
	};
}

/** First surviving old code unit owns a split; a complete in-place rewrite keeps its line. */
function survivingPoint(
	range: TextRange,
	changes: readonly TextEdit[],
	before: string
): number | undefined {
	let at = range.from;
	for (const change of changes) {
		if (change.to <= at || change.from >= range.to) continue;
		if (change.from > at) return at;
		at = change.to;
		if (at >= range.to) break;
	}
	if (at < range.to || range.from === range.to) return at;
	const touching = changes.filter((change) => overlaps(range, change));
	if (touching.length === 1) {
		const change = touching[0]!;
		if (
			change.insert.length > 0 &&
			(before.slice(change.from, change.to).match(/\n/gu)?.length ?? 0) ===
				(change.insert.match(/\n/gu)?.length ?? 0)
		)
			return range.from;
	}
	return undefined;
}

function retainLinesAndOwners(
	before: ConversionDocument,
	after: ConversionDocument,
	map: (at: number, affinity: -1 | 1) => number,
	sharedEdits: readonly TextEdit[],
	profile: Projection['profile']
): void {
	const physical = scanPhysicalLines(after.content);
	const lineCandidates = before.lines.flatMap((line) => {
		const point = survivingPoint(line, sharedEdits, before.content);
		return point === undefined ? [] : [{ line, at: map(point, 1) }];
	});
	const ownerCandidates = before.owners.flatMap((owner) => {
		const point = survivingPoint(
			{
				from: owner.from,
				to: owner.to > owner.from && before.content[owner.to - 1] === '\n' ? owner.to - 1 : owner.to
			},
			sharedEdits,
			before.content
		);
		return point === undefined ? [] : [{ owner, at: map(point, 1) }];
	});
	let lineIndex = 0;
	after.lines = physical.map((line) => {
		while (lineIndex < lineCandidates.length && lineCandidates[lineIndex]!.at < line.from)
			lineIndex++;
		const candidates: typeof lineCandidates = [];
		while (lineIndex < lineCandidates.length && lineCandidates[lineIndex]!.at <= line.to)
			candidates.push(lineCandidates[lineIndex++]!);
		const retained = candidates[0]?.line;
		const times = candidates.flatMap(({ line }) => (line.time === undefined ? [] : [line.time]));
		const result: ContentLine = {
			id: retained?.id ?? allocateId(after, 'line'),
			from: line.from,
			to: line.to
		};
		if (times.length) result.time = Math.min(...times);
		return result;
	});
	let ownerIndex = 0;
	after.owners = physical.map((line): ContentOwner => {
		while (ownerIndex < ownerCandidates.length && ownerCandidates[ownerIndex]!.at < line.from)
			ownerIndex++;
		const retained =
			ownerCandidates[ownerIndex]?.at <= line.to ? ownerCandidates[ownerIndex]!.owner : undefined;
		while (ownerIndex < ownerCandidates.length && ownerCandidates[ownerIndex]!.at <= line.to)
			ownerIndex++;
		const to = line.lineEndingRange.to;
		const inherited =
			retained ??
			before.owners.find((owner) => map(owner.from, 1) < to && line.from < map(owner.to, -1));
		return {
			id: retained?.id ?? allocateId(after, 'owner'),
			from: line.from,
			to,
			revision: retained
				? retained.revision +
					Number(
						before.content.slice(retained.from, retained.to) !== after.content.slice(line.from, to)
					)
				: 0,
			authoredProfile: inherited?.authoredProfile ?? profile
		};
	});
}

function retainOtherRecords(
	before: ConversionDocument,
	after: ConversionDocument,
	map: (at: number, affinity: -1 | 1) => number,
	changes: readonly TextEdit[],
	transfers: MirrorPlan['transfers'],
	mapEmpty?: (member: PassageMember) => PassageMember
): void {
	const owners = new Map(after.owners.map((owner) => [owner.id, owner]));
	after.forms = before.forms.flatMap((form) => {
		if (changes.some((change) => overlaps(form, change))) return [];
		const from = map(form.from, 1);
		const to = map(form.to, -1);
		const owner = after.owners.find((entry) => entry.from <= from && to <= entry.to);
		return owner ? [{ ...form, from, to, ownerId: owner.id, ownerRevision: owner.revision }] : [];
	});
	const changedSources: ContentOwner[] = [];
	let ownerIndex = 0;
	for (const previous of before.owners) {
		const from = map(previous.from, 1),
			to = map(previous.to, -1);
		if (from >= to) continue;
		while (ownerIndex < after.owners.length && after.owners[ownerIndex]!.to <= from) ownerIndex++;
		for (
			let index = ownerIndex;
			index < after.owners.length && after.owners[index]!.from < to;
			index++
		) {
			if (after.owners[index]!.authoredProfile !== previous.authoredProfile) {
				changedSources.push(previous);
				break;
			}
		}
	}
	if (changedSources.length) {
		// Joining differently authored lines must retain each surviving source's
		// exceptions. One physical owner survives the join; precise local forms carry
		// the other source's spelling without changing unrelated policy eligibility.
		for (const profile of ['genius', 'musixmatch'] as const) {
			const projection = renderProfile(before, profile);
			if (!projection.ok) continue;
			const units = [
				...projection.value.segments
					.filter((segment) => segment.kind === 'transformed')
					.map((segment) => ({
						from: segment.contentFrom,
						to: segment.contentTo,
						text: projection.value.text.slice(segment.from, segment.to)
					})),
				...projection.value.hidden
					.filter((entry) => entry.contentTo !== undefined)
					.map((entry) => ({ from: entry.contentAt, to: entry.contentTo!, text: '' }))
			];
			for (const unit of units) {
				if (changes.some((change) => overlaps(unit, change))) continue;
				const old = before.owners.find((owner) => owner.from <= unit.from && unit.to <= owner.to);
				const from = map(unit.from, 1),
					to = map(unit.to, -1);
				const owner = after.owners.find((entry) => entry.from <= from && to <= entry.to);
				if (
					!old ||
					!owner ||
					old.authoredProfile === owner.authoredProfile ||
					from >= to ||
					after.forms.some((form) => form.profile === profile && form.from < to && from < form.to)
				)
					continue;
				after.forms.push({
					id: allocateId(after, 'form'),
					from,
					to,
					text: unit.text,
					profile,
					ownerId: owner.id,
					ownerRevision: owner.revision
				});
			}
		}
		for (const previous of changedSources) {
			const surviving: TextRange[] = [];
			let cursor = previous.from;
			for (const edit of changes) {
				if (edit.to < cursor || previous.to <= edit.from) continue;
				if (cursor < edit.from)
					surviving.push({ from: cursor, to: Math.min(edit.from, previous.to) });
				cursor = Math.max(cursor, edit.to);
			}
			if (cursor < previous.to) surviving.push({ from: cursor, to: previous.to });
			for (const span of surviving) {
				const start = map(span.from, 1),
					end = map(span.to, -1);
				for (const owner of after.owners) {
					const from = Math.max(start, owner.from),
						to = Math.min(end, owner.to);
					if (from >= to || previous.authoredProfile === owner.authoredProfile) continue;
					const boundaries = new Set([from, to]);
					for (const range of [
						...after.forms,
						...after.wrappers,
						...after.voices,
						...after.languageRanges
					])
						for (const at of [range.from, range.to]) if (from < at && at < to) boundaries.add(at);
					for (const section of after.sections)
						if (from < section.at && section.at < to) boundaries.add(section.at);
					const positions = [...boundaries].sort((a, b) => a - b);
					for (let index = 0; index < positions.length - 1; index++) {
						const lower = positions[index]!,
							upper = positions[index + 1]!;
						if (
							after.forms.some(
								(form) =>
									form.profile === previous.authoredProfile && form.from < upper && lower < form.to
							)
						)
							continue;
						after.forms.push({
							id: allocateId(after, 'form'),
							from: lower,
							to: upper,
							text: after.content.slice(lower, upper),
							profile: previous.authoredProfile,
							ownerId: owner.id,
							ownerRevision: owner.revision
						});
					}
				}
			}
		}
	}
	after.recordingId = before.recordingId;
	after.decisions = before.decisions.flatMap((decision): ConversionDecision[] => {
		if (decision.kind === 'keep-form')
			return owners.get(decision.ownerId)?.revision === decision.ownerRevision ? [decision] : [];
		let from: number;
		let to: number;
		if (decision.kind === 'instrumental-interval') {
			const index = after.sections.findIndex(
				(section) => section.id === decision.facts.beforeSectionId
			);
			const following = after.sections[index + 1];
			if (index < 0 || following?.id !== decision.facts.afterSectionId) return [];
			from = to = following.at;
		} else {
			if (changes.some((change) => overlaps(decision, change))) return [];
			from = map(decision.from, 1);
			to = map(decision.to, -1);
			if (from >= to) return [];
		}
		const owner = after.owners.find((entry) => entry.from <= from && to <= entry.to);
		return owner
			? [{ ...decision, from, to, ownerId: owner.id, ownerRevision: owner.revision }]
			: [];
	});
	after.markers = before.markers.flatMap((marker) => {
		const decision = after.decisions.find((entry) => entry.id === marker.decisionId);
		return decision?.kind === 'instrumental-interval' ? [{ ...marker, at: decision.from }] : [];
	});
	after.languageRanges = before.languageRanges.flatMap((range) => {
		const from = map(range.from, 1);
		const to = map(range.to, -1);
		return from < to ? [{ ...range, from, to }] : [];
	});
	const tokens = new Map(before.sections.map((section, index) => [section.id, -index - 1]));
	const byToken = new Map([...tokens].map(([id, token]) => [token, id]));
	const sectionIds = new Set(after.sections.map((section) => section.id));
	const wrappers = new Map(after.wrappers.map((wrapper) => [wrapper.id, wrapper]));
	after.voices = before.voices.flatMap((voice) => {
		if (!sectionIds.has(voice.sectionId) || (voice.wrapperId && !wrappers.has(voice.wrapperId)))
			return [];
		const wrapper = voice.wrapperId ? wrappers.get(voice.wrapperId) : undefined;
		const from = wrapper?.from ?? map(voice.from, 1);
		const to = wrapper?.to ?? map(voice.to, -1);
		if (
			from > to ||
			(from === to &&
				voice.from !== voice.to &&
				changes.some(
					(change) =>
						change.from <= voice.from && voice.to <= change.to && change.insert.length === 0
				))
		)
			return [];
		return [{ ...voice, from, to }];
	});
	const mapping = {
		mapPos: (at: number, affinity = 1) => (at < 0 ? at : map(at, affinity < 0 ? -1 : 1))
	};
	after.links = before.links.flatMap((link) => {
		const keptIds = link.sectionIds.filter((id) => sectionIds.has(id));
		if (keptIds.length < 2) return [];
		let state = mapPassageState(
			passageState(link, tokens),
			mapping,
			changes,
			before.content,
			after.content,
			mapEmpty
		);
		for (const transfer of transfers)
			if (transfer.linkId === link.id)
				state = applyPassageTransfer(state, mapping, transfer.members);
		const member = (entry: PassageMember) => ({
			sectionId: byToken.get(entry.header)!,
			from: entry.from,
			to: entry.to
		});
		const passages = state.passages
			.map((passage) => ({
				members: passage.members
					.filter((entry) => sectionIds.has(byToken.get(entry.header)!))
					.map(member)
			}))
			.filter((passage) => passage.members.length >= 2);
		const retained: LinkRecord = {
			...link,
			sectionIds: keptIds,
			holes: link.holes.map((hole) => ({ from: map(hole.from, -1), to: map(hole.to, 1) })),
			passages
		};
		if (link.detached)
			retained.detached = state.detached
				.filter((entry) => sectionIds.has(byToken.get(entry.header)!))
				.map(member);
		return [retained];
	});
}

/** Deliberate typing owns its exact spelling, even if the active policy would correct it. */
function captureAuthoredEdits(
	document: ConversionDocument,
	profile: Projection['profile'],
	edits: readonly TextEdit[],
	map: (at: number, affinity: -1 | 1) => number
): void {
	for (const edit of edits) {
		if (!edit.insert.length) continue;
		const from = map(edit.from, -1);
		const to = map(edit.to, 1);
		for (const owner of document.owners) {
			const start = Math.max(from, owner.from);
			const end = Math.min(to, owner.to);
			if (start >= end || owner.authoredProfile === profile) continue;
			document.forms = document.forms.filter(
				(form) => form.profile !== profile || form.to <= start || end <= form.from
			);
			document.forms.push({
				id: allocateId(document, 'form'),
				from: start,
				to: end,
				profile,
				ownerId: owner.id,
				ownerRevision: owner.revision,
				text: document.content.slice(start, end)
			});
		}
	}
}

function reconcilePlain(
	document: ConversionDocument,
	projection: Projection,
	input: CommittedEdit
): EngineResult<ReconciledDocument> {
	if (input.changes.length && input.sectionFills?.length) {
		// Correct existing words before inserting independent copies, retaining their owners.
		const corrected = reconcilePlain(document, projection, { ...input, sectionFills: undefined });
		if (!corrected.ok) return corrected;
		const filled = reconcilePlain(corrected.value.document, corrected.value.projection, {
			...input,
			changes: []
		});
		if (!filled.ok) return filled;
		const combined = corrected.value.changes.map((edit) => ({ ...edit }));
		for (const fill of filled.value.changes) {
			let delta = 0;
			let at = fill.from;
			for (const edit of corrected.value.changes) {
				const start = edit.from + delta;
				if (fill.from <= start) break;
				if (fill.from < start + edit.insert.length)
					return refuse('invariant-failure', 'A section copy crossed corrected wording.');
				delta += edit.insert.length - edit.to + edit.from;
				at = fill.from - delta;
			}
			const coincident = combined.find((edit) => edit.from === at);
			if (coincident) coincident.insert = fill.insert + coincident.insert;
			else combined.push({ from: at, to: at, insert: fill.insert });
		}
		combined.sort((a, b) => a.from - b.from);
		if (
			!validEdits(projection.text, combined) ||
			combined.length > CONVERSION_LIMITS.edits ||
			applyTextEdits(projection.text, combined) !== filled.value.projection.text
		)
			return refuse(
				'invariant-failure',
				'The complete section operation could not be mapped exactly.'
			);
		return { ok: true, value: { ...filled.value, changes: combined } };
	}
	const sourceChanges = sharedChanges(projection, input.changes);
	if (
		input.sectionFills &&
		(!Array.isArray(input.sectionFills) ||
			input.sectionFills.some(
				(fill) => !fill || typeof fill.sectionId !== 'string' || typeof fill.text !== 'string'
			) ||
			new Set(input.sectionFills.map((fill) => fill.sectionId)).size !== input.sectionFills.length)
	)
		return refuse(
			'invalid-input',
			'Section copies need distinct current section identities and lyric text.'
		);
	const fills = new Map(input.sectionFills?.map((fill) => [fill.sectionId, fill.text]) ?? []);
	const inserted = new Map<number, string>();
	const starts = new Map<string, number>();
	for (const [index, section] of document.sections.entries()) {
		const text = fills.get(section.id);
		const prior = inserted.get(section.at) ?? '';
		starts.set(section.id, prior.length);
		if (text === undefined) continue;
		const end = document.sections[index + 1]?.at ?? document.content.length;
		if (
			projection.profile !== 'musixmatch' ||
			section.literalHeaderRange ||
			document.content.slice(section.at, end).trim() ||
			!text.trim()
		)
			return refuse('invalid-input', 'Only an empty section can receive this lyric copy.');
		const prefix =
			!prior && section.at > 0 && document.content[section.at - 1] !== '\n' ? '\n\n' : '';
		starts.set(section.id, prior.length + prefix.length);
		inserted.set(
			section.at,
			prior +
				prefix +
				text +
				(index + 1 < document.sections.length && end === section.at ? '\n\n' : '')
		);
	}
	if (fills.size !== document.sections.filter((section) => fills.has(section.id)).length)
		return refuse('invalid-input', 'This empty section is no longer available.');
	for (const [at, insert] of inserted) sourceChanges.push({ from: at, to: at, insert });
	sourceChanges.sort((a, b) => a.from - b.from);

	const mirrored =
		input.mirror === false
			? { ok: true as const, value: { changes: sourceChanges, transfers: [] } }
			: expandMirrors(document, projection, sourceChanges, input.onlySectionId);
	if (!mirrored.ok) return mirrored;
	const { changes, transfers } = mirrored.value;
	if (!validEdits(document.content, changes))
		return refuse('invariant-failure', 'Mapped edits overlap.');
	const content = applyTextEdits(document.content, changes);
	if (content.length > CONVERSION_LIMITS.text || changes.length > CONVERSION_LIMITS.edits)
		return refuse('operation-limit', 'These section copies exceed the conversion limits.');
	const next: ConversionDocument = { ...document, content };
	const map = (at: number, affinity: -1 | 1) => mapEditPosition(at, changes, affinity);
	next.sections = document.sections.map((section) => {
		const result = {
			...section,
			at: map(section.at, -1) + (inserted.has(section.at) ? starts.get(section.id)! : 0)
		};
		if (fills.has(section.id) && !/[\r\n]$/u.test(result.header)) result.header += '\n';
		if (section.literalHeaderRange)
			result.literalHeaderRange = {
				from: map(section.literalHeaderRange.from, 1),
				to: map(
					section.literalHeaderRange.to,
					section.literalHeaderRange.from === section.literalHeaderRange.to ? 1 : -1
				)
			};
		return result;
	});
	next.wrappers = retainedWrappers(document, next.content, changes, map);
	if (inserted.size) {
		for (const wrapper of next.wrappers) {
			const old = document.wrappers.find((entry) => entry.id === wrapper.id)!;
			if (old.from !== old.to || !inserted.has(old.from)) continue;
			const owner = document.sections.find((section, index) =>
				sectionContainsWrapper(section, document.sections[index + 1], old)
			);
			if (owner)
				wrapper.from = wrapper.to =
					old.from === owner.at
						? next.sections.find((section) => section.id === owner.id)!.at
						: map(old.from, -1);
		}
	}

	retainLinesAndOwners(document, next, map, changes, projection.profile);
	retainOtherRecords(document, next, map, changes, transfers, (member) => {
		if (!inserted.has(member.from))
			return { ...member, from: map(member.from, -1), to: map(member.to, 1) };
		const section = document.sections[-member.header - 1]!;
		const at =
			member.from === section.at
				? next.sections.find((entry) => entry.id === section.id)!.at
				: map(member.from, -1);
		return { ...member, from: at, to: at };
	});
	if (inserted.size) {
		for (const voice of document.voices) {
			if (voice.from !== voice.to || !inserted.has(voice.from)) continue;
			const owner = document.sections.find((section) => section.id === voice.sectionId)!;
			const at =
				voice.from === owner.at
					? next.sections.find((section) => section.id === voice.sectionId)!.at
					: map(voice.from, -1);
			const retained = next.voices.find((entry) => entry.id === voice.id);
			if (retained) retained.from = retained.to = at;
			else next.voices.push({ ...voice, from: at, to: at });
		}
	}

	captureAuthoredEdits(next, projection.profile, changes, map);
	updateEmptySections(next);
	retainSectionPlacement(next);
	const units = projection.segments.flatMap((segment) => {
		if (segment.kind !== 'transformed') return [];
		const range = { from: segment.contentFrom, to: segment.contentTo };
		return changes.some((change) => overlaps(range, change))
			? []
			: [
					{
						from: map(range.from, 1),
						to: map(range.to, -1),
						text: projection.text.slice(segment.from, segment.to)
					}
				];
	});
	const result = retainProjectionUnits(next, projection.profile, units);
	if (!result.ok) return result;
	const visibleChanges = changes.map((change) => ({
		from: projectOffset(projection, change.from, 1),
		to: projectOffset(projection, change.to, -1),
		insert: change.insert
	}));
	const expected = applyTextEdits(projection.text, visibleChanges);
	if (result.value.text !== expected)
		return refuse(
			'invariant-failure',
			'The edited lyric projection could not be preserved exactly.'
		);
	return { ok: true, value: { document: next, projection: result.value, changes: visibleChanges } };
}

function reconcileGenius(
	document: ConversionDocument,
	projection: Projection,
	input: CommittedEdit
): EngineResult<ReconciledDocument> {
	const text = applyTextEdits(projection.text, input.changes);
	const imported = importDocument({
		text,
		profile: 'genius',
		contentKind: document.contentKind,
		language: document.defaultLanguage,
		performers: input.performers
	});
	if (!imported.ok) return imported;
	const next = imported.value;
	const freshProjection = renderProfile(next, 'genius');
	if (!freshProjection.ok) return freshProjection;
	const fresh = freshProjection.value;
	next.nextId = document.nextId;
	const mapVisible = (at: number, affinity: -1 | 1) => mapEditPosition(at, input.changes, affinity);
	// Parsing syntax must not turn an untouched alternate spelling into the new
	// shared source. Restore only those exact mapped units, without searching text.
	const retainedForms = document.forms.filter((form) => form.profile === 'genius');
	const restorations: TextEdit[] = retainedForms
		.flatMap((form) => {
			const range = {
				from: projectOffset(projection, form.from, 1),
				to: projectOffset(projection, form.to, -1)
			};
			if (
				input.changes.some(
					(change) =>
						overlaps(range, change) ||
						(range.from === range.to && change.from <= range.from && range.from <= change.to)
				)
			)
				return [];
			return [
				{
					from: contentOffset(fresh, mapVisible(range.from, 1), 1),
					to: contentOffset(fresh, mapVisible(range.to, -1), -1),
					insert: document.content.slice(form.from, form.to)
				}
			];
		})
		.sort((a, b) => a.from - b.from);
	if (!validEdits(next.content, restorations))
		return refuse(
			'invariant-failure',
			'Untouched authored forms could not be mapped through the syntax edit.'
		);
	const restoreAt = (at: number, affinity: -1 | 1) => mapEditPosition(at, restorations, affinity);
	next.content = applyTextEdits(next.content, restorations);
	next.sections = next.sections.map((section) => ({ ...section, at: restoreAt(section.at, -1) }));
	next.wrappers = next.wrappers.map((wrapper) => ({
		...wrapper,
		from: restoreAt(wrapper.from, 1),
		to: restoreAt(wrapper.to, -1)
	}));
	const map = (at: number, affinity: -1 | 1) =>
		restoreAt(
			contentOffset(fresh, mapVisible(projectOffset(projection, at, affinity), affinity), affinity),
			affinity
		);
	const previousRanges = projectedRanges(projection);
	const freshRanges = projectedRanges(fresh);
	const mappedRange = (id: string) => {
		const section = document.sections.find((entry) => entry.id === id);
		const old =
			previousRanges.get(id) ??
			(section?.literalHeaderRange
				? {
						from: projectOffset(projection, section.literalHeaderRange.from, 1),
						to: projectOffset(projection, section.literalHeaderRange.to, -1)
					}
				: undefined);
		return old ? { from: mapVisible(old.from, 1), to: mapVisible(old.to, -1) } : undefined;
	};
	const mappedRanges = new Map(
		[...document.sections, ...document.wrappers].map(({ id }) => [id, mappedRange(id)])
	);
	const used = new Set<string>();
	const sectionIds = new Map<string, string>();
	const wrapperIds = new Map<string, string>();
	for (const section of next.sections) {
		const previousId = section.id;
		const range = freshRanges.get(section.id)!;
		const old = document.sections.find((entry) => {
			const expected = mappedRanges.get(entry.id);
			return !used.has(entry.id) && expected?.from === range.from && expected.to === range.to;
		});
		section.id = old?.id ?? allocateId(next, 'section');
		if (old) {
			used.add(old.id);
			if (old.type) section.type = old.type;
		}
		sectionIds.set(previousId, section.id);
	}
	for (const previous of document.sections) {
		if (used.has(previous.id)) continue;
		if (previous.headerVisible !== false && !canRenderSection(document, previous)) {
			next.sections.push({ ...previous, at: map(previous.at, -1), placement: 'unresolved' });
			used.add(previous.id);
			continue;
		}
		const range =
			previousRanges.get(previous.id) ??
			(previous.literalHeaderRange
				? {
						from: projectOffset(projection, previous.literalHeaderRange.from, 1),
						to: projectOffset(projection, previous.literalHeaderRange.to, -1)
					}
				: undefined);
		if (!range || input.changes.some((edit) => edit.from <= range.from && range.to <= edit.to))
			continue;
		const from = restoreAt(contentOffset(fresh, mapVisible(range.from, -1), -1), -1);
		const to = restoreAt(contentOffset(fresh, mapVisible(range.to, 1), 1), 1);
		if (from > to) continue;
		next.sections.push({
			...previous,
			at: from,
			headerVisible: false,
			literalHeaderRange: { from, to }
		});
		used.add(previous.id);
	}
	// Fresh syntax orders are compact. Retained broken headers need new tie keys,
	// allocated here during the edit, never by viewing another format.
	let order =
		Math.max(
			-1,
			...next.sections
				.filter((section) => section.headerVisible !== false && section.placement !== 'unresolved')
				.map((section) => section.order),
			...next.wrappers.flatMap((wrapper) => [wrapper.openOrder, wrapper.closeOrder])
		) + 1;
	for (const section of next.sections)
		if (section.headerVisible === false || section.placement === 'unresolved')
			section.order = order++;
	next.sections.sort((a, b) => a.at - b.at || a.order - b.order);
	for (const wrapper of next.wrappers) {
		const previousId = wrapper.id;
		const range = freshRanges.get(wrapper.id)!;
		const old = document.wrappers.find((entry) => {
			const expected = mappedRanges.get(entry.id);
			return (
				!used.has(entry.id) &&
				entry.kind === wrapper.kind &&
				entry.annotationId === wrapper.annotationId &&
				entry.styleSlot === wrapper.styleSlot &&
				expected?.from === range.from &&
				expected.to === range.to
			);
		});
		wrapper.id = old?.id ?? allocateId(next, 'wrapper');
		if (old) used.add(old.id);
		wrapperIds.set(previousId, wrapper.id);
	}
	const syntaxVoices = next.voices.map((voice) => {
		const result = {
			...voice,
			sectionId: sectionIds.get(voice.sectionId)!,
			from: restoreAt(voice.from, 1),
			to: restoreAt(voice.to, -1)
		};
		if (voice.wrapperId) result.wrapperId = wrapperIds.get(voice.wrapperId)!;
		return result;
	});
	const contentEdits = input.changes
		.map((edit): TextEdit => ({
			from: contentOffset(projection, edit.from, -1),
			to: contentOffset(projection, edit.to, 1),
			insert: next.content.slice(
				restoreAt(contentOffset(fresh, mapVisible(edit.from, -1), -1), -1),
				restoreAt(contentOffset(fresh, mapVisible(edit.to, 1), 1), 1)
			)
		}))
		.filter((edit) => edit.from !== edit.to || edit.insert.length > 0);
	retainLinesAndOwners(document, next, map, contentEdits, projection.profile);
	retainOtherRecords(document, next, map, contentEdits, []);
	const retainedVoices = next.voices;
	const usedVoices = new Set<string>();
	const unresolvedSections = new Set(
		next.sections
			.filter((section) => section.placement === 'unresolved')
			.map((section) => section.id)
	);
	const retainedWrapperVoices = new Map<string, typeof retainedVoices>();
	const oldWrappers = new Set(document.wrappers.map((wrapper) => wrapper.id));
	const assignedWrappers = new Set(
		retainedVoices.flatMap((voice) => (voice.wrapperId ? [voice.wrapperId] : []))
	);
	const unresolvedRanges = next.sections.flatMap((section, index) =>
		unresolvedSections.has(section.id) ? [{ section, following: next.sections[index + 1] }] : []
	);
	// An existing unassigned style must not acquire the preceding visible legend's performer.
	for (const wrapper of next.wrappers)
		if (
			wrapper.kind === 'voice' &&
			oldWrappers.has(wrapper.id) &&
			!assignedWrappers.has(wrapper.id) &&
			unresolvedRanges.some(({ section, following }) =>
				sectionContainsWrapper(section, following, wrapper)
			)
		)
			retainedWrapperVoices.set(wrapper.id, []);
	for (const voice of retainedVoices) {
		if (!voice.wrapperId || !unresolvedSections.has(voice.sectionId)) continue;
		const assignments = retainedWrapperVoices.get(voice.wrapperId) ?? [];
		assignments.push(voice);
		retainedWrapperVoices.set(voice.wrapperId, assignments);
	}
	const usedWrappers = new Set<string>();
	next.voices = syntaxVoices.flatMap((voice) => {
		if (voice.wrapperId) {
			const assignments = retainedWrapperVoices.get(voice.wrapperId);
			if (assignments) {
				if (usedWrappers.has(voice.wrapperId)) return [];
				usedWrappers.add(voice.wrapperId);
				for (const assignment of assignments) usedVoices.add(assignment.id);
				return assignments;
			}
		}
		const index = next.sections.findIndex((section) => section.id === voice.sectionId);
		const nextSection = next.sections[index + 1];
		const retainedBoundary =
			nextSection !== undefined &&
			(nextSection.headerVisible === false || !canRenderSection(next, nextSection));
		const old = retainedVoices.find(
			(entry) =>
				!usedVoices.has(entry.id) &&
				entry.sectionId === voice.sectionId &&
				entry.styleSlot === voice.styleSlot &&
				entry.wrapperId === voice.wrapperId &&
				((retainedBoundary && !voice.wrapperId) ||
					(entry.from === voice.from && entry.to === voice.to))
		);
		if (!old) {
			const to =
				retainedBoundary && !voice.wrapperId && nextSection
					? Math.min(voice.to, nextSection.at)
					: voice.to;
			return { ...voice, from: Math.min(voice.from, to), to, id: allocateId(next, 'voice') };
		}
		usedVoices.add(old.id);
		const mapped =
			retainedBoundary && !voice.wrapperId ? { ...voice, from: old.from, to: old.to } : voice;
		return voice.rawNameText === old.rawNameText
			? {
					...mapped,
					id: old.id,
					performerIds: old.performerIds,
					...(old.anonymous ? { anonymous: true as const } : { anonymous: undefined })
				}
			: { ...mapped, id: old.id };
	});
	next.voices.push(...retainedVoices.filter((voice) => !voice.styleSlot));
	next.voices.push(
		...retainedVoices.filter(
			(voice) =>
				voice.styleSlot &&
				!usedVoices.has(voice.id) &&
				next.sections.some(
					(section) =>
						section.id === voice.sectionId &&
						(section.headerVisible === false || section.placement === 'unresolved')
				)
		)
	);
	captureAuthoredEdits(next, projection.profile, contentEdits, map);
	updateEmptySections(next);
	retainSectionPlacement(next);
	const result = renderProfile(next, 'genius');
	if (!result.ok) return result;
	if (result.value.text !== text)
		return refuse(
			'invariant-failure',
			'The edited source syntax could not be reconstructed exactly.'
		);
	return {
		ok: true,
		value: { document: next, projection: result.value, changes: [...input.changes] }
	};
}

/** Reconcile the complete committed operation before publishing text or metadata. */
export function reconcileEdit(
	document: ConversionDocument,
	projection: Projection,
	input: CommittedEdit
): EngineResult<ReconciledDocument> {
	const current = renderProfile(document, projection.profile);
	if (!current.ok) return current;
	if (
		current.value.text !== projection.text ||
		JSON.stringify(current.value.segments) !== JSON.stringify(projection.segments)
	)
		return refuse('stale-basis', 'These edits belong to an earlier lyric projection.');
	if (input?.sectionFills?.length && projection.profile !== 'musixmatch')
		return refuse('invalid-input', 'Empty-section copies require the Musixmatch projection.');
	if (!input || !Array.isArray(input.changes) || !validEdits(projection.text, input.changes))
		return refuse(
			'invalid-input',
			'Committed changes need ordered, non-overlapping UTF-16 ranges.'
		);
	if (input.changes.length > CONVERSION_LIMITS.edits)
		return refuse('operation-limit', 'This operation contains too many changes.');
	const changes = input.changes.filter(
		(edit) => projection.text.slice(edit.from, edit.to) !== edit.insert
	);
	if (!changes.length && !input.sectionFills?.length)
		return { ok: true, value: { document, projection: current.value, changes: [] } };
	const size =
		projection.text.length +
		changes.reduce((delta, edit) => delta + edit.insert.length - edit.to + edit.from, 0);
	if (size > CONVERSION_LIMITS.text)
		return refuse('operation-limit', 'The edited document exceeds the conversion size limit.');
	// Generated markers have no shared lyric extent. An explicit edit to their
	// displayed bytes turns that complete marker into authored literal text before
	// applying the edit. This prevents stale facts from recreating deleted syntax.
	const ranges = projectedRanges(projection);
	const touchedMarkers = document.markers.filter((marker) => {
		const range = ranges.get(marker.id);
		return (
			range &&
			changes.some(
				(edit) => overlaps(range, edit) || (edit.from === edit.to && edit.from === range.from)
			)
		);
	});
	if (touchedMarkers.length) {
		const ids = new Set(touchedMarkers.map((marker) => marker.id));
		const decisions = new Set(touchedMarkers.map((marker) => marker.decisionId));
		const without: ConversionDocument = {
			...document,
			markers: document.markers.filter((marker) => !ids.has(marker.id)),
			decisions: document.decisions.filter((decision) => !decisions.has(decision.id))
		};
		const plain = renderProfile(without, projection.profile);
		if (!plain.ok) return plain;
		const insertions: TextEdit[] = [];
		for (const marker of [...touchedMarkers].sort((a, b) => a.at - b.at || a.order - b.order)) {
			const at = projectOffset(plain.value, marker.at, 1);
			const previous = insertions.at(-1);
			if (previous?.from === at) previous.insert += marker.text;
			else insertions.push({ from: at, to: at, insert: marker.text });
		}
		const materialized = reconcilePlain(without, plain.value, {
			changes: insertions,
			mirror: false
		});
		if (!materialized.ok) return materialized;
		const shared = sharedChanges(plain.value, insertions);
		materialized.value.document.sections = materialized.value.document.sections.map((section) => {
			const previous = without.sections.find((entry) => entry.id === section.id)!;
			return { ...section, at: mapEditPosition(previous.at, shared, 1) };
		});
		const basis = renderProfile(materialized.value.document, projection.profile);
		if (!basis.ok) return basis;
		if (basis.value.text !== projection.text)
			return refuse(
				'invariant-failure',
				'The instrumental marker could not be made editable without changing its text.'
			);
		return reconcileEdit(materialized.value.document, basis.value, { ...input, changes });
	}
	return projection.profile === 'genius'
		? reconcileGenius(document, projection, { ...input, changes })
		: reconcilePlain(document, projection, { ...input, changes });
}
