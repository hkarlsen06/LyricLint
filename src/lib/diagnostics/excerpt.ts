// Rules: docs/subsystems/diagnostics.md.
import type { Diagnostic, TextEdit, TextRange } from '#lib/core/types.js';

/** One run of an excerpt: unchanged text, the flagged range, or a fix's two halves. */
export interface ExcerptPart {
	text: string;
	kind: 'context' | 'mark' | 'del' | 'ins';
}

/** What stands for a line break a fix removes or adds, as the document's diff draws it. */
export const LINE_BREAK_MARK = '↵';

const showBreaks = (text: string) => text.replace(/\r\n|\r|\n/g, LINE_BREAK_MARK);

/**
 * The lyric line a finding starts on, as runs to draw beside its decision.
 *
 * With `edits` it is the document's own diff for that line: what the fix drops,
 * then what it writes. Without them, or when the fix writes somewhere else, the
 * flagged range is marked instead. Only the one line is drawn: a range that
 * runs on is cut at the line's end, and an edit that reaches past the line
 * shows the part of it that is on the line.
 */
export function lyricExcerpt(
	text: string,
	range: TextRange,
	edits: readonly TextEdit[] = []
): ExcerptPart[] {
	const at = Math.max(0, Math.min(range.from, text.length));
	const start = text.lastIndexOf('\n', at - 1) + 1;
	const nextBreak = text.indexOf('\n', at);
	const end = nextBreak === -1 ? text.length : nextBreak;
	const parts: ExcerptPart[] = [];
	const push = (kind: ExcerptPart['kind'], value: string) => {
		if (value) parts.push({ text: value, kind });
	};

	// An edit belongs to the line when it changes something between the line's
	// two ends, the break that ends it included.
	const onLine = edits
		.filter((edit) => edit.from <= end && edit.to >= start && edit.from <= edit.to)
		.sort((left, right) => left.from - right.from || left.to - right.to);
	if (onLine.length === 0) {
		const from = Math.max(start, Math.min(range.from, end));
		const to = Math.max(from, Math.min(range.to, end));
		push('context', text.slice(start, from));
		push('mark', text.slice(from, to));
		push('context', text.slice(to, end));
		return parts;
	}

	let cursor = start;
	for (const edit of onLine) {
		const from = Math.max(edit.from, cursor);
		const to = Math.max(from, Math.min(edit.to, end));
		push('context', text.slice(cursor, from));
		const removed = text.slice(from, to);
		// A removed line break has no glyph of its own, so it is drawn as one, the
		// way the document marks a blank line a fix takes out.
		const breaks = /[\r\n]/u.test(text.slice(edit.from, edit.to));
		push('del', removed.trim() === '' && breaks ? LINE_BREAK_MARK : removed);
		push('ins', showBreaks(edit.insert));
		cursor = to;
	}
	push('context', text.slice(cursor, end));
	return parts;
}

/**
 * What a link finding is about, for a list that shows no lyrics: the song part
 * and how many copies of it the finding would tie together. Its range is the
 * header it is anchored on and its related ranges are the other copies'.
 */
export function repeatSummary(
	text: string,
	diagnostic: Pick<Diagnostic, 'ruleId' | 'from' | 'to' | 'relatedRanges'>
): string | undefined {
	if (diagnostic.ruleId !== 'section.unlinked-repeat') return undefined;
	const copies = 1 + (diagnostic.relatedRanges?.length ?? 0);
	// `[Chorus 2: Mara]` names the part `Chorus`: the number tells copies apart
	// and the legend says who sings, and neither is the part.
	const name = text
		.slice(diagnostic.from, diagnostic.to)
		.replace(/^[[#]|\]$/gu, '')
		.split(':')[0]!
		.trim()
		.replace(/\s+\d+$/u, '');
	return name ? `${name}, ${copies} copies` : `${copies} copies`;
}
