import type { RuleContext, RuleDefinition } from '#lib/core/types.js';
import { diagnostic, replacementFix } from './utils.js';

function knownLabel(label: string, context: RuleContext): boolean {
	const normalized = label.trim().toLocaleLowerCase('en');
	if (/^(?:all|both|together|solo|duet|[a-z])$/iu.test(normalized)) {
		return true;
	}
	return context.performers.some(
		(performer) =>
			performer.displayName.toLocaleLowerCase('en') === normalized ||
			performer.aliases.some((alias) => alias.toLocaleLowerCase('en') === normalized)
	);
}

export const performerLineLabelForbiddenRule: RuleDefinition = {
	id: 'performer.line-label-forbidden',
	version: 2,
	defaultSeverity: 'warning',
	fixability: 'preview',
	sourceIds: ['G-SECTIONS'],
	check(document, context) {
		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) => {
				// A line that is nothing but the label parses as a section header, so
				// every match here keeps a lyric behind the label it drops.
				const match = /^\s*\[([^\]\n]{1,80})\]\s+/u.exec(line.text);
				if (!match || !knownLabel(match[1] ?? '', context)) {
					return [];
				}
				const localFrom = match.index + match[0].indexOf('[');
				const range = {
					from: line.from + localFrom,
					to: line.from + localFrom + (match[1]?.length ?? 0) + 2
				};
				return [
					diagnostic(
						this,
						range,
						'Do not label individual lyric lines with bracketed performer names.',
						'Name the performer in the section header instead, and give their lines the same italic or bold as the name. If you only remove the label, the lyrics no longer show who sings this line.',
						[
							// The label and the space that separated it from the lyric go
							// together; any indentation in front of it is left alone.
							replacementFix(
								context,
								'preview',
								'Remove the line label',
								{ from: range.from, to: line.from + match.index + match[0].length },
								''
							)
						]
					)
				];
			})
		);
	}
};
