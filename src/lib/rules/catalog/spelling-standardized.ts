import { getLanguagePack } from '#lib/languages/registry.js';
import type { RuleDefinition } from '#lib/core/types.js';
import { lookupSpellingCandidates } from '../data/spelling.js';
import { diagnostic, hasUnsupportedMarkup, replacementFix } from './utils.js';

export const spellingStandardizedRule: RuleDefinition = {
	id: 'spelling.standardized',
	version: 7,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['G-SPELLING', 'G-AS-SPOKEN'],
	check(document, context) {
		// An unreviewed language supplies no evidence for lexical standardization.
		if (!getLanguagePack(context.language).reviewed) return [];
		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) => {
				if (hasUnsupportedMarkup(line)) {
					return [];
				}
				return lookupSpellingCandidates(line.text, { language: context.language }).map(
					(candidate) => {
						const range = {
							from: line.from + candidate.from,
							to: line.from + candidate.to
						};
						return diagnostic(
							this,
							range,
							candidate.contextGate === 'cousin-meaning' ||
								candidate.contextGate === 'because-meaning'
								? `If “${candidate.found}” means “because,” use “${candidate.replacement}”.`
								: candidate.contextGate === 'pronunciation'
									? `Check whether the singer says “${candidate.found}”.`
									: `Use “${candidate.replacement}” instead of “${candidate.found}”.`,
							candidate.safe
								? 'The Genius spelling guide recommends this form.'
								: candidate.fuzzy
									? 'This is one character away from a spelling in the Genius guide. Check the lyric before you replace it.'
									: candidate.contextGate === 'pronunciation'
										? `The Genius spelling guide prefers “${candidate.replacement},” but you may write a clearly different pronunciation the way you hear it. Listen again before you replace it.`
										: candidate.contextGate === 'because-meaning'
											? '“Cause” can also be a reason, or mean “make happen,” so check the lyric before replacing it.'
											: candidate.contextGate === 'cousin-meaning'
												? `“${candidate.found}” can also mean “cousin,” so check the lyric before replacing it.`
												: `This spelling can have another meaning, so check the lyric before replacing it.`,
							candidate.safe ||
								candidate.fuzzy ||
								candidate.contextGate === 'cousin-meaning' ||
								candidate.contextGate === 'because-meaning' ||
								candidate.contextGate === 'pronunciation'
								? [
										replacementFix(
											context,
											candidate.safe ? 'safe' : 'preview',
											`Replace with ${candidate.replacement}`,
											range,
											candidate.replacement
										)
									]
								: undefined,
							candidate.contextGate === 'pronunciation'
								? ['G-SPELLING', 'G-AS-SPOKEN']
								: ['G-SPELLING']
						);
					}
				);
			})
		);
	}
};
