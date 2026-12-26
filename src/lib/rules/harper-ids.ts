/**
 * Which rule IDs belong to Harper, in a module that costs nothing to import.
 *
 * Kept apart from `harper.ts` so `diagnostics/order.ts` and `ignore.ts` can
 * classify a finding without loading the Harper integration.
 */
export const harperRuleIds = ['spelling.harper', 'style.harper', 'grammar.harper'] as const;

export type HarperRuleId = (typeof harperRuleIds)[number];

const harperRuleIdSet: ReadonlySet<string> = new Set(harperRuleIds);

/** Whether this finding came from the local proofreader rather than a rule. */
export function isHarperRuleId(ruleId: string): boolean {
	return harperRuleIdSet.has(ruleId);
}
