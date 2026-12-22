import { endsWithAbbreviation } from './punctuation-line-ending.js';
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

/**
 * Openings that share a question's first two words and are something else:
 * a condition (`Were it not for you`, `Should you leave, I follow`), an
 * instruction (`Do it again`, `Have it your way`, `Do you, and I'll do me`), or
 * a clause that is itself the subject (`What is mine is yours`).
 */
const notAQuestion = [
	/^were\s+(?:i|he|she|it)\b/iu,
	/^should\s+(?:you|we|they|he|she|it)\b[^,]*,/iu,
	/^(?:do|have)\s+it\b/iu,
	/^do\s+you(?:,|\s+and\b)/iu,
	/^(?:who|what|where|when)\s+(?:are|is|was|were|can|could|will|would|should|have|has)\s+(?!(?:i|you|we|they|he|she|it|this|that|the|a|an|my|your|his|her|our|their)\b)[^,]*\s(?:am|are|is|was|were|can|could|will|would|should|has|must)\b/iu
] as const;

function readsAsQuestion(text: string): boolean {
	return clearQuestion.test(text) && !notAQuestion.some((pattern) => pattern.test(text));
}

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
	version: 4,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['G-QE-MARKS'],
	check(document, context) {
		return document.sections.flatMap((section) =>
			section.lines.flatMap((line, index) => {
				if (hasUnsupportedMarkup(line)) {
					return [];
				}
				const visible = maskedMarkupText(line);
				if (!readsAsQuestion(visible.trimStart())) return [];
				const lead = leadVocal(line, visible);
				// `Can I come in? The door was open` has already asked its question.
				if (/\?(?=[\s"'“”‘’»›)]*\s\S)/u.test(lead)) return [];
				// A question sung over two lines takes its mark on the second.
				const next = section.lines[index + 1];
				if (next && !hasUnsupportedMarkup(next)) {
					const nextVisible = maskedMarkupText(next);
					if (
						/\?[\s"'“”‘’»›]*$/u.test(leadVocal(next, nextVisible)) &&
						!clearQuestion.test(nextVisible.trimStart())
					) {
						return [];
					}
				}
				const offset = line.from + lead.length;
				const link = annotationAt(document, offset - 1);
				const ending =
					link?.to === offset ? visible.slice(0, link.fragmentRange.to - line.from) : lead;
				if (/[?!,:;—–-][\s"'“”‘’»›]*$/u.test(ending)) return [];

				// A sentence period gives way to the question mark. Ellipses and
				// the last dot in U.S.A., a.m. or Mr. belong to the text.
				const period = lead.endsWith('.') && !lead.endsWith('..') && !endsWithAbbreviation(lead);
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
