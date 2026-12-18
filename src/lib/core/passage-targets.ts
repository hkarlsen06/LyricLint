// Rules: docs/subsystems/section-links.md.
interface ChangeMapping {
	mapPos(position: number, association?: number): number;
}
import type { TextEdit, TextRange } from '#lib/core/types.js';
import {
	coalescePassages,
	type PassageMember,
	type SharedPassage
} from '#lib/core/link-passages.js';

export interface PassageState {
	passages: SharedPassage[];
	detached: PassageMember[];
	/**
	 * Where the previous keystroke left a typing run, so the next one reaches the same copies.
	 * Editing context, not stored intent: the editor derives it from each transaction, and
	 * nothing here maps, saves, or restores it.
	 */
	run?: number;
}

const wordBefore = /[\p{L}\p{M}\p{N}]$/u;
const wordAfter = /^[\p{L}\p{M}\p{N}]/u;

/**
 * One insertion boundary has one owner, including the end of a shared word. `run` is the
 * caret a typing run stands at (`PassageState.run`); there the owner is the previous key's.
 */
export function insertionPassage(
	passages: readonly SharedPassage[],
	text: string,
	header: number,
	at: number,
	run?: number
): SharedPassage | undefined {
	const candidates = passages.flatMap((passage) => {
		const own = passage.members.find((member) => member.header === header);
		return own && own.from <= at && at <= own.to ? [{ passage, own }] : [];
	});
	const empty = candidates.filter(({ own }) => own.from === own.to);
	if (empty.length === 1) return empty[0]?.passage;
	if (empty.length > 1) return undefined;
	const inside = candidates.find(({ own }) => own.from < at && at < own.to);
	if (inside) return inside.passage;
	const left = candidates.find(({ own }) => own.to === at);
	// The previous key of this run ended here, in the passage ending here or in
	// none. Reading the neighbours afresh would hand the rest of the run to the
	// passage starting here: after `Take `, a line break fewer copies share.
	if (run === at) return left?.passage;
	// Appending a letter to a linked word keeps editing that word, even when
	// the following comma/ad-lib belongs only to this performance.
	if (wordBefore.test(text.slice(0, at))) return left?.passage;
	const right = candidates.find(({ own }) => own.from === at);
	if (wordAfter.test(text.slice(at, at + 2))) return right?.passage;
	// Fresh correspondence puts every boundary at a word edge, so two passages
	// meet here only after an edit, usually text typed onto one of them. One
	// that reaches every copy the other does, and more, is its likelier owner.
	if (left && right && left.passage.members.length > right.passage.members.length) {
		const reached = new Set(left.passage.members.map((member) => member.header));
		if (right.passage.members.every((member) => reached.has(member.header))) return left.passage;
	}
	return right?.passage ?? left?.passage;
}

/**
 * Translate the complete operation, never just the shared pieces of a replacement.
 * A peer qualifies only if every character and intervening boundary maps contiguously.
 * `insert` is the text an insertion adds. It decides where a line break lands in a
 * recipient and never who the recipients are, so a caller that only names them omits it.
 */
export function passageTargets(
	value: PassageState,
	text: string,
	header: number,
	range: TextRange,
	insert = ''
): PassageMember[] {
	const { passages, detached } = value;
	const crossesLocal = (header: number, range: TextRange) =>
		detached.some(
			(member) =>
				member.header === header &&
				((member.from <= range.from && range.to <= member.to) ||
					(range.from < member.to && member.from < range.to))
		);
	if (range.from === range.to) {
		const passage = insertionPassage(passages, text, header, range.from, value.run);
		const own = passage?.members.find((member) => member.header === header);
		if (!passage || !own) return [];
		// These copies took the previous key of this run, or emptied this position
		// together. Each takes this key too, or one would hold part of an edit.
		const continues = own.from === own.to || value.run === range.from;
		// Such a key can meet a copy's explicit local words where its shared words
		// end or begin. It lands beside them, and never inside.
		const beside = (local: PassageMember, member: PassageMember, at: number) =>
			continues &&
			local.from < local.to &&
			((at === local.from && at === member.to) || (at === local.to && at === member.from));
		// The typing copy and every recipient answer alike, so a run reaches the
		// same copies whichever of them holds the local words.
		const refused = (member: PassageMember, at: number) =>
			detached.some(
				(local) =>
					local.header === member.header &&
					local.from <= at &&
					at <= local.to &&
					!beside(local, member, at)
			);
		if (refused(own, range.from)) return [];
		// A break typed at a line end starts a line below that line. A recipient
		// whose version of the line trails words of its own keeps them on it.
		const endsLine =
			insert.startsWith('\n') && (range.from === text.length || text[range.from] === '\n');
		const ownLineEnd = (peer: number, at: number): number => {
			const found = text.indexOf('\n', at);
			const end = found < 0 ? text.length : found;
			// Only words the source has no part in, with no stored position among
			// them, may precede the break: anything else would reorder a connection.
			const claimed =
				passages.some((other) => {
					const member = other.members.find((candidate) => candidate.header === peer);
					if (!member) return false;
					if (member.from === member.to) return at < member.from && member.from <= end;
					return (
						other.members.some((candidate) => candidate.header === header) &&
						member.from < end &&
						at < member.to
					);
				}) ||
				detached.some(
					(member) =>
						member.header === peer &&
						member.from <= end &&
						at <= member.to &&
						// A continuing break passes whole local words like the copy's other own words.
						!(continues && member.from < member.to && at <= member.from && member.to <= end)
				);
			return claimed ? at : end;
		};
		return passage.members
			.filter((member) => member.header !== header)
			.flatMap((member) => {
				const mapped = member.from + range.from - own.from;
				if (refused(member, mapped)) return [];
				const at = endsLine ? ownLineEnd(member.header, mapped) : mapped;
				return [{ header: member.header, from: at, to: at }];
			});
	}
	if (crossesLocal(header, range)) return [];
	const pieces = passages
		.flatMap((passage) => {
			const own = passage.members.find((member) => member.header === header);
			return own && own.from < range.to && range.from < own.to ? [{ passage, own }] : [];
		})
		.sort((a, b) => a.own.from - b.own.from);
	const first = pieces[0];
	if (!first || first.own.from > range.from) return [];
	const peers = first.passage.members.filter((member) => member.header !== header);
	const targets: PassageMember[] = [];
	for (const peer of peers) {
		let cursor = range.from;
		let targetFrom: number | undefined;
		let targetTo: number | undefined;
		for (const { passage, own } of pieces) {
			if (own.from > cursor) break;
			const other = passage.members.find((member) => member.header === peer.header);
			if (!other) break;
			const start = Math.max(range.from, own.from);
			const end = Math.min(range.to, own.to);
			const from = other.from + start - own.from;
			const to = other.from + end - own.from;
			if (targetTo !== undefined && targetTo !== from) break;
			targetFrom ??= from;
			targetTo = to;
			cursor = end;
			if (cursor === range.to) break;
		}
		if (
			cursor === range.to &&
			targetFrom !== undefined &&
			targetTo !== undefined &&
			text.slice(targetFrom, targetTo) === text.slice(range.from, range.to) &&
			!crossesLocal(peer.header, { from: targetFrom, to: targetTo })
		) {
			targets.push({ header: peer.header, from: targetFrom, to: targetTo });
		}
	}
	return targets;
}

/**
 * Map stored intent through any edit, splitting only where the operation touched it.
 * Never infer a new connection between passages. Copies of one old passage may
 * separate into smaller groups; untouched copies remain connected to each other.
 */
export function mapPassageState(
	value: PassageState,
	changes: ChangeMapping,
	edits: readonly TextEdit[],
	before: string,
	after: string,
	mapEmpty?: (member: PassageMember) => PassageMember
): PassageState {
	const passages: SharedPassage[] = [];
	const groupEqual = (members: PassageMember[]) => {
		const versions = new Map<string, PassageMember[]>();
		for (const member of members) {
			if (member.from > member.to) continue;
			const text = after.slice(member.from, member.to);
			const version = versions.get(text) ?? [];
			version.push(member);
			versions.set(text, version);
		}
		for (const members of versions.values()) {
			if (members.length >= 2) passages.push({ members });
		}
	};
	for (const passage of value.passages) {
		const length = passage.members[0]!.to - passage.members[0]!.from;
		const cuts = new Set([0, length]);
		const insertions = new Set<number>();
		for (const member of passage.members) {
			for (const edit of edits) {
				if (member.to < edit.from || edit.to < member.from) continue;
				cuts.add(Math.max(0, Math.min(length, edit.from - member.from)));
				cuts.add(Math.max(0, Math.min(length, edit.to - member.from)));
				if (
					edit.from === edit.to &&
					insertionPassage(value.passages, before, member.header, edit.from, value.run) === passage
				) {
					insertions.add(edit.from - member.from);
				}
			}
		}
		const points = [...cuts].sort((a, b) => a - b);
		for (let index = 1; index < points.length; index++) {
			const start = points[index - 1]!;
			const end = points[index]!;
			groupEqual(
				passage.members.flatMap((member) => {
					const from = member.from + start;
					const to = member.from + end;
					// A replacement reaching outside this chunk cannot be apportioned
					// between it and its neighbours by guessing at replacement lengths.
					if (
						edits.some(
							(edit) => edit.from < to && from < edit.to && (edit.from < from || edit.to > to)
						)
					)
						return [];
					return [
						{
							header: changes.mapPos(member.header, 1),
							from: changes.mapPos(from, 1),
							to: changes.mapPos(to, -1)
						}
					];
				})
			);
		}
		if (length === 0) insertions.add(0);
		for (const offset of insertions) {
			groupEqual(
				passage.members.flatMap((member) => {
					const at = member.from + offset;
					if (length === 0 && mapEmpty) return [mapEmpty(member)];
					// A stored empty position follows the text before it. An edit that
					// removes or replaces that text ends the position in this copy.
					// Mapped on, it would stand at the caret of a rewrite only this
					// copy received and hand the rest of that run to the other copies.
					if (length === 0 && edits.some((edit) => edit.from < at && at <= edit.to)) return [];
					return [
						{
							header: changes.mapPos(member.header, 1),
							from: changes.mapPos(at, -1),
							to: changes.mapPos(at, 1)
						}
					];
				})
			);
		}
	}
	const detached = value.detached.map((member) =>
		member.from === member.to && mapEmpty
			? mapEmpty(member)
			: {
					header: changes.mapPos(member.header, 1),
					from: changes.mapPos(member.from, -1),
					to: changes.mapPos(member.to, 1)
				}
	);
	return {
		passages: excludeDetachedPoints(coalescePassages(passages, detached), detached),
		detached
	};
}

/**
 * An explicit local insertion point keeps ownership when nearby text is deleted. The edge
 * of local words is outside them, so a position emptied there stays with its copies.
 */
function excludeDetachedPoints(
	passages: readonly SharedPassage[],
	detached: readonly PassageMember[]
): SharedPassage[] {
	return passages
		.map((passage) => ({
			members: passage.members.filter(
				(member) =>
					member.from !== member.to ||
					!detached.some(
						(local) =>
							local.header === member.header &&
							(local.from === local.to
								? local.from === member.from
								: local.from < member.from && member.from < local.to)
					)
			)
		}))
		.filter((passage) => passage.members.length >= 2);
}

/**
 * Text a transfer installs is shared. A local range that grew over it in mapping, because
 * the text landed at its edge, gives it back and keeps exactly its own words.
 */
function releaseTransferred(
	detached: readonly PassageMember[],
	installed: readonly PassageMember[]
): PassageMember[] {
	return detached.map((local) => {
		let { from, to } = local;
		for (const range of installed) {
			if (range.header !== local.header || range.to <= from || to <= range.from) continue;
			if (range.from <= from && range.to < to) from = range.to;
			else if (from < range.from && to <= range.to) to = range.from;
		}
		return { ...local, from, to };
	});
}

/** Remove only the addressed occurrence and retain its peers and both shared sides. */
function removeOccurrence(stored: readonly SharedPassage[], range: PassageMember): SharedPassage[] {
	const passages: SharedPassage[] = [];
	for (const passage of stored) {
		const own = passage.members.find((member) => member.header === range.header);
		if (
			!own ||
			own.to < range.from ||
			range.to < own.from ||
			(range.from !== range.to && (own.to === range.from || own.from === range.to))
		) {
			passages.push(passage);
			continue;
		}
		const start = Math.max(0, range.from - own.from);
		const end = Math.min(own.to - own.from, range.to - own.from);
		if (start > 0)
			passages.push({
				members: passage.members.map((member) => ({ ...member, to: member.from + start }))
			});
		const others = passage.members
			.filter((member) => member.header !== range.header)
			.map((member) => ({ ...member, from: member.from + start, to: member.from + end }));
		if (others.length >= 2) passages.push({ members: others });
		if (end < own.to - own.from)
			passages.push({
				members: passage.members.map((member) => ({ ...member, from: member.from + end }))
			});
	}
	return passages;
}

export function detachPassageRange(value: PassageState, range: PassageMember): PassageState {
	const passages = removeOccurrence(value.passages, range);
	const detached = [...value.detached, range].sort(
		(a, b) => a.header - b.header || a.from - b.from
	);
	const merged: PassageMember[] = [];
	for (const member of detached) {
		const previous = merged.at(-1);
		if (previous?.header === member.header && previous.to >= member.from)
			previous.to = Math.max(previous.to, member.to);
		else merged.push({ ...member });
	}
	return { passages: coalescePassages(passages, merged), detached: merged };
}

/**
 * Complete one known mirrored operation after mapping the transaction. A replacement
 * crossing several old passages becomes one new passage for exactly its recipients.
 * Member ranges describe the operation before the changes; value is already mapped.
 */
export function applyPassageTransfer(
	value: PassageState,
	changes: ChangeMapping,
	members: readonly PassageMember[],
	reconnect = false
): PassageState {
	if (members.length < 2) return value;
	const mapped = members.map((member) => ({
		header: changes.mapPos(member.header, 1),
		from: changes.mapPos(member.from, -1),
		to: changes.mapPos(member.to, 1)
	}));
	let passages = value.passages;
	for (const member of mapped) {
		// Keep these cuts until the replacement is installed; merging now would
		// close a zero-width cut made for an earlier recipient.
		passages = removeOccurrence(passages, member);
		// An emptied old passage at the replacement boundary has been subsumed
		// by this operation. Keeping both would give a later insertion two owners.
		passages = passages
			.map((passage) => ({
				members: passage.members.filter(
					(own) =>
						own.header !== member.header ||
						own.from !== own.to ||
						own.from < member.from ||
						own.from > member.to
				)
			}))
			.filter((passage) => passage.members.length >= 2);
	}
	// Detaching a zero-width occurrence can leave an empty position for its
	// other peers. Remove these after EVERY recipient has been processed, so a
	// later recipient cannot recreate a subset placeholder beside the full one.
	passages = passages
		.map((passage) => ({
			members: passage.members.filter(
				(member) =>
					member.from !== member.to ||
					!mapped.some(
						(range) =>
							range.header === member.header && range.from <= member.from && member.to <= range.to
					)
			)
		}))
		.filter((passage) => passage.members.length >= 2);
	const detached = reconnect
		? clearPassageExclusions(value.detached, mapped)
		: releaseTransferred(value.detached, mapped);
	return {
		passages: excludeDetachedPoints(
			coalescePassages([...passages, { members: mapped }], detached),
			detached
		),
		detached
	};
}

/** An explicit reconnection retires only the local exceptions it actually covers. */
export function clearPassageExclusions(
	detached: readonly PassageMember[],
	ranges: readonly PassageMember[]
): PassageMember[] {
	let kept = [...detached];
	for (const range of ranges) {
		kept = kept.flatMap((member) => {
			if (member.header !== range.header || member.to < range.from || range.to < member.from)
				return [member];
			return [
				...(member.from < range.from ? [{ ...member, to: range.from }] : []),
				...(range.to < member.to ? [{ ...member, from: range.to }] : [])
			];
		});
	}
	return kept;
}
