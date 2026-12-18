// Rules: docs/subsystems/section-links.md. Read it before changing this file, and update it with any behavior change.
import type { PassageBody, PassageMember } from './link-passages.js';

/**
 * The comparison a writer reads before tying sections together: one lyric, top
 * to bottom, where a line every copy sings is a single row and a line the
 * copies sing differently is a row holding each wording once.
 *
 * It is a reading aid and an answer sheet, never editing intent. What stays in
 * step after linking is decided by `alignPassages` from the words themselves;
 * this only arranges the same text so a person can see where the copies part,
 * and turns "use this wording" into the smallest honest edit.
 *
 * Lines rather than the aligner's word runs, for two reasons the review surface
 * it replaced taught the hard way. A run is whatever every member happens to
 * share, so one short Intro among three choruses turned three chorus lines into
 * a single difference with a typo buried inside it; and a rewritten line with
 * one word left in common came out as two differences that could be answered
 * separately into a line nobody sang. A lyric line is the unit a transcriber
 * reads, compares and corrects.
 */

/** One piece of a line, cut where it parts from the wording it is read against. */
export interface ComparePart {
	text: string;
	differs: boolean;
}

/** One way a line is sung, and the members that sing it exactly so. */
export interface CompareWording {
	text: string;
	/** In the order the members were given, which is document order. */
	headers: number[];
	/** Where the line sits in each of those members, ends trimmed. */
	lines: PassageMember[];
	parts: ComparePart[];
}

export interface CompareRow {
	/** One entry where every member that has the line agrees; never empty. */
	wordings: CompareWording[];
	/** Members with lyrics whose lyrics have no line here. */
	missing: number[];
}

export interface SectionComparison {
	rows: CompareRow[];
	/** Members with no lyrics at all. They are filled, never compared. */
	empty: number[];
	/** False when a member is too long to arrange; `rows` is then empty. */
	comparable: boolean;
}

/** A step of one wording becoming another, in the order it is read. */
export interface CompareChange {
	text: string;
	kind: 'same' | 'del' | 'ins';
}

/** What makes every copy of a row read like the chosen wording. */
export interface RowUnification {
	/** The words every listed range ends up holding. */
	text: string;
	/** One range per member that has the line, before the edit. */
	ranges: PassageMember[];
}

/**
 * Past this a section is a pasted document rather than a song part, and the
 * quadratic arrangement is not worth running to say so. The linking aligner has
 * its own ceilings; this one only keeps the picture from being drawn.
 */
const MAX_LINES = 400;
const MAX_CELLS = 400_000;

/** Two lines sharing fewer of their words than this are different lines. */
const SAME_LINE = 0.45;

// Scripts written without spaces are read a character at a time, or a line of
// them would be one token and every correction would repaint the whole line.
const READ =
	/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]|\s+|[\p{L}\p{M}\p{N}]+(?:['’\-‐‑][\p{L}\p{M}\p{N}]+)*|[^\s\p{L}\p{M}\p{N}]/gu;
// What an edit may address: the aligner's own idea of a word, whole. A range
// that began inside one would be a connection no later alignment can restate.
const ADDRESS = /\s+|[\p{L}\p{M}\p{N}]+(?:['’\-‐‑][\p{L}\p{M}\p{N}]+)*|[^\s\p{L}\p{M}\p{N}]/gu;
const WORD = /[\p{L}\p{M}\p{N}]/u;

const tokenCache = new Map<string, readonly string[]>();
const wordCache = new Map<string, readonly string[]>();

function tokens(text: string): readonly string[] {
	let cached = tokenCache.get(text);
	if (!cached) {
		cached = text.match(READ) ?? [];
		if (tokenCache.size > 4096) tokenCache.clear();
		tokenCache.set(text, cached);
	}
	return cached;
}

function words(text: string): readonly string[] {
	let cached = wordCache.get(text);
	if (!cached) {
		cached = tokens(text)
			.filter((token) => WORD.test(token))
			.map((token) => token.toLocaleLowerCase());
		if (wordCache.size > 4096) wordCache.clear();
		wordCache.set(text, cached);
	}
	return cached;
}

function lcsTable(left: readonly string[], right: readonly string[]): Uint16Array[] {
	const table = Array.from({ length: left.length + 1 }, () => new Uint16Array(right.length + 1));
	for (let i = left.length - 1; i >= 0; i -= 1) {
		for (let j = right.length - 1; j >= 0; j -= 1) {
			table[i]![j] =
				left[i] === right[j]
					? table[i + 1]![j + 1]! + 1
					: Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
		}
	}
	return table;
}

/** The share of their words two lines have in common, in order. */
function similarity(left: string, right: string): number {
	if (left === right) return 1;
	const a = words(left);
	const b = words(right);
	if (a.length === 0 || b.length === 0) return 0;
	return (2 * lcsTable(a, b)[0]![0]!) / (a.length + b.length);
}

/** The tokens two lists hold in common, in order, as a mark on each list. */
function pairTokens(left: readonly string[], right: readonly string[]) {
	const table = lcsTable(left, right);
	const kept = { left: left.map(() => false), right: right.map(() => false) };
	let i = 0;
	let j = 0;
	while (i < left.length && j < right.length) {
		if (left[i] === right[j]) {
			kept.left[i] = true;
			kept.right[j] = true;
			i += 1;
			j += 1;
		} else if (table[i + 1]![j]! >= table[i]![j + 1]!) i += 1;
		else j += 1;
	}
	return kept;
}

const isSpace = (token: string): boolean => !token.trim();

/**
 * Which tokens of each wording are not in every other wording of the row.
 *
 * Measured against what all of them share rather than against one of them, so
 * no wording is the reference the others are corrected towards: with three ways
 * to sing a line, each shows exactly the words that are its own. Spaces are
 * never evidence. They take the mark of the words either side, so `I won't` is
 * one highlight and a lone space is never painted.
 */
function ownMarks(lists: readonly (readonly string[])[]): boolean[][] {
	const inked = lists.map((list) => list.filter((token) => !isSpace(token)));
	let common = inked[0] ?? [];
	for (const other of inked.slice(1)) {
		const kept = pairTokens(common, other).left;
		common = common.filter((_, index) => kept[index]);
	}
	return lists.map((list, member) => {
		const kept = pairTokens(inked[member]!, common).left;
		let ink = 0;
		const marks = list.map((token) => (isSpace(token) ? false : !kept[ink++]));
		list.forEach((token, index) => {
			if (!isSpace(token)) return;
			marks[index] = index > 0 && index < list.length - 1 && marks[index - 1]! && marks[index + 1]!;
		});
		return marks;
	});
}

function partsOf(text: readonly string[], differs: readonly boolean[]): ComparePart[] {
	const parts: ComparePart[] = [];
	text.forEach((token, index) => {
		const last = parts.at(-1);
		if (last && last.differs === differs[index]) last.text += token;
		else parts.push({ text: token, differs: differs[index]! });
	});
	return parts;
}

/**
 * One wording rewritten into another, for the inline diff a pending choice draws.
 *
 * The words both hold are the frame; what stands between two of them is replaced
 * as one piece, outgoing first, so a rewritten phrase reads as one strike and one
 * insertion rather than alternating word by word. Space the two sides share at
 * the edges of a piece stays outside it, so neither mark swallows the gap
 * beside a word that did not change.
 */
export function wordingChange(from: string, to: string): CompareChange[] {
	const left = tokens(from);
	const right = tokens(to);
	const leftInk = left.filter((token) => !isSpace(token));
	const rightInk = right.filter((token) => !isSpace(token));
	const kept = pairTokens(leftInk, rightInk);
	const changes: CompareChange[] = [];
	const push = (kind: CompareChange['kind'], text: string) => {
		if (!text) return;
		const last = changes.at(-1);
		if (last && last.kind === kind) last.text += text;
		else changes.push({ kind, text });
	};
	// Everything up to the next word both sides keep, spaces included.
	const gap = (
		list: readonly string[],
		marks: readonly boolean[],
		at: { token: number; ink: number }
	) => {
		let text = '';
		while (at.token < list.length) {
			const token = list[at.token]!;
			if (!isSpace(token)) {
				if (marks[at.ink]) break;
				at.ink += 1;
			}
			text += token;
			at.token += 1;
		}
		return text;
	};
	const i = { token: 0, ink: 0 };
	const j = { token: 0, ink: 0 };
	while (i.token < left.length || j.token < right.length) {
		const removed = gap(left, kept.left, i);
		const added = gap(right, kept.right, j);
		if (removed === added) push('same', removed);
		else {
			let head = 0;
			const limit = Math.min(removed.length, added.length);
			while (head < limit && removed[head] === added[head] && !removed[head]!.trim()) head += 1;
			let tail = 0;
			while (
				tail < limit - head &&
				removed[removed.length - 1 - tail] === added[added.length - 1 - tail] &&
				!removed[removed.length - 1 - tail]!.trim()
			)
				tail += 1;
			push('same', removed.slice(0, head));
			push('del', removed.slice(head, removed.length - tail));
			push('ins', added.slice(head, added.length - tail));
			push('same', removed.slice(removed.length - tail));
		}
		if (i.token < left.length) {
			push('same', left[i.token]!);
			i.token += 1;
			i.ink += 1;
			j.token += 1;
			j.ink += 1;
		}
	}
	return changes;
}

interface Line extends PassageMember {
	text: string;
}

function linesOf(member: PassageBody): Line[] {
	const lines: Line[] = [];
	let offset = member.from;
	for (const raw of member.text.split('\n')) {
		const text = raw.trim();
		if (text) {
			const from = offset + raw.indexOf(text);
			lines.push({ header: member.header, from, to: from + text.length, text });
		}
		offset += raw.length + 1;
	}
	return lines;
}

/**
 * Arrange the members' lines into rows.
 *
 * Members join one at a time, in the order given. Each new member's lines are
 * matched to the rows so far by the most words kept in common, in order, which
 * is the same question a person answers when they hold two choruses side by
 * side. A line with no partner opens a row of its own where it stands.
 */
export function compareSections(members: readonly PassageBody[]): SectionComparison {
	const bodies = members.map((member) => ({ header: member.header, lines: linesOf(member) }));
	const empty = bodies.filter((body) => body.lines.length === 0).map((body) => body.header);
	const sung = bodies.filter((body) => body.lines.length > 0);
	if (sung.some((body) => body.lines.length > MAX_LINES)) {
		return { rows: [], empty, comparable: false };
	}
	let rows: Line[][] = (sung[0]?.lines ?? []).map((line) => [line]);
	for (const body of sung.slice(1)) {
		const lines = body.lines;
		if (rows.length * lines.length > MAX_CELLS) return { rows: [], empty, comparable: false };
		const score = (row: readonly Line[], line: Line): number => {
			let best = 0;
			const seen = new Set<string>();
			for (const cell of row) {
				if (seen.has(cell.text)) continue;
				seen.add(cell.text);
				best = Math.max(best, similarity(cell.text, line.text));
			}
			return best >= SAME_LINE ? best : -1;
		};
		const matches = rows.map((row) => lines.map((line) => score(row, line)));
		// A hair on every match, so two equal-scoring arrangements prefer the one
		// that pairs more lines over the one that leaves more of them alone.
		const BONUS = 0.01;
		const best = Array.from({ length: rows.length + 1 }, () => new Float64Array(lines.length + 1));
		for (let i = rows.length - 1; i >= 0; i -= 1) {
			for (let j = lines.length - 1; j >= 0; j -= 1) {
				const match = matches[i]![j]!;
				best[i]![j] = Math.max(
					best[i + 1]![j]!,
					best[i]![j + 1]!,
					match < 0 ? 0 : best[i + 1]![j + 1]! + match + BONUS
				);
			}
		}
		const next: Line[][] = [];
		let i = 0;
		let j = 0;
		while (i < rows.length || j < lines.length) {
			const match = i < rows.length && j < lines.length ? matches[i]![j]! : -1;
			if (match >= 0 && best[i]![j] === best[i + 1]![j + 1]! + match + BONUS) {
				next.push([...rows[i]!, lines[j]!]);
				i += 1;
				j += 1;
			} else if (j < lines.length && (i >= rows.length || best[i]![j] === best[i]![j + 1])) {
				next.push([lines[j]!]);
				j += 1;
			} else {
				next.push(rows[i]!);
				i += 1;
			}
		}
		rows = next;
	}
	const order = new Map(sung.map((body, index) => [body.header, index]));
	return {
		rows: settle(rows, sung.length).map((row) => describeRow(row, order)),
		empty,
		comparable: true
	};
}

/**
 * Seat partnerless lines that stand in the same place beside one another.
 *
 * A last chorus that rewrites its closing line shares too few words with the
 * original to be matched, and would otherwise read as one line the others lack
 * followed by one line it lacks. They are the same position sung two ways,
 * which is one row with two wordings and the thing the reader came to decide.
 * Each run of rows that not every member is in is packed as early as each
 * member's own order allows.
 */
function settle(rows: readonly Line[][], memberCount: number): Line[][] {
	const settled: Line[][] = [];
	let runStart = 0;
	let next = new Map<number, number>();
	for (const row of rows) {
		if (row.length === memberCount) {
			settled.push(row);
			runStart = settled.length;
			next = new Map();
			continue;
		}
		const slot = Math.max(runStart, ...row.map((line) => next.get(line.header) ?? runStart));
		if (slot < settled.length) settled[slot] = [...settled[slot]!, ...row];
		else settled.push(row);
		for (const line of row) next.set(line.header, slot + 1);
	}
	return settled;
}

function describeRow(row: readonly Line[], order: ReadonlyMap<number, number>): CompareRow {
	const position = (header: number) => order.get(header) ?? 0;
	const cells = [...row].sort((left, right) => position(left.header) - position(right.header));
	const wordings: CompareWording[] = [];
	for (const cell of cells) {
		const wording = wordings.find((candidate) => candidate.text === cell.text);
		const line = { header: cell.header, from: cell.from, to: cell.to };
		if (wording) {
			wording.headers.push(cell.header);
			wording.lines.push(line);
		} else wordings.push({ text: cell.text, headers: [cell.header], lines: [line], parts: [] });
	}
	const present = new Set(cells.map((cell) => cell.header));
	const missing = [...order.keys()].filter((header) => !present.has(header));
	if (wordings.length === 1) {
		wordings[0]!.parts = [{ text: wordings[0]!.text, differs: false }];
	} else {
		const lists = wordings.map((wording) => tokens(wording.text));
		const marks = ownMarks(lists);
		// Copies that part only in their spacing still part, and say so whole.
		const silent = marks.every((list) => !list.some(Boolean));
		wordings.forEach((wording, index) => {
			wording.parts = silent
				? [{ text: wording.text, differs: true }]
				: partsOf(lists[index]!, marks[index]!);
		});
	}
	return { wordings, missing };
}

/** Whether the copies part anywhere on this row. */
export function rowDiffers(row: CompareRow): boolean {
	return row.wordings.length > 1 || row.missing.length > 0;
}

/**
 * The smallest edit that makes every copy of a row read like one wording.
 *
 * Trimmed to the tokens that actually part, on both ends and across every
 * other wording at once, so each member is handed one contiguous range and the
 * words either side keep whatever connections they already had. The ranges are
 * whole tokens: a correction from `to` to `too` names the word, never the one
 * letter, because a connection that starts inside a word is one no later edit
 * can address.
 *
 * `undefined` where the row has nothing to unify.
 */
export function unifyRow(row: CompareRow, chosen: number): RowUnification | undefined {
	const target = row.wordings[chosen];
	if (!target || row.wordings.length < 2) return undefined;
	const address = (text: string): readonly string[] => text.match(ADDRESS) ?? [];
	const wanted = address(target.text);
	let prefix = wanted.length;
	let suffix = wanted.length;
	for (const other of row.wordings) {
		if (other === target) continue;
		const own = address(other.text);
		const limit = Math.min(own.length, wanted.length);
		let head = 0;
		while (head < limit && own[head] === wanted[head]) head += 1;
		let tail = 0;
		while (tail < limit - head && own[own.length - 1 - tail] === wanted[wanted.length - 1 - tail])
			tail += 1;
		prefix = Math.min(prefix, head);
		suffix = Math.min(suffix, tail);
	}
	// The shared ends were measured per wording; together they may not overlap.
	suffix = Math.min(suffix, wanted.length - prefix);
	const before = wanted.slice(0, prefix).join('').length;
	const after = wanted.slice(wanted.length - suffix).join('').length;
	return {
		text: target.text.slice(before, target.text.length - after),
		ranges: row.wordings.flatMap((wording) =>
			wording.lines.map((line) => ({
				header: line.header,
				from: line.from + before,
				to: line.to - after
			}))
		)
	};
}
