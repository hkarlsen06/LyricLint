// Rules: docs/subsystems/diagnostics.md (*A fix that repeats offers its batch*).
import type { AtomicDocumentEdit, Diagnostic, DiagnosticFix, TextEdit } from '#lib/core/types.js';

/**
 * What a batch reached from Review's open row covers. `places` are the row's
 * listed lines, the whole of what its press can reach, whatever the fix;
 * `without` are the lines the reader unticked.
 */
export interface FixBatchScope {
	places?: readonly Diagnostic[];
	without?: readonly Diagnostic[];
}

/** The batch button beside a fix. */
export interface FixBatch {
	/** The places its press changes. None disables the button. */
	count: number;
	/** What it reads: `Fix all 5`, or `Fix 3` once the reader unticked two lines. */
	label: string;
	/** What it reads with every line ticked. The button stays this wide. */
	widest: string;
	/**
	 * The batch is gone and only its slot is kept: the open row fell to one
	 * place, and the controls beside the button must not slide into its place.
	 */
	held?: true;
}

/**
 * Name a batch of `count` places out of the `total` it could reach.
 *
 * `Fix all` is a fix reviewed as safe everywhere it appears: over a row's
 * listed lines where there are any, over the document where there are none.
 * `Apply to all` is any other fix, offered only over lines the reader can see
 * and untick. A lone place has no batch: the fix beside it is already that.
 * `carried` counts the linked copies the press also writes on lines the row
 * does not list. They add to the number it reads and never make a batch of a
 * lone place.
 */
export function describeFixBatch(
	fix: DiagnosticFix,
	count: number,
	total: number,
	carried: { count: number; total: number } = { count: 0, total: 0 }
): FixBatch | undefined {
	if (total < 2) return undefined;
	const safe = fix.kind === 'safe';
	const written = count + carried.count;
	const reach = total + carried.total;
	const widest = safe ? `Fix all ${reach}` : `Apply to all ${reach}`;
	const partial = safe ? `Fix ${written}` : `Apply to ${written}`;
	return { count: written, label: count === total ? widest : partial, widest };
}

/** Where a fix would be written again by the document's section links. */
export type LinkedCopies = (edit: AtomicDocumentEdit) => readonly TextEdit[];

/**
 * How section links tie a row's places, for one fix. A linked copy is written
 * with the line it copies, so the row ticks, draws and writes the two as one.
 */
export interface LinkedPlaces {
	/** The other listed places that change with a place. A place of its own has no entry. */
	partners: ReadonlyMap<Diagnostic, readonly Diagnostic[]>;
	/** Where a place's fix is written again on a line the row does not list. */
	carried: ReadonlyMap<Diagnostic, readonly TextEdit[]>;
}

const sameEdit = (left: TextEdit, right: TextEdit) =>
	left.from === right.from && left.to === right.to && left.insert === right.insert;
// As `collectFixes` arbitrates: overlapping ranges, or two insertions at one offset.
const editsCollide = (left: TextEdit, right: TextEdit) =>
	left.from === left.to && right.from === right.to
		? left.from === right.from
		: left.from < right.to && right.from < left.to;

/** The fix a place carries for this change: same kind, same label. */
const fixAt = (place: Diagnostic, fix: DiagnosticFix) =>
	place.fixes?.find((candidate) => candidate.kind === fix.kind && candidate.label === fix.label);

/**
 * Tie the places whose fixes a section link writes together.
 *
 * Two places are tied when a lone press of one would write the other's fix
 * too, edit for edit. Ties join up, so three copies of a line are one set. A
 * copy the press reaches that is no listed place's fix, because its finding is
 * ignored or filtered away, is that place's `carried`.
 */
export function linkPlaces(
	places: readonly Diagnostic[],
	fix: DiagnosticFix,
	copiesOf: LinkedCopies
): LinkedPlaces {
	const fixes = places.flatMap((place) => {
		const own = fixAt(place, fix);
		return own ? [{ place, edits: own.edit.edits, copies: copiesOf(own.edit) }] : [];
	});
	const set = new Map<Diagnostic, Diagnostic[]>();
	const carried = new Map<Diagnostic, readonly TextEdit[]>();
	for (const source of fixes) {
		if (!source.copies.length) continue;
		const listed: TextEdit[] = [];
		for (const other of fixes) {
			if (
				other === source ||
				!other.edits.every((edit) => source.copies.some((copy) => sameEdit(copy, edit)))
			)
				continue;
			listed.push(...other.edits);
			const joined = [
				...new Set([
					...(set.get(source.place) ?? [source.place]),
					...(set.get(other.place) ?? [other.place])
				])
			];
			for (const member of joined) set.set(member, joined);
		}
		const unlisted = source.copies.filter((copy) => !listed.some((edit) => sameEdit(edit, copy)));
		if (unlisted.length) carried.set(source.place, unlisted);
	}
	const partners = new Map<Diagnostic, readonly Diagnostic[]>();
	for (const [place, members] of set)
		partners.set(
			place,
			members.filter((member) => member !== place)
		);
	return { partners, carried };
}

/**
 * A batch's one edit, with every copy its fixes' section links carry them to.
 *
 * A batch spread over several sections has no single source, so the editor
 * carries none of it: a copy left out would stop being a copy. Each fix knows
 * its own place, so its copies are written out here, in the same edit and the
 * same undo step. A copy that is already one of the batch's edits is written
 * once, and one that collides with them gives way to the fix written there.
 */
export function carryToLinkedCopies(
	edit: AtomicDocumentEdit,
	fixes: readonly DiagnosticFix[],
	copiesOf: LinkedCopies
) {
	const edits = [...edit.edits];
	const carried: TextEdit[] = [];
	for (const fix of fixes) {
		for (const copy of copiesOf(fix.edit)) {
			if (edits.some((written) => sameEdit(written, copy) || editsCollide(written, copy))) continue;
			edits.push(copy);
			carried.push(copy);
		}
	}
	if (!carried.length) return { edit, carried };
	edits.sort((left, right) => left.from - right.from || left.to - right.to);
	return { edit: { ...edit, edits }, carried };
}
