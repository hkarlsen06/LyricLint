import { scanParentheses } from './syntax-unbalanced-parentheses.js';
import type { LyricLine, RuleDefinition } from '#lib/core/types.js';
import {
	annotationAt,
	diagnostic,
	hasUnsupportedMarkup,
	maskedMarkupText,
	replacementFix
} from './utils.js';

const clearQuestion =
	/^(?:(?:who|what|where|when|why)\s+(?:are|is|was|were|do|does|did|can|could|will|would|should|have|has)\b|how\s+(?:are|is|was|were|do|does|did|can|could|will|would|should)\b|(?:are|is|was|were|do|does|did|can|could|will|would|should|have|has)\s+(?:i|you|we|they|he|she|it)\b)/iu;

// Parenthesized backing vocals have their own punctuation. Walk completed
// pairs from the right, leaving the ID of a Genius link attached to its words.
function leadVocal(line: LyricLine, visible: string): string {
	let lead = visible.trimEnd();
	if (!lead.endsWith(')')) return lead;
	for (const pair of scanParentheses(line).pairs.reverse()) {
		if (pair.close - line.from >= lead.length) continue;
		const open = pair.open - line.from;
		if (pair.close - line.from !== lead.length - 1 || !/\s/u.test(visible[open - 1] ?? '')) break;
		lead = lead.slice(0, open).trimEnd();
	}
	return lead;
}

export const punctuationQuestionRule: RuleDefinition = {
	id: 'punctuation.question',
	version: 2,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['G-QE-MARKS'],
	check(document, context) {
		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) => {
				if (hasUnsupportedMarkup(line)) {
					return [];
				}
				const visible = maskedMarkupText(line);
				if (!clearQuestion.test(visible.trimStart())) return [];
				const lead = leadVocal(line, visible);
				const offset = line.from + lead.length;
				const link = annotationAt(document, offset - 1);
				const ending =
					link?.to === offset ? visible.slice(0, link.fragmentRange.to - line.from) : lead;
				if (/[?!,:;—–-][\s"'“”‘’»›]*$/u.test(ending)) return [];

				// A sentence period gives way to the question mark. Ellipses and
				// the last dot in U.S.A. or a.m. belong to the text.
				const period = lead.endsWith('.') && !/(?:\.\.|\.\p{L}\.)$/u.test(lead);
				const range = { from: period ? offset - 1 : offset, to: offset };
				return [
					diagnostic(
						this,
						range,
						'This clearly interrogative line may need a question mark.',
						'The line begins with a strong question construction. Punctuation can still depend on delivery, so insertion is preview-only.',
						[replacementFix(context, 'preview', 'Add a question mark', range, '?')]
					)
				];
			})
		);
	}
};
