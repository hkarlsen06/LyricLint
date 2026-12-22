import type { Diagnostic, RuleDefinition, TextRange } from '#lib/core/types.js';
import { INVISIBLE_CHARACTERS } from '#lib/core/invisible-characters.js';
import { diagnostic, replacementFix } from './utils.js';

/** Whitespace that is not a line terminator, sitting at the end of a line. */
const TRAILING_WHITESPACE = /[^\S\r\n]+(?=\r\n|\n|\r|$)/gu;

export const textInvisibleCharactersRule: RuleDefinition = {
	id: 'text.invisible-characters',
	version: 1,
	defaultSeverity: 'warning',
	fixability: 'safe',
	sourceIds: ['G-ADD-SONGS'],
	// A zero-width space is one the moment it lands, and nothing typed after it
	// makes it visible. The trailing run below is the other half of this rule and
	// overrides the tier per finding, because trailing is only trailing until the
	// next character.
	settlesOn: 'character',
	check(document, context) {
		const diagnostics: Diagnostic[] = [];
		const text = document.text;
		const trailingOffsets = new Set<number>();

		for (const match of text.matchAll(TRAILING_WHITESPACE)) {
			const range: TextRange = { from: match.index, to: match.index + match[0].length };
			for (let offset = range.from; offset < range.to; offset += 1) {
				trailingOffsets.add(offset);
			}
			diagnostics.push({
				...diagnostic(
					this,
					range,
					'This line ends with spaces you cannot see.',
					'They follow along when you copy the lyrics. Removing them changes nothing that readers can see.',
					[replacementFix(context, 'safe', 'Remove the spaces', range, '')]
				),
				// Every space between two words is trailing whitespace for as long as
				// it takes to type the next word, and the pause in the middle of that
				// is a transcriber listening, not a line they have finished.
				settlesOn: 'caret'
			});
		}

		for (let index = 0; index < text.length; index += 1) {
			// A trailing run is already reported as one finding; reporting the
			// characters inside it again would put two safe fixes on the same
			// offsets, and arbitration would drop one of them at random.
			if (trailingOffsets.has(index)) {
				continue;
			}
			const invisible = INVISIBLE_CHARACTERS.get(text[index] ?? '');
			if (!invisible) {
				continue;
			}

			const range: TextRange = { from: index, to: index + 1 };
			diagnostics.push(
				diagnostic(
					this,
					range,
					`This is ${invisible.description}, not the character it looks like.`,
					`Text you paste can bring ${invisible.description} with it. It looks like a normal space, or like nothing at all, but it follows along when you copy the lyrics.`,
					[replacementFix(context, 'safe', invisible.fixLabel, range, invisible.replacement)]
				)
			);
		}

		return diagnostics;
	}
};
