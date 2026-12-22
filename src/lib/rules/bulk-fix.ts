import type { AtomicDocumentEdit, Diagnostic, DiagnosticFix } from '#lib/core/types.js';
import { collectFixes, collectSafeFixes } from './results.js';

/**
 * What makes two fixes the same change.
 *
 * A card previews exactly one fix as a diff in the document, and that diff is
 * the user's whole evidence for pressing anything beside it. So a batch reached
 * from a card may only contain edits the preview honestly stands in for: same
 * rule, same label. Batching by rule alone would sweep up `til` → `'til` from a
 * card showing `Imma` → `I'ma`, and both are `spelling.standardized` while
 * neither one is the change on screen.
 *
 * The label is the right key rather than a lucky one: fix labels are written to
 * name the change ("Replace with I'ma", "Remove the tags"), so two fixes share a
 * label exactly when they read as the same command.
 */
export function fixBatchKey(diagnostic: Diagnostic, fix: DiagnosticFix): string {
	return `${diagnostic.ruleId}\0${fix.label}`;
}

function safeFixesMatching(diagnostic: Diagnostic, key: string): DiagnosticFix[] {
	return (diagnostic.fixes ?? []).filter(
		(candidate) => candidate.kind === 'safe' && fixBatchKey(diagnostic, candidate) === key
	);
}

/**
 * Every safe fix in `diagnostics` that is the same change as `fix`, including
 * `fix` itself.
 *
 * Arbitration goes through `collectSafeFixes` rather than being repeated here,
 * so a batch reached from a card drops colliding edits by exactly the rule a
 * whole-document batch does.
 */
export function collectMatchingFixes(
	diagnostics: readonly Diagnostic[],
	diagnostic: Diagnostic,
	fix: DiagnosticFix
): DiagnosticFix[] {
	if (fix.kind !== 'safe') return [];
	const key = fixBatchKey(diagnostic, fix);
	const matching = diagnostics
		.filter((candidate) => candidate.ruleId === diagnostic.ruleId)
		.map((candidate) => ({ ...candidate, fixes: safeFixesMatching(candidate, key) }))
		.filter((candidate) => candidate.fixes.length > 0);
	return collectSafeFixes(matching);
}

/**
 * This fix at each of `places`, for a fix that needs the reader's eye.
 *
 * A `preview` fix has no standing across the document, so its batch is never
 * found by rule and label. It is the open row's own places, which Review lists
 * line by line with their diffs, and the caller passes exactly the lines the
 * reader left ticked. A row is one decision, so each of its places carries a
 * fix with this label. Colliding edits are dropped as every batch drops them.
 */
export function collectPlaceFixes(
	places: readonly Diagnostic[],
	fix: DiagnosticFix
): DiagnosticFix[] {
	return collectFixes(
		places,
		(candidate) => candidate.kind === fix.kind && candidate.label === fix.label
	);
}

/** What a whole-document bulk fix would do, and what it would leave behind. */
export interface BulkFixPlan {
	/** The safe fixes to dispatch, already arbitrated against each other. */
	fixes: readonly DiagnosticFix[];
	/** Diagnostics the batch resolves, the number the button offers to fix. */
	automatic: number;
	/** Those diagnostics, so the list can mark the rows the press reaches. */
	settled: readonly Diagnostic[];
	/** Diagnostics it does not touch, which the user still has to answer. */
	remaining: readonly Diagnostic[];
}

/**
 * Split the diagnostics the panel is showing into what a bulk fix settles and
 * what it leaves.
 *
 * `automatic` counts diagnostics rather than fixes, because the button reads it
 * as the places its press changes. `settled` and `remaining` are handed back
 * whole rather than counted, because the panel speaks of them in its own unit,
 * the rows it draws, and that grouping is not this module's to know. Neither
 * says what the list will hold afterwards: a fix can raise a finding of its own.
 */
export function planBulkFix(diagnostics: readonly Diagnostic[]): BulkFixPlan {
	const accepted = new Set(collectSafeFixes(diagnostics));
	const settled: Diagnostic[] = [];
	const remaining: Diagnostic[] = [];
	for (const diagnostic of diagnostics) {
		const fixed = (diagnostic.fixes ?? []).some((fix) => accepted.has(fix));
		(fixed ? settled : remaining).push(diagnostic);
	}
	return { fixes: [...accepted], automatic: settled.length, settled, remaining };
}

/**
 * Fold a batch into the single atomic edit the apply path requires.
 *
 * A batch cannot be dispatched fix by fix: every fix in it carries the same
 * `baseRevision`, so the first dispatch would make every later one stale, and
 * the user would get one undo step per fix for what they pressed once.
 *
 * `selectionAfter` is deliberately dropped. A single fix can say where the
 * caret belongs afterwards; a batch spread down the document cannot, and the
 * panel is about to select the leading remaining diagnostic anyway.
 */
export function mergeFixes(fixes: readonly DiagnosticFix[]): AtomicDocumentEdit | undefined {
	const [first] = fixes;
	if (!first) return undefined;
	const baseRevision = first.edit.baseRevision;
	if (fixes.some((fix) => fix.edit.baseRevision !== baseRevision)) return undefined;
	const edits = fixes
		.flatMap((fix) => fix.edit.edits)
		.sort((left, right) => left.from - right.from || left.to - right.to);
	return { baseRevision, edits };
}
