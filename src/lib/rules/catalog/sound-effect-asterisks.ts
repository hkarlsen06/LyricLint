import type { RuleDefinition } from '#lib/core/types.js';
import { annotationAt, diagnostic, matchesOutsideMarkup, replacementFix } from './utils.js';

// `beep` is the word `G-SFX` itself wraps in asterisks, and money counters and
// gunshots are the two effects it names. A brace around any other word stays
// the reviewed ambiguous case: it may not be a sound at all.
const soundWords =
	'(?:laughs?|laughing|sighs?|screams?|applause|gunshots?|beeps?|beeping|money counters?|door|phone|whistles?|snaps?|music)';
const exactSoundPattern = new RegExp(`^${soundWords}$`, 'iu');

export const soundEffectAsterisksRule: RuleDefinition = {
	id: 'sound-effect.asterisks',
	version: 3,
	defaultSeverity: 'warning',
	fixability: 'preview',
	sourceIds: ['G-SFX'],
	check(document, context) {
		const pattern = new RegExp(
			`(?:\\{(?<braceSound>${soundWords})\\}|\\[(?<bracketSound>${soundWords})\\])`,
			'giu'
		);
		return document.sections.flatMap((section) => {
			const diagnostics = section.lines.flatMap((line) =>
				matchesOutsideMarkup(line, pattern)
					.filter((match) => annotationAt(document, match.from)?.from !== match.from)
					.map((match) => {
						const sound =
							match.groups.braceSound ?? match.groups.bracketSound ?? match.text.slice(1, -1);
						const replacement = `*${sound}*`;
						const braced = match.text.startsWith('{');
						return diagnostic(
							this,
							match,
							'Use asterisks around this likely sound effect.',
							`The words in the ${braced ? 'curly braces' : 'square brackets'} look like a sound effect, and Genius writes those between asterisks. Check that this is a sound and not a lyric before you replace the ${braced ? 'braces' : 'brackets'}.`,
							[
								replacementFix(
									context,
									'preview',
									`Replace with ${replacement}`,
									match,
									replacement
								)
							]
						);
					})
			);
			const header = section.header;
			const headerSound = header?.rawNamePart.trim();
			if (
				header?.closed &&
				header.legend === undefined &&
				headerSound &&
				exactSoundPattern.test(headerSound)
			) {
				const replacement = `*${headerSound}*`;
				diagnostics.push(
					diagnostic(
						this,
						header,
						'This header looks like a sound effect that should use asterisks.',
						'The words in the brackets look like a sound, not a song part. Check that this is not a section header before you replace it.',
						[replacementFix(context, 'preview', `Replace with ${replacement}`, header, replacement)]
					)
				);
			}
			return diagnostics;
		});
	}
};
