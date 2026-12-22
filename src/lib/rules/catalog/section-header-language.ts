import type { LanguagePack } from '#lib/core/types.js';
import {
	getLanguagePack,
	canLintHeaderLanguage,
	reviewedLanguagePacks,
	reviewedPackSourceIds
} from '#lib/languages/registry.js';
import type { RuleDefinition } from '#lib/core/types.js';
import {
	hasChorusAffixes,
	localizedHeaderPreference
} from './section-localized-header-preference.js';
import { diagnostic, replacementFix } from './utils.js';

interface RecognizedHeader {
	pack: LanguagePack;
	semanticPart: string;
}

function recognizeInOtherReviewedPack(
	name: string,
	selected: LanguagePack
): RecognizedHeader | undefined {
	const normalized = name.trim().toLocaleLowerCase('en');
	for (const pack of reviewedLanguagePacks) {
		if (pack.tag === selected.tag) {
			continue;
		}
		for (const header of pack.headers) {
			if (header.terms.some((term) => term.toLocaleLowerCase('en') === normalized)) {
				return { pack, semanticPart: header.semanticPart };
			}
		}
	}
	return undefined;
}

function selectedCanonicalTerm(pack: LanguagePack, name: string): string | undefined {
	const normalized = name.trim().toLocaleLowerCase(pack.tag);
	return pack.headers
		.flatMap((header) => header.terms)
		.find((term) => term.toLocaleLowerCase(pack.tag) === normalized);
}

export const sectionHeaderLanguageRule: RuleDefinition = {
	id: 'section.header-language',
	version: 3,
	defaultSeverity: 'warning',
	fixability: 'preview',
	sourceIds: ['G-SECTIONS', ...reviewedPackSourceIds],
	check(document, context) {
		const withChorusAffixes = hasChorusAffixes(document);
		const selected = getLanguagePack(context.language);
		if (!canLintHeaderLanguage(selected)) {
			return [];
		}
		return document.sections.flatMap((section) => {
			const header = section.header;
			if (
				!header ||
				localizedHeaderPreference(context.language, header.namePart, withChorusAffixes)
			) {
				return [];
			}
			const canonical = selectedCanonicalTerm(selected, header.namePart);
			if (canonical) {
				if (header.namePart === canonical) {
					return [];
				}
				return [
					diagnostic(
						this,
						header.nameRange,
						`Write this header as “${canonical}”.`,
						`This is the right ${selected.displayName} header, but its capital letters are different from the usual form. Use the same form everywhere to keep the headers consistent.`,
						[replacementFix(context, 'safe', `Use ${canonical}`, header.nameRange, canonical)],
						['G-SECTIONS', ...selected.sourceIds]
					)
				];
			}
			const conflict = recognizeInOtherReviewedPack(header.namePart, selected);
			if (!conflict) {
				return [];
			}
			const replacements = selected.headers.find(
				(vocabulary) => vocabulary.semanticPart === conflict.semanticPart
			)?.terms;
			// The localized catalogs translate the English one, so an English header
			// whose part the selected catalog has no term for has nothing to conflict
			// with. German keeps `[Skit]` and `[Solo]`, and the finding used to name
			// a conflict it could offer no way out of.
			if (!replacements && conflict.pack.tag === 'en') {
				return [];
			}
			const sourceIds = ['G-SECTIONS', ...selected.sourceIds];
			return [
				diagnostic(
					this,
					header.nameRange,
					`“${header.namePart}” is not a header in the selected language, ${selected.displayName}.`,
					replacements
						? `This is the ${conflict.pack.displayName} name for ${conflict.semanticPart}. Use the ${selected.displayName} name instead, or change the lyric language if the wrong one is selected.`
						: `This is the ${conflict.pack.displayName} name for ${conflict.semanticPart}, and LyricLint has no ${selected.displayName} name for that part. Write the name in the language of the lyrics yourself, or change the lyric language if the wrong one is selected.`,
					replacements
						? replacements.map((replacement) =>
								replacementFix(
									context,
									'preview',
									`Replace with ${replacement}`,
									header.nameRange,
									replacement
								)
							)
						: undefined,
					sourceIds
				)
			];
		});
	}
};
