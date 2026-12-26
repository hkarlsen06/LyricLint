import { severityRank, type Diagnostic } from '#lib/core/types.js';
import { isHarperRuleId } from '#lib/rules/harper-ids.js';
import { compareCodeUnits } from '#lib/core/compare.js';

/**
 * The identity a diagnostic is tracked by between re-lints. Rule and range
 * together: the same rule firing one character over is a different finding.
 */
export function diagnosticKey(diagnostic: Diagnostic): string {
	return `${diagnostic.ruleId}:${diagnostic.from}:${diagnostic.to}`;
}

/**
 * Harper's findings sort under every reviewed rule. It answers about 250ms
 * behind the rule engine, so each edit publishes twice, and an interleaved late
 * finding slid the open card down under the pointer; `leadAfterFix` also picks
 * the lead on the native-only publish. Ranked last, a Harper row is only ever
 * appended. The rank stays a pure function of the findings, and Review keeps
 * drawn order (`keepOrder`). Reviewed rules cite a Genius guideline, while
 * Harper is a general English proofreader that knows nothing about lyrics.
 *
 * The editor's own sorts are deliberately untouched. `lint-decorations.ts`
 * orders the marks and badges *in the document*, where position is the only
 * order that means anything and a provider rank would shuffle the marks on one
 * line; this is the panel's reading order, and the panel is a list.
 */
const providerOrder = (diagnostic: Diagnostic): number =>
	isHarperRuleId(diagnostic.ruleId) ? 1 : 0;

/**
 * A selected language that disagrees with the lyrics changes how the reader
 * should interpret every language-specific finding below it. Keep that
 * document-level decision at the head of the panel, ahead of provider,
 * severity, and position, so it cannot look like a consequence of those
 * findings.
 *
 * A Genius header held as a lyric line in a Musixmatch draft comes next, for
 * the same reason one level down: while it stands, the findings under it are
 * about a document in the wrong shape (its `1` reads as a number to confirm,
 * its section has no boundary), and one press on it settles them. Its severity
 * is `manual-review`, which would otherwise file it last.
 */
const decisionOrder = (diagnostic: Diagnostic): number =>
	diagnostic.ruleId === 'language.selection-mismatch' ? 0 : diagnostic.readableAsSection ? 1 : 2;

/**
 * The order the linter reads in: a language-selection mismatch first, then
 * reviewed rules before Harper's, then worst first, then down the document. It
 * lives here rather than in the list because the panel has to know which
 * diagnostic the list will lead with (after a fix it hands the editor to
 * exactly that one) and two sorts that only happened to agree would drift
 * apart.
 */
export function orderDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
	return [...diagnostics].sort(compareDiagnostics);
}

/** `orderDiagnostics` for two findings: negative when `left` reads first. */
export function compareDiagnostics(left: Diagnostic, right: Diagnostic): number {
	return (
		decisionOrder(left) - decisionOrder(right) ||
		providerOrder(left) - providerOrder(right) ||
		severityRank[left.severity] - severityRank[right.severity] ||
		left.from - right.from ||
		compareCodeUnits(left.ruleId, right.ruleId)
	);
}
