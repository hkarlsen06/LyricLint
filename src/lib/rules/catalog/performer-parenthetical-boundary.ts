import type { Diagnostic, RuleDefinition } from '#lib/core/types.js';
import { supportedSpans, trimmedRange } from '#lib/core/lines.js';
import { diagnostic, replacementFix } from './utils.js';

/**
 * Whether the `(` at `from` is matched by the `)` at `to - 1`, so the whole
 * range is one parenthetical rather than `(a) (b)`.
 */
function enclosesOnePair(text: string, from: number, to: number): boolean {
	let depth = 0;
	for (let index = from; index < to; index += 1) {
		if (text[index] === '(') {
			depth += 1;
		} else if (text[index] === ')') {
			depth -= 1;
			if (depth === 0) {
				return index === to - 1;
			}
		}
	}
	return false;
}

export const performerParentheticalBoundaryRule: RuleDefinition = {
	id: 'performer.parenthetical-boundary',
	version: 2,
	defaultSeverity: 'warning',
	fixability: 'safe',
	sourceIds: ['G-SECTIONS'],
	check(document, context) {
		const diagnostics: Diagnostic[] = [];

		for (const section of document.sections) {
			for (const line of section.lines) {
				if (line.styleSpans.some((span) => 'unsupported' in span)) {
					continue;
				}

				for (const span of supportedSpans(line)) {
					if (span.slot === 1 || span.continuedFromPreviousLine || span.continuesToNextLine) {
						continue;
					}

					// Only a wrapper whose content is exactly one parenthetical is
					// unambiguous. A parenthetical inside a longer styled run is that
					// performer's own passage, and the guide says nothing about it.
					const content = trimmedRange(document.text, span.contentFrom, span.contentTo);
					if (
						content.to - content.from < 2 ||
						document.text[content.from] !== '(' ||
						document.text[content.to - 1] !== ')' ||
						!enclosesOnePair(document.text, content.from, content.to)
					) {
						continue;
					}
					const inner = document.text.slice(content.from + 1, content.to - 1);
					if (inner.trim().length === 0 || inner.includes('<')) {
						continue;
					}

					const opening = document.text.slice(span.from, span.contentFrom);
					const closing = document.text.slice(span.contentTo, span.to);
					const lead = document.text.slice(span.contentFrom, content.from);
					const trail = document.text.slice(content.to, span.contentTo);
					const innerBody = trimmedRange(document.text, content.from + 1, content.to - 1);
					const innerLead = document.text.slice(content.from + 1, innerBody.from);
					const innerTrail = document.text.slice(innerBody.to, content.to - 1);
					const body = document.text.slice(innerBody.from, innerBody.to);

					diagnostics.push(
						diagnostic(
							this,
							{ from: span.from, to: span.to },
							'Keep the parentheses outside the italic or bold.',
							'When only an ad-lib or backing vocal is italic or bold, format the words and leave both parentheses plain. If the parentheses are inside a longer italic or bold passage, do not split the passage to move them.',
							[
								replacementFix(
									context,
									'safe',
									'Move formatting inside the parentheses',
									{ from: span.from, to: span.to },
									`${lead}(${innerLead}${opening}${body}${closing}${innerTrail})${trail}`
								)
							]
						)
					);
				}
			}
		}

		return diagnostics;
	}
};
