// Rules: docs/subsystems/diagnostics.md (*Every fix leaves a receipt where it was pressed*).

/** Where a fix was pressed: a card or the bulk strip in Review, or a popover in the lyrics. */
export type FixOrigin = 'review' | 'lyrics';

/** What the last fix wrote, in the words and line numbers the reader checks it by. */
export interface FixReceipt {
	message: string;
	/** 1-based lines that read differently now, in the text below. */
	lines: number[];
	/** The lyrics as the fix left them. */
	text: string;
	/** The editor's undo depth once the fix was written, where the editor reports one. */
	depth?: number;
	from: FixOrigin;
}

interface LineComparison {
	/** How many lines the two texts start with in common. */
	head: number;
	/** The differing middle of each text. */
	a: string[];
	b: string[];
	/** Whether the shortest rewrite drops `a[i]` before it adds `b[j]`. */
	drops: ((i: number, j: number) => boolean) | undefined;
}

/** Trim what two texts share at both ends, and align what is left line by line. */
export function compareLines(before: string, after: string): LineComparison {
	const left = before.split('\n');
	const right = after.split('\n');
	let head = 0;
	while (head < left.length && head < right.length && left[head] === right[head]) head += 1;
	let tail = 0;
	while (
		tail < left.length - head &&
		tail < right.length - head &&
		left[left.length - 1 - tail] === right[right.length - 1 - tail]
	) {
		tail += 1;
	}
	const a = left.slice(head, left.length - tail);
	const b = right.slice(head, right.length - tail);
	// Lyrics are a few hundred lines at most; past that, only where the change starts is told.
	if (a.length * b.length > 250_000) return { head, a, b, drops: undefined };
	const width = b.length + 1;
	const table = new Uint16Array((a.length + 1) * width);
	for (let i = a.length - 1; i >= 0; i -= 1) {
		for (let j = b.length - 1; j >= 0; j -= 1) {
			table[i * width + j] =
				a[i] === b[j]
					? table[(i + 1) * width + j + 1]! + 1
					: Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
		}
	}
	return {
		head,
		a,
		b,
		drops: (i, j) => table[(i + 1) * width + j]! >= table[i * width + j + 1]!
	};
}

/**
 * Every 1-based line of `after` that reads differently from `before`.
 *
 * Read from the two texts and not from the edit, because a fix inside a linked
 * section is mirrored into its copies, and those lines changed too. A line
 * that was removed is reported as the line now standing where it was.
 */
export function changedLines(before: string, after: string): number[] {
	const { head, a, b, drops } = compareLines(before, after);
	if (a.length === 0 && b.length === 0) return [];
	const lineCount = after.split('\n').length;
	const at = (index: number) => Math.min(head + index + 1, lineCount);
	if (!drops) return [at(0)];
	const lines = new Set<number>();
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) {
		if (i < a.length && j < b.length && a[i] === b[j]) {
			i += 1;
			j += 1;
		} else if (i < a.length && (j >= b.length || drops(i, j))) {
			// A line that left. If one arrives in its place, that is the same line
			// rewritten and is counted once.
			lines.add(at(j));
			i += 1;
		} else {
			lines.add(at(j));
			j += 1;
		}
	}
	return [...lines].sort((first, second) => first - second);
}

/** The range of a 1-based line of `text`, for a jump to it. */
export function lineRange(text: string, line: number): { from: number; to: number } | undefined {
	const lines = text.split('\n');
	if (line < 1 || line > lines.length) return undefined;
	const from = lines.slice(0, line - 1).reduce((offset, body) => offset + body.length + 1, 0);
	return { from, to: from + lines[line - 1]!.length };
}

/**
 * Which surface draws the receipt: the one the fix was pressed in, while it is
 * on screen, and otherwise the one that is.
 *
 * A phone's Review list replaces the lyrics, so it holds the receipt whatever
 * was pressed. A phone's open finding sits under the real lyrics in a pane too
 * short to give a row away, so there the receipt rides the foot of the lyrics.
 */
export function fixReceiptHome(
	from: FixOrigin,
	view: { reviewOpen: boolean; phone: boolean; editorHidden: boolean }
): FixOrigin | undefined {
	if (view.editorHidden) return view.reviewOpen ? 'review' : undefined;
	if (view.phone) return 'lyrics';
	return view.reviewOpen && from === 'review' ? 'review' : 'lyrics';
}
