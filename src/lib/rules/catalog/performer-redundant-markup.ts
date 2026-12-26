import type {
	Diagnostic,
	RuleContext,
	RuleDefinition,
	SupportedStyleSpan
} from '#lib/core/types.js';
import { supportedSpans } from '#lib/core/lines.js';
import { diagnostic } from './utils.js';

/** The card for one style closed and immediately reopened. */
function joinFinding(
	rule: RuleDefinition,
	context: RuleContext,
	previousSpan: SupportedStyleSpan,
	span: SupportedStyleSpan,
	explanation: string
): Diagnostic {
	const closingRange = { from: previousSpan.contentTo, to: previousSpan.to };
	const openingRange = { from: span.from, to: span.contentFrom };
	return diagnostic(
		rule,
		{ from: closingRange.from, to: openingRange.to },
		'This italic or bold is split in two and can be joined.',
		explanation,
		[
			{
				kind: 'safe',
				label: 'Join the formatting',
				edit: {
					baseRevision: context.revision,
					edits: [
						{ ...closingRange, insert: '' },
						{ ...openingRange, insert: '' }
					]
				}
			}
		]
	);
}

export const performerRedundantMarkupRule: RuleDefinition = {
	id: 'performer.redundant-markup',
	version: 1,
	defaultSeverity: 'suggestion',
	fixability: 'safe',
	sourceIds: ['G-SECTIONS'],
	check(document, context) {
		const diagnostics: Diagnostic[] = [];
		for (const section of document.sections) {
			for (const line of section.lines) {
				const spans = supportedSpans(line);
				for (let index = 1; index < spans.length; index += 1) {
					const previousSpan = spans[index - 1];
					const span = spans[index];
					if (
						!previousSpan ||
						!span ||
						previousSpan.slot !== span.slot ||
						previousSpan.slot === 1 ||
						previousSpan.continuesToNextLine ||
						span.continuedFromPreviousLine ||
						!document.text.slice(previousSpan.to, span.from).match(/^\s*$/u)
					) {
						continue;
					}
					diagnostics.push(
						joinFinding(
							this,
							context,
							previousSpan,
							span,
							'The same formatting ends and starts again right away. One pair of tags around the whole passage is enough.'
						)
					);
				}
			}
			for (let index = 1; index < section.lines.length; index += 1) {
				const previousLine = section.lines[index - 1];
				const line = section.lines[index];
				if (!previousLine || !line) {
					continue;
				}
				const previousSpan = supportedSpans(previousLine).at(-1);
				const span = supportedSpans(line)[0];
				if (
					!previousSpan ||
					!span ||
					previousSpan.slot !== span.slot ||
					previousSpan.slot === 1 ||
					previousSpan.to !== previousLine.to ||
					span.from !== line.from ||
					previousSpan.continuesToNextLine ||
					span.continuedFromPreviousLine
				) {
					continue;
				}
				const between = document.text.slice(previousLine.to, line.from);
				if (!/^(?:\r\n|\r|\n)$/u.test(between)) {
					continue;
				}

				diagnostics.push(
					joinFinding(
						this,
						context,
						previousSpan,
						span,
						'The same formatting ends here and starts again on the next line. One pair of tags around the whole passage is enough.'
					)
				);
			}
		}
		return diagnostics;
	}
};
