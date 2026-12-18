// Rules: docs/subsystems/section-links.md.
import {
	compareSections,
	rowDiffers,
	unifyRow,
	type ComparePart,
	type CompareRow,
	type SectionComparison
} from '#lib/core/link-compare.js';
import { lineNumberAt } from '#lib/core/line-numbers.js';
import { bodiesAreSimilarEnoughToLink, comparableSectionBody } from '#lib/core/link-shape.js';
import type {
	LanguagePack,
	LinkUnification,
	ParsedDocument,
	Section,
	SectionLink
} from '#lib/core/types.js';
import {
	linkOccurrences,
	linkingSectionNames,
	sectionBodyRange,
	type LinkOccurrence
} from '#lib/editor/section-links.js';
import { englishLanguagePack } from '#lib/languages/en.js';
import { headerSemanticKey } from '#lib/languages/registry.js';
import { groupLabel, joinNames, lineCount, sectionCount, type NamedSection } from './names.js';

/**
 * What the link review reads and decides, as arithmetic.
 *
 * The dialog draws this and nothing else: which sections are offered and which
 * start ticked, the one merged lyric with each differing line's wordings, the
 * words on the buttons, and the single action a press commits. Kept out of the
 * component so every one of those is a function of its inputs that a test can
 * call, and so the Genius document and the Musixmatch projection can both feed
 * it without the surface knowing which it is reading.
 */

/** One section the review can include. */
export interface ReviewSection extends NamedSection {
	/** The identity an answer is given in: a header offset, or a member index. */
	id: number;
	/** 1-based line of the section's header or first lyric, for the reader. */
	line: number;
	/** Where its lyrics start, and the lyrics, in the coordinates answers use. */
	from: number;
	text: string;
	/** The existing link this section belongs to, if any. */
	group?: number;
	/** No lyric line at all: filled, never compared. */
	empty: boolean;
}

/**
 * One tick box.
 *
 * Usually one section. A link the review is not managing is one box for all of
 * its members: joining part of another link would quietly take it apart, so it
 * joins whole or stays as it is.
 */
export interface ReviewUnit {
	key: string;
	ids: number[];
	label: string;
	line: number;
	/** Drawn in the first row; the rest sit under `Also similar`. */
	primary: boolean;
	/** A member of the link being managed. Unticking it unlinks it. */
	home: boolean;
	/** Members of some other link, moved together. */
	elsewhere: boolean;
	empty: boolean;
	/** Same kind as the opened section, with lyrics that share too little to be a copy. */
	unlike: boolean;
}

export interface ReviewModel {
	sections: ReviewSection[];
	units: ReviewUnit[];
	/** Unit keys ticked when the review opens. */
	initial: string[];
	/** Sections of the link being managed, in document order. Empty when setting one up. */
	home: number[];
	/** Membership cannot change here; only wording is reviewed. */
	locked: boolean;
}

/** What a press on the primary button commits. */
export interface ReviewPlan {
	/** The sections that are one link afterwards. Empty when nothing is re-formed. */
	headers: number[];
	unify: LinkUnification[];
	fills: { header: number; from: number }[];
	unlink: number[];
	/** Whether any lyric character changes. */
	edits: boolean;
}

export interface ReviewWording {
	text: string;
	parts: ComparePart[];
	ids: number[];
	/** `Chorus 1 & 3`, or `5 choruses` past three. */
	label: string;
	/** Every name, for a tooltip and assistive technology. */
	names: string;
}

export interface ReviewRow {
	key: string;
	/** 1-based position in the merged lyric. */
	number: number;
	differs: boolean;
	wordings: ReviewWording[];
	/** `Not in Intro & Outro`, `Only in Chorus 3`. */
	note?: string;
	/** Index of the wording every copy will read, if one is chosen. */
	chosen?: number;
}

export interface ReviewState {
	selected: ReviewSection[];
	comparable: boolean;
	rows: ReviewRow[];
	/** Rows where the copies part in any way. */
	differing: number;
	/** Rows with a wording chosen. */
	changing: number;
	added: ReviewSection[];
	removed: ReviewSection[];
	/** Ticked sections with no lyrics, and the lyrics each will receive. */
	filled: ReviewSection[];
	/** Distinct lyrics a fill could take, where the ticked copies will still differ. */
	fillSources: { id: number; label: string }[];
	fillFrom?: number;
	title: string;
	summary: string;
	action: string;
	/** Nothing is pending in a managed link: the button closes instead of committing. */
	idle: boolean;
	valid: boolean;
	plan: ReviewPlan;
	/** Said politely after the press, in the words of what happened. */
	outcome: string;
}

export type ReviewChoices = Readonly<Record<string, string>>;

function kindOf(pack: LanguagePack | undefined, section: Section): string {
	const written = section.header?.rawNamePart ?? '';
	return (
		(pack ? headerSemanticKey(pack, written) : undefined) ??
		headerSemanticKey(englishLanguagePack, written) ??
		written
			.trim()
			.replace(/\s+\d+$/u, '')
			.toLocaleLowerCase()
	);
}

export interface ReviewRequest {
	/** The section the review was opened from. */
	headerFrom: number;
	/** Sections to tick as well, for an `Add` pressed in the overview. */
	add?: readonly number[];
	/**
	 * Whether a section that is the only one of its kind may reach for the
	 * largest set of similar sections. True for an aimed request, which names one
	 * section and means it; false for the overview, which would otherwise offer
	 * the same choruses once per section that resembles them.
	 */
	reach?: boolean;
}

/**
 * Everything a review of this Genius document can include, and what starts ticked.
 *
 * One rule for every way in: the sections of the opened one's own kind whose
 * lyrics are copies of it start ticked, and a section that merely shares a
 * phrase (an intro quoting the chorus, a verse containing the hook) is listed
 * unticked. Discovery itself stays with `linkOccurrences`.
 */
export function reviewModel(
	parsed: ParsedDocument,
	pack: LanguagePack | undefined,
	links: readonly SectionLink[],
	request: ReviewRequest
): ReviewModel | undefined {
	const names = linkingSectionNames(parsed);
	const headed = parsed.sections.filter((section) => section.header);
	const groupOf = new Map<number, number>();
	links.forEach((link, index) => {
		const members = headed.filter((section) =>
			link.lines.includes(lineNumberAt(parsed.text, section.header!.from))
		);
		if (members.length < 2) return;
		for (const member of members) groupOf.set(member.header!.from, index);
	});
	const membersOf = (group: number | undefined): number[] =>
		group === undefined
			? []
			: [...groupOf].filter(([, index]) => index === group).map(([header]) => header);

	const opened = headed.find((section) => section.header!.from === request.headerFrom);
	if (!opened) return undefined;
	const homeGroup = groupOf.get(request.headerFrom);
	const home = membersOf(homeGroup);

	// Any link a candidate belongs to comes whole, so it can be offered whole.
	const discover = (included: readonly number[]): LinkOccurrence[] => {
		const found = linkOccurrences(parsed, pack, request.headerFrom, {
			includeHeaderOffsets: [...included]
		});
		const next = new Set(included);
		for (const occurrence of found) {
			for (const member of membersOf(groupOf.get(occurrence.headerFrom))) next.add(member);
		}
		return next.size === included.length ? found : discover([...next]);
	};
	const occurrences = discover([...new Set([...home, ...(request.add ?? [])])]);

	const byHeader = new Map(headed.map((section) => [section.header!.from, section]));
	const sections: ReviewSection[] = occurrences.flatMap((occurrence) => {
		const section = byHeader.get(occurrence.headerFrom);
		const body = sectionBodyRange(parsed, occurrence.headerFrom);
		if (!section || !body) return [];
		return [
			{
				id: occurrence.headerFrom,
				name: names.get(occurrence.headerFrom) ?? occurrence.label,
				kind: kindOf(pack, section),
				line: occurrence.line,
				from: body.from,
				text: parsed.text.slice(body.from, body.to),
				group: groupOf.get(occurrence.headerFrom),
				empty: occurrence.comparison === 'empty'
			}
		];
	});
	const byId = new Map(sections.map((section) => [section.id, section]));
	const openedKind = kindOf(pack, opened);
	const lyrics = (id: number): string => {
		const section = byHeader.get(id);
		return section ? comparableSectionBody(section) : '';
	};
	// What a copy is measured against: the opened section's words, or (where it
	// has none) those of the first section of its kind that has any.
	const reference =
		lyrics(request.headerFrom) ||
		lyrics(
			sections.find((section) => section.kind === openedKind && !section.empty)?.id ??
				request.headerFrom
		);
	const alike = (id: number): boolean => {
		const own = lyrics(id);
		return !own || own === reference || bodiesAreSimilarEnoughToLink(reference, own);
	};
	const sameKind = (section: ReviewSection): boolean => section.kind === openedKind;
	const requested = new Set([request.headerFrom, ...home, ...(request.add ?? [])]);

	const ticked = new Set<number>(requested);
	if (home.length === 0) {
		for (const section of sections) {
			if (sameKind(section) && alike(section.id)) ticked.add(section.id);
		}
		if (ticked.size < 2 && request.reach !== false) {
			// The only section of its kind: reach for the largest kind among the
			// sections that resemble it, or for all of them where no kind repeats.
			const others = sections.filter((section) => !ticked.has(section.id) && alike(section.id));
			const sizes = new Map<string | undefined, number>();
			for (const section of others) sizes.set(section.kind, (sizes.get(section.kind) ?? 0) + 1);
			const largest = Math.max(0, ...sizes.values());
			const kind = [...sizes].find(([, size]) => size === largest)?.[0];
			for (const section of others) {
				if (largest < 2 || section.kind === kind) ticked.add(section.id);
			}
		}
		// A link joins whole.
		for (const id of [...ticked]) {
			for (const member of membersOf(byId.get(id)?.group)) ticked.add(member);
		}
	}

	const units: ReviewUnit[] = [];
	const seen = new Set<number>();
	for (const section of sections) {
		if (seen.has(section.id)) continue;
		const elsewhere = section.group !== undefined && section.group !== homeGroup;
		const members = elsewhere
			? sections.filter((candidate) => candidate.group === section.group)
			: [section];
		for (const member of members) seen.add(member.id);
		const unlike =
			!elsewhere && sameKind(section) && !requested.has(section.id) && !alike(section.id);
		units.push({
			key: members.map((member) => member.id).join(','),
			ids: members.map((member) => member.id),
			label: joinNames(members.map((member) => member.name)),
			line: section.line,
			primary:
				members.some((member) => ticked.has(member.id) || requested.has(member.id)) ||
				sameKind(section),
			home: section.group !== undefined && section.group === homeGroup,
			elsewhere,
			empty: members.every((member) => member.empty),
			unlike
		});
	}
	return {
		sections,
		units,
		initial: units.filter((unit) => unit.ids.every((id) => ticked.has(id))).map((unit) => unit.key),
		home,
		locked: false
	};
}

function rowKey(row: CompareRow): string {
	const first = Math.min(
		...row.wordings.flatMap((wording) => wording.lines.map((line) => line.from))
	);
	return `${first}:${JSON.stringify(row.wordings.map((wording) => wording.text))}`;
}

/** The lyrics a section will read once the chosen wordings are applied. */
function versionOf(id: number, rows: readonly ReviewRow[]): string {
	return JSON.stringify(
		rows.map((row) => {
			const own = row.wordings.find((wording) => wording.ids.includes(id));
			if (!own) return null;
			return row.chosen === undefined ? own.text : row.wordings[row.chosen]!.text;
		})
	);
}

/**
 * The whole review for one set of ticks and choices.
 *
 * `checked` holds unit keys and `choices` the chosen wording's text per row key.
 * A choice whose row no longer reads the same (its sections were unticked, or
 * another copy joined) is simply not found, which is how a stale answer lapses
 * without anything having to clear it.
 */
export function reviewState(
	model: ReviewModel,
	checked: readonly string[],
	choices: ReviewChoices = {},
	fillFrom?: number
): ReviewState {
	const ticked = new Set(
		model.units.filter((unit) => checked.includes(unit.key)).flatMap((unit) => unit.ids)
	);
	const selected = model.sections.filter((section) => ticked.has(section.id));
	const byId = new Map(model.sections.map((section) => [section.id, section]));
	const named = (ids: readonly number[]): ReviewSection[] =>
		ids.flatMap((id) => {
			const section = byId.get(id);
			return section ? [section] : [];
		});
	const managing = model.home.length > 0;
	const noun = (sections: readonly ReviewSection[]) => sectionCount(sections);

	const comparison: SectionComparison =
		selected.length > 1
			? compareSections(
					selected.map((section) => ({
						header: section.id,
						from: section.from,
						text: section.text
					}))
				)
			: { rows: [], empty: [], comparable: true };
	const sung = selected.filter((section) => !comparison.empty.includes(section.id));
	const rows: ReviewRow[] = comparison.rows.map((row, index) => {
		const key = rowKey(row);
		const wordings = row.wordings.map((wording) => {
			const sections = named(wording.headers);
			return {
				text: wording.text,
				parts: wording.parts,
				ids: wording.headers,
				label: groupLabel(sections),
				names: joinNames(sections.map((section) => section.name))
			};
		});
		const chosen = wordings.findIndex((wording) => wording.text === choices[key]);
		const holders = named(row.wordings.flatMap((wording) => wording.headers));
		const missing = named(row.missing);
		return {
			key,
			number: index + 1,
			differs: rowDiffers(row),
			wordings,
			note:
				missing.length === 0
					? undefined
					: holders.length <= missing.length
						? `Only in ${groupLabel(holders)}`
						: `Not in ${groupLabel(missing)}`,
			chosen: wordings.length > 1 && chosen >= 0 ? chosen : undefined
		};
	});
	const differing = rows.filter((row) => row.differs).length;
	const changing = rows.filter((row) => row.chosen !== undefined).length;

	const added = managing ? selected.filter((section) => !model.home.includes(section.id)) : [];
	const removed = managing ? named(model.home.filter((id) => !ticked.has(id))) : [];
	// A member that is already linked and empty was emptied on purpose (or will be
	// typed into); only a section that is joining is filled.
	const empty = selected.filter(
		(section) =>
			comparison.empty.includes(section.id) && !(managing && model.home.includes(section.id))
	);

	// An empty copy is filled with lyrics the others will hold. Where they will
	// still differ after the choices, the writer says whose.
	const versions: { id: number; key: string; ids: number[] }[] = [];
	for (const section of sung) {
		const key = versionOf(section.id, rows);
		const same = versions.find((version) => version.key === key);
		if (same) same.ids.push(section.id);
		else versions.push({ id: section.id, key, ids: [section.id] });
	}
	const source =
		empty.length > 0 && sung.length > 0
			? (versions.find((version) => version.ids.includes(fillFrom ?? -1)) ?? versions[0])
			: undefined;
	const filled = source ? empty : [];
	const fillSources =
		filled.length > 0 && versions.length > 1
			? versions.map((version) => ({ id: version.id, label: groupLabel(named(version.ids)) }))
			: [];

	const unify = comparison.rows.flatMap((row, index) => {
		const chosen = rows[index]!.chosen;
		const plan = chosen === undefined ? undefined : unifyRow(row, chosen);
		return plan ? [plan] : [];
	});
	const reforms = added.length > 0 || unify.length > 0 || filled.length > 0 || !managing;
	const dissolves = managing && selected.length < 2;
	const plan: ReviewPlan = {
		headers: dissolves || !reforms ? [] : selected.map((section) => section.id),
		unify: dissolves ? [] : unify,
		fills: dissolves ? [] : filled.map((section) => ({ header: section.id, from: source!.id })),
		unlink: dissolves ? [...model.home] : removed.map((section) => section.id),
		edits: !dissolves && (unify.length > 0 || filled.length > 0)
	};

	// One link the review is not managing, ticked on its own with no wording
	// chosen: its sections are linked already and a press would change nothing.
	const already =
		!managing &&
		selected.length > 1 &&
		changing === 0 &&
		filled.length === 0 &&
		selected[0]!.group !== undefined &&
		selected.every((section) => section.group === selected[0]!.group);
	const valid = dissolves
		? removed.length > 0
		: selected.length > 1 && (sung.length > 0 || !managing) && !already;
	const idle =
		managing && !dissolves && added.length + removed.length + changing + filled.length === 0;
	const names = (sections: readonly ReviewSection[]): string =>
		sections.length <= 2 ? joinNames(sections.map((section) => section.name)) : noun(sections);

	let action: string;
	if (dissolves) action = 'Unlink all';
	else if (idle) action = 'Done';
	else if (!managing) {
		action =
			changing > 0
				? `Change ${lineCount(changing)} and link`
				: filled.length > 0
					? `Fill ${names(filled)} and link`
					: selected.length > 1
						? `Link ${noun(selected)}`
						: 'Link sections';
	} else {
		const kinds = [changing > 0, added.length > 0, removed.length > 0].filter(Boolean).length;
		action =
			kinds > 1
				? 'Apply changes'
				: changing > 0
					? `Change ${lineCount(changing)}`
					: added.length > 0
						? filled.length === added.length
							? `Fill ${names(filled)} and link`
							: `Add ${names(added)}`
						: `Unlink ${names(removed)}`;
	}

	const sentences: string[] = [];
	if (dissolves) {
		sentences.push(
			`Fewer than 2 sections selected. This unlinks all ${noun(named(model.home))}; lyrics stay as written.`
		);
	} else if (selected.length < 2) {
		sentences.push('Select at least 2 sections to link.');
	} else if (already) {
		sentences.push(`These ${noun(selected)} are already linked. Select another section to add.`);
	} else if (!comparison.comparable) {
		sentences.push(
			'These sections are too long to compare here. Every difference stays as written.'
		);
	} else {
		if (differing === 0) {
			if (sung.length > 1) sentences.push(`All ${noun(sung)} match.`);
		} else if (changing === 0) {
			sentences.push(
				`${lineCount(differing)} ${differing === 1 ? 'differs' : 'differ'}, none changing.`
			);
		} else if (changing === differing) {
			sentences.push(
				differing === 1 ? '1 line will change.' : `All ${differing} differing lines will change.`
			);
		} else {
			sentences.push(
				`${lineCount(changing)} will change. ${differing - changing} ${differing - changing === 1 ? 'stays' : 'stay'} as written.`
			);
		}
		if (filled.length > 0) sentences.push(`${names(filled)} will be filled.`);
		const hollow = selected.filter(
			(section) => comparison.empty.includes(section.id) && !filled.includes(section)
		);
		if (hollow.length > 0) {
			sentences.push(`${names(hollow)} ${hollow.length === 1 ? 'has' : 'have'} no lyrics.`);
		}
		const joining = added.filter((section) => !filled.includes(section));
		if (joining.length > 0) sentences.push(`${names(joining)} will be added.`);
		if (removed.length > 0) sentences.push(`${names(removed)} will be unlinked.`);
	}

	let outcome: string;
	if (dissolves) outcome = `Unlinked ${noun(named(model.home))}. Lyrics stayed as written.`;
	else {
		const parts: string[] = [];
		if (!managing) parts.push(`Linked ${noun(selected)}.`);
		else {
			if (added.length > 0) parts.push(`Added ${names(added)}.`);
			if (removed.length > 0) parts.push(`Unlinked ${names(removed)}.`);
		}
		if (changing > 0) parts.push(`Changed ${lineCount(changing)}.`);
		if (filled.length > 0) parts.push(`Filled ${names(filled)}.`);
		if (!plan.edits)
			parts.push(
				removed.length > 0 && added.length === 0
					? 'Lyrics stayed as written.'
					: 'No lyrics changed.'
			);
		outcome = parts.join(' ');
	}

	return {
		selected,
		comparable: comparison.comparable,
		rows,
		differing,
		changing,
		added,
		removed,
		filled,
		fillSources,
		fillFrom: fillSources.length > 0 ? source?.id : undefined,
		title: managing
			? `Linked ${sectionCount(named(model.home)).replace(/^\d+ /u, '')}`
			: selected.length > 1
				? `Link ${noun(selected)}`
				: 'Link sections',
		summary: sentences.join(' '),
		action,
		idle,
		valid,
		plan,
		outcome
	};
}

export interface ReviewFact {
	text: string;
	/** Nothing differs and nothing is empty, so nothing needs reading first. */
	identical: boolean;
}

/** `3 choruses, 2 lines differ`: the one fact an overview row states about a set. */
export function reviewFact(model: ReviewModel, linked: boolean): ReviewFact {
	const state = reviewState(
		model,
		linked ? model.units.filter((unit) => unit.home).map((unit) => unit.key) : model.initial
	);
	const count = sectionCount(state.selected);
	const empty = state.selected.filter((section) => section.empty);
	if (!state.comparable) return { text: `${count}, too long to compare`, identical: false };
	if (empty.length > 0 && !linked) {
		return {
			text: `${count}, ${empty.length === 1 ? `${empty[0]!.name} has` : `${empty.length} have`} no lyrics yet`,
			identical: false
		};
	}
	if (state.differing === 0) {
		return { text: `${count}, ${linked ? 'all match' : 'identical'}`, identical: true };
	}
	return {
		text: `${count}, ${lineCount(state.differing)} ${state.differing === 1 ? 'differs' : 'differ'}`,
		identical: false
	};
}
