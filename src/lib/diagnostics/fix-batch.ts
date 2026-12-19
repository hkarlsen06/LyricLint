// Rules: docs/subsystems/diagnostics.md (*A fix that repeats offers its batch*).
import type { Diagnostic, DiagnosticFix } from '#lib/core/types.js';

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
 */
export function describeFixBatch(
	fix: DiagnosticFix,
	count: number,
	total: number
): FixBatch | undefined {
	if (total < 2) return undefined;
	const safe = fix.kind === 'safe';
	const widest = safe ? `Fix all ${total}` : `Apply to all ${total}`;
	const partial = safe ? `Fix ${count}` : `Apply to ${count}`;
	return { count, label: count === total ? widest : partial, widest };
}
