import { charDiffSegments, MAX_EDIT_DISTANCE, myersOps, type DiffOp } from './char-diff.js';

/*
 * Bringing a draft's later changes into an export that was edited by hand.
 *
 * An export is generated from the draft and then edited on its own, so there
 * are three texts: what the draft generated when the edits were made (`base`),
 * the edited output (`mine`), and what the draft generates now (`theirs`). A
 * line only the draft changed takes the draft's wording, a line only the
 * output changed keeps the output's, and a line both changed keeps the
 * output's and is reported, because that edit is the deliberate one and the
 * draft's wording is always a press away.
 *
 * Lines first, because lyrics are lines and "line 12 was updated" is something
 * a transcriber can check at a glance. Characters second, inside one line both
 * sides touched: a quote mark restyled in the output and a word fixed in the
 * draft are two changes to one line, not a disagreement.
 */

/** A stretch the draft changed that the output had changed too. The output's lines stay. */
export interface ExportConflict {
	/** The output's own lines, as they stand in the merged text. Never empty. */
	mine: readonly string[];
	/** What the draft generates there now. Empty when the draft dropped the lines. */
	theirs: readonly string[];
	/** Zero-based line of the merged text where `mine` starts. */
	line: number;
	/** Zero-based line of `accounted` where the held-back stretch starts. */
	at: number;
	/** How many lines of `accounted` the stretch holds. */
	held: number;
}

export interface ExportMerge {
	/** The edited output with the draft's changes brought in. */
	text: string;
	/** One-based lines of `text` that now carry a change from the draft. */
	lines: number[];
	/** Lines the draft dropped that were dropped from the output with it. */
	removed: number;
	conflicts: ExportConflict[];
	/**
	 * The generated output this result has answered for: the draft's current
	 * output, with each conflict's stretch held at its old wording so the same
	 * conflict is found again until it is answered.
	 */
	accounted: string;
}

function same(left: readonly string[], right: readonly string[]): boolean {
	return left.length === right.length && left.every((line, index) => line === right[index]);
}

/** One run of lines a side changed: `base[from, to)` became `lines`. */
interface Hunk {
	from: number;
	to: number;
	lines: string[];
}

function hunks(ops: readonly DiffOp[], changed: readonly string[]): Hunk[] {
	const list: Hunk[] = [];
	let oldIndex = 0;
	let newIndex = 0;
	let open: Hunk | undefined;
	for (const op of ops) {
		if (op === 'eq') {
			open = undefined;
			oldIndex += 1;
			newIndex += 1;
			continue;
		}
		if (!open) {
			open = { from: oldIndex, to: oldIndex, lines: [] };
			list.push(open);
		}
		if (op === 'del') {
			oldIndex += 1;
			open.to = oldIndex;
		} else {
			open.lines.push(changed[newIndex]!);
			newIndex += 1;
		}
	}
	return list;
}

/**
 * Whether two changes from different sides are about the same lines. Changed
 * lines that only neighbour each other are separate answers, and so is a line
 * added at the edge of a change. Two additions at one point are not: nothing
 * says which comes first.
 */
function collide(left: Pick<Hunk, 'from' | 'to'>, right: Pick<Hunk, 'from' | 'to'>): boolean {
	const leftEmpty = left.from === left.to;
	const rightEmpty = right.from === right.to;
	if (leftEmpty && rightEmpty) return left.from === right.from;
	if (leftEmpty) return right.from < left.from && left.from < right.to;
	if (rightEmpty) return left.from < right.from && right.from < left.to;
	return left.from < right.to && right.from < left.to;
}

/** One side's reading of `base[from, to)` after its own changes there. */
function reading(
	base: readonly string[],
	from: number,
	to: number,
	changes: readonly Hunk[]
): string[] {
	const lines: string[] = [];
	let at = from;
	for (const change of changes) {
		lines.push(...base.slice(at, change.from), ...change.lines);
		at = change.to;
	}
	lines.push(...base.slice(at, to));
	return lines;
}

interface LineEdit {
	from: number;
	to: number;
	insert: string;
}

function lineEdits(base: string, changed: string): LineEdit[] {
	const edits: LineEdit[] = [];
	let offset = 0;
	for (const segment of charDiffSegments(base, changed)) {
		if (segment.kind === 'shared') offset += segment.text.length;
		else {
			edits.push({ from: offset, to: offset + segment.deleted.length, insert: segment.inserted });
			offset += segment.deleted.length;
		}
	}
	return edits;
}

/**
 * One line both sides changed, merged by character where the two changes keep
 * clear of each other. Changes that overlap or touch are a real disagreement:
 * ` (Yeah)` added at a line's end here and `!` added there have no right order.
 */
function mergeLine(base: string, mine: string, theirs: string): string | undefined {
	const mineEdits = lineEdits(base, mine);
	const theirEdits = lineEdits(base, theirs);
	for (const left of mineEdits)
		for (const right of theirEdits)
			if (left.from <= right.to && right.from <= left.to) return undefined;
	let text = base;
	for (const edit of [...mineEdits, ...theirEdits].sort((left, right) => right.from - left.from))
		text = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
	return text;
}

/**
 * The edited output with the draft's changes since `base` brought in, or
 * undefined when the texts are too far apart to line up, which is the honest
 * answer for an output that was replaced wholesale.
 */
export function mergeExport(base: string, mine: string, theirs: string): ExportMerge | undefined {
	const baseLines = base.split('\n');
	const mineLines = mine.split('\n');
	const theirLines = theirs.split('\n');
	const mineOps = myersOps(
		baseLines.length,
		mineLines.length,
		(oldIndex, newIndex) => baseLines[oldIndex] === mineLines[newIndex],
		MAX_EDIT_DISTANCE
	);
	const theirOps = myersOps(
		baseLines.length,
		theirLines.length,
		(oldIndex, newIndex) => baseLines[oldIndex] === theirLines[newIndex],
		MAX_EDIT_DISTANCE
	);
	if (!mineOps || !theirOps) return undefined;
	const mineHunks = hunks(mineOps, mineLines);
	const theirHunks = hunks(theirOps, theirLines);

	const out: string[] = [];
	const accounted: string[] = [];
	const lines: number[] = [];
	const conflicts: ExportConflict[] = [];
	let removed = 0;

	const takeTheirs = (was: readonly string[], now: readonly string[]): void => {
		if (!same(was, now)) {
			if (now.length === 0) removed += was.length;
			for (let index = 0; index < now.length; index += 1) lines.push(out.length + index + 1);
		}
		out.push(...now);
		accounted.push(...now);
	};
	const keepMine = (kept: readonly string[], now: readonly string[]): void => {
		out.push(...kept);
		accounted.push(...now);
	};
	const conflict = (
		was: readonly string[],
		kept: readonly string[],
		now: readonly string[]
	): void => {
		// Lines taken out of the output on purpose have no use for the draft's
		// later wording, so there is nothing to ask.
		if (kept.length === 0) return keepMine(kept, now);
		conflicts.push({
			mine: [...kept],
			theirs: [...now],
			line: out.length,
			at: accounted.length,
			held: was.length
		});
		out.push(...kept);
		accounted.push(...was);
	};
	const settle = (
		was: readonly string[],
		kept: readonly string[],
		now: readonly string[]
	): void => {
		if (same(kept, was)) return takeTheirs(was, now);
		if (same(now, was) || same(kept, now)) return keepMine(kept, now);
		if (was.length !== kept.length || was.length !== now.length) return conflict(was, kept, now);
		// The same number of lines on every side: answer each line on its own, so
		// one disputed line does not hold back its neighbours.
		for (let index = 0; index < was.length; index += 1) {
			const [wasLine, keptLine, nowLine] = [was[index]!, kept[index]!, now[index]!];
			if (keptLine === wasLine) takeTheirs([wasLine], [nowLine]);
			else if (nowLine === wasLine || keptLine === nowLine) keepMine([keptLine], [nowLine]);
			else {
				const merged = mergeLine(wasLine, keptLine, nowLine);
				if (merged === undefined) conflict([wasLine], [keptLine], [nowLine]);
				else {
					lines.push(out.length + 1);
					out.push(merged);
					accounted.push(nowLine);
				}
			}
		}
	};

	// Changes are answered in song order. One that meets nothing from the other
	// side is settled alone; ones that collide are settled together over the
	// lines they cover between them.
	let at = 0;
	let mineAt = 0;
	let theirsAt = 0;
	const first = (hunk: Hunk | undefined): number =>
		hunk ? hunk.from * 2 + (hunk.from === hunk.to ? 0 : 1) : Infinity;
	while (mineAt < mineHunks.length || theirsAt < theirHunks.length) {
		const ours: Hunk[] = [];
		const others: Hunk[] = [];
		if (first(mineHunks[mineAt]) <= first(theirHunks[theirsAt])) ours.push(mineHunks[mineAt++]!);
		else others.push(theirHunks[theirsAt++]!);
		for (let grew = true; grew;) {
			grew = false;
			const nextMine = mineHunks[mineAt];
			if (nextMine && others.some((other) => collide(nextMine, other))) {
				ours.push(nextMine);
				mineAt += 1;
				grew = true;
			}
			const nextTheirs = theirHunks[theirsAt];
			if (nextTheirs && ours.some((own) => collide(own, nextTheirs))) {
				others.push(nextTheirs);
				theirsAt += 1;
				grew = true;
			}
		}
		const from = Math.min(...[...ours, ...others].map((hunk) => hunk.from));
		const to = Math.max(...[...ours, ...others].map((hunk) => hunk.to));
		for (const line of baseLines.slice(at, from)) {
			out.push(line);
			accounted.push(line);
		}
		settle(
			baseLines.slice(from, to),
			reading(baseLines, from, to, ours),
			reading(baseLines, from, to, others)
		);
		at = to;
	}
	for (const line of baseLines.slice(at)) {
		out.push(line);
		accounted.push(line);
	}
	return { text: out.join('\n'), lines, removed, conflicts, accounted: accounted.join('\n') };
}

/**
 * One conflict answered, whichever way: the draft's lines take their place in
 * what the output has answered for, and the conflicts after it move with them.
 */
export function accountConflict(
	accounted: string,
	conflicts: readonly ExportConflict[],
	answered: ExportConflict
) {
	const lines = accounted.split('\n');
	lines.splice(answered.at, answered.held, ...answered.theirs);
	const shift = answered.theirs.length - answered.held;
	return {
		accounted: lines.join('\n'),
		conflicts: conflicts
			.filter((conflict) => conflict !== answered)
			.map((conflict) =>
				conflict.at > answered.at ? { ...conflict, at: conflict.at + shift } : conflict
			)
	};
}

/**
 * Where a conflict's lines sit in the output as it stands, as whole lines,
 * nearest the line they were last seen on. Undefined once they were edited.
 */
export function locateConflict(
	text: string,
	conflict: ExportConflict
): { from: number; to: number; line: number } | undefined {
	const block = conflict.mine.join('\n');
	let best: { from: number; to: number; line: number } | undefined;
	let line = 0;
	let offset = 0;
	while (offset <= text.length) {
		const end = offset + block.length;
		if (
			text.startsWith(block, offset) &&
			(end === text.length || text[end] === '\n') &&
			(!best || Math.abs(line - conflict.line) < Math.abs(best.line - conflict.line))
		)
			best = { from: offset, to: end, line };
		const next = text.indexOf('\n', offset);
		if (next === -1) break;
		offset = next + 1;
		line += 1;
	}
	return best;
}
