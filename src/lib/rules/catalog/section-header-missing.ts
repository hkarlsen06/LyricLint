import { getLanguagePack, canLintHeaderLanguage } from '#lib/languages/registry.js';
import type { RuleDefinition } from '#lib/core/types.js';
import { diagnostic, replacementFix } from './utils.js';
import { isImmediateHeaderlessRepeat } from './section-immediate-repeat-spacing.js';
import { sectionLeadsWithProseHeader } from './section-header-prose.js';

function headerSourceIds(language: string): string[] {
	const pack = getLanguagePack(language);
	if (!canLintHeaderLanguage(pack)) {
		return ['G-SECTIONS'];
	}
	return ['G-SECTIONS', ...pack.sourceIds];
}

export const sectionHeaderMissingRule: RuleDefinition = {
	id: 'section.header-missing',
	version: 7,
	defaultSeverity: 'warning',
	fixability: 'preview',
	sourceIds: ['G-SECTIONS'],
	// A section has no header until one is typed, and somebody transcribing by ear
	// types the words first. This fired on the document's first keystroke.
	settlesOn: 'document',
	check(document, context) {
		return document.sections.flatMap((section, index) => {
			if (
				isImmediateHeaderlessRepeat(document, index) ||
				section.header ||
				!section.lines.some((line) => line.text.trim().length > 0) ||
				sectionLeadsWithProseHeader(section, context.language)
			) {
				return [];
			}

			const previous = document.sections[index - 1];
			const boundary = previous ? document.text.slice(previous.to, section.from) : '';
			const lineEnding = /^(?:\r\n|\r|\n)/u.exec(boundary)?.[0];
			const blankLineRange =
				previous && lineEnding
					? { from: previous.to + lineEnding.length, to: section.from }
					: undefined;

			const finding = diagnostic(
				this,
				{ from: section.from, to: section.from },
				'This lyric section has no header.',
				'Every song part needs a header above it, such as Verse or Chorus. Choose one from the list or write your own. If these lines belong to the song part above, remove the blank line instead, because Genius does not allow blank lines inside a song part.',
				blankLineRange
					? [replacementFix(context, 'preview', 'Remove blank line', blankLineRange, '')]
					: undefined,
				headerSourceIds(context.language)
			);
			if (blankLineRange) finding.relatedRanges = [blankLineRange];
			return [finding];
		});
	}
};
