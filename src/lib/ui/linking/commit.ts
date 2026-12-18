// Rules: docs/subsystems/section-links.md.
import type { WorkbenchController } from '../state/workbench.svelte.js';
import type { ReviewPlan } from './review.js';

/**
 * The 1-based lines of `after` where a run of changed lines starts.
 *
 * A corrected word is one line; a filled section is many, and is reported as
 * the line it starts on, which is where the writer goes to look at it.
 */
export function changedLineStarts(before: string, after: string): number[] {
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
	if (b.length === 0) return [];
	// Lyrics are a few hundred lines at most; past that, one run is still true.
	if (a.length * b.length > 250_000) return [head + 1];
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
	const starts: number[] = [];
	let i = 0;
	let j = 0;
	let inRun = false;
	while (j < b.length) {
		if (i < a.length && a[i] === b[j]) {
			i += 1;
			j += 1;
			inRun = false;
		} else if (i < a.length && table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
			i += 1;
		} else {
			if (!inRun) starts.push(head + j + 1);
			inRun = true;
			j += 1;
		}
	}
	return starts;
}

export interface LinkBasis {
	/** The lyrics and links the plan was made against. */
	text: string;
	links: string;
}

export function linkBasis(controller: WorkbenchController): LinkBasis {
	return {
		text: controller.editor.getSnapshot().text,
		links: JSON.stringify(controller.editor.getSectionLinks?.() ?? [])
	};
}

function report(controller: WorkbenchController, message: string): void {
	controller.feedback.announce(message);
	controller.feedback.addToast({ message });
}

/** Takes the last link review back, if nothing has been written since. */
export function undoLinkOutcome(controller: WorkbenchController): void {
	if (!controller.linkOutcome) {
		report(controller, 'The lyrics or links changed since. Use Undo in the editor instead.');
		return;
	}
	// The editor reports a restored link itself, which is what saves it.
	controller.editor.undo();
	controller.feedback.announce('Undone. The sections read as they did before.');
}

/**
 * A visible receipt with Undo for lyrics a review rewrote through another path (the
 * Musixmatch reconciler). Undo is refused once anything else has been written.
 */
export function reportLinkEdit(controller: WorkbenchController, outcome: string): void {
	const written = controller.editor.getSnapshot().text;
	const depth = controller.editor.getUndoDepth?.();
	controller.feedback.announce(outcome);
	controller.feedback.addToast({
		message: outcome,
		actionLabel: 'Undo',
		action: () => {
			if (
				controller.editor.getSnapshot().text !== written ||
				controller.editor.getUndoDepth?.() !== depth
			) {
				report(controller, 'The lyrics or links changed since. Use Undo in the editor instead.');
				return;
			}
			controller.editor.undo();
			controller.feedback.announce('Undone. The sections read as they did before.');
		}
	});
}

/**
 * Carries one answered review out, for every surface that offers one.
 *
 * Refuses against anything but the document the answer was read from, says what
 * happened in the review's own words, and (where lyrics changed) leaves the
 * line numbers and an Undo behind in Linking as well as in a toast, so the
 * consequence does not depend on having watched the screen at the right moment.
 */
export function commitLinkReview(
	controller: WorkbenchController,
	plan: ReviewPlan,
	outcome: string,
	basis: LinkBasis
): boolean {
	const editor = controller.editor;
	const current = linkBasis(controller);
	if (!editor.linkSections || current.text !== basis.text || current.links !== basis.links) {
		report(controller, 'The lyrics or links changed. Review the sections again before applying.');
		return false;
	}
	try {
		editor.linkSections({
			headers: plan.headers,
			unify: plan.unify,
			fills: plan.fills,
			unlink: plan.unlink
		});
	} catch {
		report(
			controller,
			'These sections could not be linked. Review the current lyrics and try again.'
		);
		return false;
	}
	const after = linkBasis(controller);
	if (after.text === current.text && after.links === current.links) {
		report(
			controller,
			'These sections could not be linked. Review the current lyrics and try again.'
		);
		return false;
	}
	controller.onSectionLinksChanged();
	controller.feedback.announce(outcome);
	if (after.text === current.text) {
		controller.setLinkOutcome(undefined);
		return true;
	}
	controller.setLinkOutcome({
		message: outcome,
		lines: changedLineStarts(current.text, after.text),
		text: after.text,
		depth: editor.getUndoDepth?.()
	});
	controller.feedback.addToast({
		message: outcome,
		actionLabel: 'Undo',
		action: () => undoLinkOutcome(controller)
	});
	return true;
}
