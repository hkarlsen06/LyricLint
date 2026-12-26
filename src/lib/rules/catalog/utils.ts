import type {
	Diagnostic,
	DiagnosticFix,
	LyricLine,
	ParsedDocument,
	RuleContext,
	RuleDefinition,
	SupportedStyleSpan,
	TextRange
} from '#lib/core/types.js';

/**
 * A catalog lookup keyed by the lyric text as matched.
 *
 * The key is whatever the rule's own pattern found in the document, so these
 * tables are genuinely open rather than a closed set of known forms, because a
 * transcription can hold anything. The name is the contract the value type
 * cannot state on its own: every entry is one wording the reviewed guidance
 * names, and a miss is the ordinary case each rule already answers for.
 */
export interface CatalogLookup<Value> {
	readonly [form: string]: Value;
}

export function diagnostic(
	rule: RuleDefinition,
	range: TextRange,
	message: string,
	explanation: string,
	fixes?: DiagnosticFix[],
	sourceIds: string[] = rule.sourceIds
): Diagnostic {
	const finding: Diagnostic = {
		ruleId: rule.id,
		severity: rule.defaultSeverity,
		from: range.from,
		to: range.to,
		message,
		explanation,
		sourceIds,
		// `line` is the default rather than `character`, so a rule added without a
		// thought about typing is quiet while its line is being written instead of
		// arguing with every prefix of every word.
		settlesOn: rule.settlesOn ?? 'line'
	};
	if (rule.derivation) finding.derivation = true;
	if (fixes && fixes.length > 0) finding.fixes = fixes;
	return finding;
}

export function replacementFix(
	context: RuleContext,
	kind: DiagnosticFix['kind'],
	label: string,
	range: TextRange,
	insert: string
): DiagnosticFix {
	return {
		kind,
		label,
		edit: {
			baseRevision: context.revision,
			edits: [{ from: range.from, to: range.to, insert }]
		}
	};
}

// Parsed Genius links are ordered and never nest. Look up only the
// candidate offset, even on a paste with thousands of annotated words.
export function annotationAt(document: ParsedDocument, offset: number) {
	const { annotations } = document;
	let low = 0;
	let high = annotations.length;
	while (low < high) {
		const mid = Math.floor((low + high) / 2);
		const annotation = annotations[mid]!;
		if (offset < annotation.from) high = mid;
		else if (offset >= annotation.to) low = mid + 1;
		else return annotation;
	}
	return undefined;
}

export function hasUnsupportedMarkup(line: LyricLine): boolean {
	return line.styleSpans.some((span) => 'unsupported' in span);
}

export function maskedMarkupText(line: LyricLine): string {
	if (!line.text.includes('<')) return line.text;
	return line.text.replace(/<[^>]*>/gu, (tag) => ' '.repeat(tag.length));
}

interface AbsoluteMatch {
	from: number;
	to: number;
	text: string;
	groups: Record<string, string | undefined>;
}

export function matchesOutsideMarkup(
	line: LyricLine,
	pattern: RegExp,
	scope?: TextRange
): AbsoluteMatch[] {
	if (hasUnsupportedMarkup(line)) {
		return [];
	}
	pattern.lastIndex = 0;
	const offset = scope ? Math.max(line.from, scope.from) - line.from : 0;
	const end = scope ? Math.min(line.to, scope.to) - line.from : line.text.length;
	if (scope && offset >= end) return [];
	// Mask the complete original line before slicing, including tags crossing ownership edges.
	const text = maskedMarkupText(line).slice(offset, end);
	return Array.from(text.matchAll(pattern), (match) => ({
		from: line.from + offset + match.index,
		to: line.from + offset + match.index + match[0].length,
		text: line.text.slice(offset + match.index, offset + match.index + match[0].length),
		groups: match.groups ?? {}
	}));
}

export function visibleLineStart(line: LyricLine): { offset: number; text: string } | undefined {
	if (hasUnsupportedMarkup(line)) {
		return undefined;
	}
	const masked = maskedMarkupText(line);
	const match = /\S/u.exec(masked);
	if (!match) {
		return undefined;
	}
	return { offset: line.from + match.index, text: line.text.slice(match.index) };
}

export { preserveSimpleCase as preserveCase } from '../data/spelling.js';

/** The check shared by the whole-word misspelling rules: one pattern, one table. */
export function commonSpellingCheck(options: {
	applies: (language: string) => boolean;
	pattern: RegExp;
	replace: (found: string) => string;
	message: (found: string, replacement: string) => string;
	explanation: (replacement: string) => string;
}): RuleDefinition['check'] {
	return function (this: RuleDefinition, document, context) {
		if (!options.applies(context.language)) {
			return [];
		}

		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) =>
				matchesOutsideMarkup(line, options.pattern).map((match) => {
					const replacement = options.replace(match.text);
					return diagnostic(
						this,
						match,
						options.message(match.text, replacement),
						options.explanation(replacement),
						[replacementFix(context, 'preview', `Replace with ${replacement}`, match, replacement)]
					);
				})
			)
		);
	};
}

export function supportedSpans(line: LyricLine): SupportedStyleSpan[] {
	return line.styleSpans.filter((span): span is SupportedStyleSpan => !('unsupported' in span));
}

export function trimmedRange(text: string, from: number, to: number): TextRange {
	let start = from;
	let end = to;
	while (start < end && /\s/u.test(text[start] ?? '')) {
		start += 1;
	}
	while (end > start && /\s/u.test(text[end - 1] ?? '')) {
		end -= 1;
	}
	return { from: start, to: end };
}

/** A performer with this exact name outranks the word list: it is a real name. */
export function isRosterName(name: string, context: RuleContext): boolean {
	const normalized = name.trim().toLocaleLowerCase('en');
	return context.performers.some(
		(performer) =>
			performer.displayName.toLocaleLowerCase('en') === normalized ||
			performer.aliases.some((alias) => alias.toLocaleLowerCase('en') === normalized)
	);
}
