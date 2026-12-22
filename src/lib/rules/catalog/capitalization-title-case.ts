import type { Diagnostic, RuleDefinition } from '#lib/core/types.js';
import { diagnostic, hasUnsupportedMarkup, maskedMarkupText } from './utils.js';

/**
 * Words, bounded by what a letter is rather than by `\b`. That escape is ASCII,
 * so `Ærlig` began at its second character and counted as lowercase, and `Café`
 * stopped at `Caf`: the two ways this rule misread every accented language it
 * was pointed at. A combining mark belongs to the letter in front of it.
 */
const WORD = /(?<![\p{L}\p{M}'’-])[\p{L}][\p{L}\p{M}'’-]*/gu;

/**
 * A capital right after punctuation says nothing about title casing: it opens a
 * sentence or a backing vocal, or it is the next name in a list. A word sung
 * several times is one piece of evidence, so a repeated name cannot add up.
 */
export function capitalizedFollowers(text: string) {
	let words = 0;
	let eligible = 0;
	let capitalized = 0;
	const distinct = new Set<string>();
	for (const match of text.matchAll(WORD)) {
		words++;
		if (words === 1 || /^(?:I|[A-Z]{2,})$/u.test(match[0])) continue;
		const opens = /[^\p{L}\p{M}\p{N}\s]\s*$/u.test(text.slice(0, match.index));
		if (/^\p{Lu}/u.test(match[0])) {
			if (opens) continue;
			capitalized++;
			distinct.add(match[0]);
		}
		eligible++;
	}
	return { words, eligible, capitalized, distinct: distinct.size };
}

function looksTitleCased(text: string): boolean {
	const { words, eligible, capitalized, distinct } = capitalizedFollowers(text);
	return words >= 4 && distinct >= 3 && capitalized / eligible >= 0.85;
}

export const capitalizationTitleCaseRule: RuleDefinition = {
	id: 'capitalization.title-case',
	version: 2,
	defaultSeverity: 'suggestion',
	fixability: 'none',
	sourceIds: ['G-CAPS'],
	// Section-scoped: the rule needs two title-cased candidates in one section and
	// then reports on both, so typing line N+1 decides whether line N is flagged,
	// and `line` cannot help, because the card lands on a line the caret is not on.
	settlesOn: 'document',
	check(document) {
		const diagnostics: Diagnostic[] = [];
		for (const section of document.sections) {
			const candidates = section.lines.filter(
				(line) => !hasUnsupportedMarkup(line) && looksTitleCased(maskedMarkupText(line))
			);
			if (candidates.length < 2) {
				continue;
			}
			for (const line of candidates) {
				diagnostics.push(
					diagnostic(
						this,
						{ from: line.from, to: line.to },
						'This line may be capitalized like a title.',
						'Lyrics use conventional sentence capitalization rather than capitalizing every word. Review this manually because names, acronyms, and intentional styling can look similar.'
					)
				);
			}
		}
		return diagnostics;
	}
};
