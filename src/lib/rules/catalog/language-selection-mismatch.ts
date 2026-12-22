import { detectSongLanguage } from '#lib/languages/detect.js';
import { getLanguagePack, resolveLanguageTag } from '#lib/languages/registry.js';
import type { RuleDefinition } from '#lib/core/types.js';
import { diagnostic } from './utils.js';

export const languageSelectionMismatchRule: RuleDefinition = {
	id: 'language.selection-mismatch',
	version: 1,
	defaultSeverity: 'warning',
	fixability: 'none',
	sourceIds: ['T-LANGUAGE-DETECT'],
	// A product-safety diagnostic rather than a Genius policy claim: the citation
	// is tooling provenance, and the ruling about the mismatch is LyricLint's.
	derivation: true,
	// A language guessed from a half-typed document is a guess about a sample that
	// is still arriving.
	settlesOn: 'document',
	check(document, context) {
		// Explicitly multilingual text is not evidence of a mistaken document default.
		if (context.languageRanges?.length) return [];
		const selectedTag = resolveLanguageTag(context.language);
		const detected = detectSongLanguage(document, context.language);
		if (!detected || detected.tag === selectedTag) return [];

		const selectedName = getLanguagePack(selectedTag).displayName;
		return [
			{
				...diagnostic(
					this,
					detected.range,
					`Lyrics appear to be ${detected.displayName}, but ${selectedName} is selected.`,
					'LyricLint checks the lyrics by the rules of the selected language, so change it if it is wrong. It can guess wrong for short songs, songs in several languages, and lyrics spelled in another alphabet.'
				),
				detectedLanguage: {
					tag: detected.tag,
					displayName: detected.displayName
				}
			}
		];
	}
};
