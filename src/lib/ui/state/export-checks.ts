import type { Diagnostic, DiagnosticFix, Severity, TextRange } from '#lib/core/types.js';
import { severityRank } from '#lib/core/types.js';

/** Rules whose only answer lives in the workbench, so an export cannot offer one. */
const workbenchOnlyRules = new Set(['section.unlinked-repeat']);

/** The destination's findings an export output can act on. */
export function exportFindings(diagnostics: readonly Diagnostic[]): Diagnostic[] {
	return diagnostics.filter((diagnostic) => !workbenchOnlyRules.has(diagnostic.ruleId));
}

/**
 * Each finding's identity across edits to the output, in the order given: its
 * rule, the line it sits on, the text it flags, and which such finding it is.
 * Offsets move with every fix above them, and an answer of "leave this one"
 * has to survive that; the count is what keeps one answered chorus line from
 * answering its identical repeat.
 */
export function exportFindingKeys(diagnostics: readonly Diagnostic[], text: string): string[] {
	const seen = new Map<string, number>();
	const keys = new Array<string>(diagnostics.length);
	const inDocumentOrder = diagnostics
		.map((diagnostic, index) => ({ diagnostic, index }))
		.sort((left, right) => left.diagnostic.from - right.diagnostic.from);
	for (const { diagnostic, index } of inDocumentOrder) {
		const lineFrom = text.lastIndexOf('\n', diagnostic.from - 1) + 1;
		const lineEnd = text.indexOf('\n', diagnostic.to);
		const identity = JSON.stringify([
			diagnostic.ruleId,
			text.slice(lineFrom, lineEnd === -1 ? text.length : lineEnd),
			text.slice(diagnostic.from, diagnostic.to),
			diagnostic.message
		]);
		const occurrence = seen.get(identity) ?? 0;
		seen.set(identity, occurrence + 1);
		keys[index] = `${identity}#${occurrence}`;
	}
	return keys;
}

/** Apply one or more fixes' edits to plain output text, last edit first. */
export function applyFixes(text: string, fixes: readonly DiagnosticFix[]): string {
	const edits = fixes
		.flatMap((fix) => fix.edit.edits)
		.sort((left, right) => right.from - left.from || right.to - left.to);
	let next = text;
	let floor = Infinity;
	for (const edit of edits) {
		// An edit reaching into one already applied would rewrite its result.
		if (edit.to > floor) continue;
		next = next.slice(0, edit.from) + edit.insert + next.slice(edit.to);
		floor = edit.from;
	}
	return next;
}

/** The offsets of a one-based line in plain text, without its line break. */
export function rangeOfLine(text: string, line: number): TextRange {
	let from = 0;
	for (let index = 1; index < line; index++) {
		const next = text.indexOf('\n', from);
		if (next === -1) return { from: text.length, to: text.length };
		from = next + 1;
	}
	const end = text.indexOf('\n', from);
	return { from, to: end === -1 ? text.length : end };
}

/** One-based line of an offset in plain text. */
export function lineOfOffset(text: string, offset: number): number {
	let line = 1;
	for (
		let index = text.indexOf('\n');
		index !== -1 && index < offset;
		index = text.indexOf('\n', index + 1)
	)
		line++;
	return line;
}

export interface OutputSegment {
	text: string;
	severity?: Severity;
	/** The open finding's own words. */
	open?: true;
	/** The rest of the line the open finding sits on. */
	line?: true;
	/** A line that carries a change brought in from the draft. */
	updated?: true;
}

/**
 * The output cut into runs for the layer drawn behind the textarea: plain
 * text, flagged text carrying the most severe finding that covers it, and the
 * open finding's line. A finding with no width (a missing character) marks the
 * character after it.
 */
export function outputSegments(
	text: string,
	diagnostics: readonly Diagnostic[],
	open?: TextRange,
	updated: readonly TextRange[] = []
): OutputSegment[] {
	const widen = (range: TextRange) => ({
		from: Math.min(text.length, range.from),
		to: Math.min(text.length, Math.max(range.to, range.from + 1))
	});
	const marks = diagnostics
		.map((diagnostic) => ({ ...widen(diagnostic), severity: diagnostic.severity }))
		.filter((mark) => mark.from < mark.to);
	const exact = open && widen(open);
	const line = exact && {
		from: text.lastIndexOf('\n', exact.from - 1) + 1,
		to: text.indexOf('\n', exact.from) === -1 ? text.length : text.indexOf('\n', exact.from)
	};
	const cuts = new Set([0, text.length]);
	for (const range of [...marks, ...updated, ...(exact && line ? [exact, line] : [])]) {
		cuts.add(range.from);
		cuts.add(range.to);
	}
	const points = [...cuts].sort((left, right) => left - right);
	const segments: OutputSegment[] = [];
	for (let index = 0; index + 1 < points.length; index++) {
		const from = points[index]!;
		const to = points[index + 1]!;
		const segment: OutputSegment = { text: text.slice(from, to) };
		for (const mark of marks)
			if (
				mark.from <= from &&
				to <= mark.to &&
				(!segment.severity || severityRank[mark.severity] < severityRank[segment.severity])
			)
				segment.severity = mark.severity;
		if (exact && exact.from <= from && to <= exact.to) segment.open = true;
		else if (line && line.from <= from && to <= line.to) segment.line = true;
		if (updated.some((range) => range.from <= from && to <= range.to && from < to))
			segment.updated = true;
		const previous = segments.at(-1);
		if (
			previous &&
			previous.severity === segment.severity &&
			previous.open === segment.open &&
			previous.line === segment.line &&
			previous.updated === segment.updated
		)
			previous.text += segment.text;
		else segments.push(segment);
	}
	return segments;
}
