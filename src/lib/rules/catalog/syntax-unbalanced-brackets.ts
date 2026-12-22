import type { Diagnostic, RuleDefinition } from '#lib/core/types.js';
import { diagnostic, replacementFix } from './utils.js';

export const syntaxUnbalancedBracketsRule: RuleDefinition = {
	id: 'syntax.unbalanced-brackets',
	version: 1,
	defaultSeverity: 'error',
	fixability: 'safe',
	sourceIds: ['G-SECTIONS'],
	check(document, context) {
		const diagnostics: Diagnostic[] = document.syntaxIssues
			.filter((issue) => issue.code === 'unbalanced-section-bracket')
			.map((issue) =>
				diagnostic(
					this,
					issue,
					'The brackets in this section header do not match.',
					'A section header needs an opening and a closing square bracket, and the closing one is missing. Without it, LyricLint cannot read the line as a header.',
					[replacementFix(context, 'safe', 'Insert the missing closing bracket', issue, ']')]
				)
			);
		for (const section of document.sections) {
			const header = section.header;
			if (!header?.closed) {
				continue;
			}
			const openings = header.raw.match(/\[/gu)?.length ?? 0;
			const closings = header.raw.match(/\]/gu)?.length ?? 0;
			if (openings === closings) {
				continue;
			}
			diagnostics.push(
				diagnostic(
					this,
					header,
					'The brackets in this section header do not match.',
					'A section header needs one opening and one closing square bracket. Add the missing bracket or remove the extra one, so LyricLint can read the line as a header.'
				)
			);
		}
		return diagnostics;
	}
};
