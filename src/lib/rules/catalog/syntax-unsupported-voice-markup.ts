import type {
	Diagnostic,
	DiagnosticFix,
	LegendVoiceGroup,
	Offset,
	ParsedDocument,
	RuleContext,
	RuleDefinition,
	TextEdit,
	TextRange,
	UnsupportedStyleSpan
} from '#lib/core/types.js';
import { diagnostic } from './utils.js';

const REMOVE_MARKUP_LABEL = 'Remove the tags';
const COMPLETE_TAG = /^<(\/?)([A-Za-z][\w-]*)(?:\s[^>]*)?>$/u;
const TAG_PREFIX = /^<\/?[A-Za-z][\w-]*/u;

/**
 * The supported tag a rejected one stands for. Genius renders `<em>` and
 * `<strong>` exactly as `<i>` and `<b>`, so a transcriber who typed one has
 * already said which voice the passage belongs to.
 */
const EQUIVALENT_TAG: ReadonlyMap<string, string> = new Map([
	['em', 'i'],
	['strong', 'b']
]);

function previewFix(context: RuleContext, label: string, edits: TextEdit[]): DiagnosticFix {
	return {
		kind: 'preview',
		label,
		edit: {
			baseRevision: context.revision ?? 0,
			edits
		}
	};
}

/**
 * Removal is the last answer on the card, never the only one where the markup
 * can be kept: removing the tags discards the voice assignment that rewriting
 * them preserves.
 */
function markupFixes(
	context: RuleContext,
	conversion: { label: string; edits: TextEdit[] } | undefined,
	removal: TextEdit[] | undefined
): DiagnosticFix[] | undefined {
	const fixes = [
		...(conversion ? [previewFix(context, conversion.label, conversion.edits)] : []),
		...(removal && removal.length > 0 ? [previewFix(context, REMOVE_MARKUP_LABEL, removal)] : [])
	];
	return fixes.length > 0 ? fixes : undefined;
}

/**
 * The exact range one unsupported fragment contributes to a removal.
 *
 * An unterminated fragment such as `<i sings` runs to the end of its line, so
 * only its tag-shaped prefix is removed and the lyric text after it survives.
 */
function removalRange(span: UnsupportedStyleSpan): TextRange | undefined {
	if (COMPLETE_TAG.test(span.rawTag)) {
		return { from: span.from, to: span.to };
	}
	const prefix = TAG_PREFIX.exec(span.rawTag);
	return prefix ? { from: span.from, to: span.from + prefix[0].length } : undefined;
}

function tagName(span: UnsupportedStyleSpan): { closing: boolean; name: string } | undefined {
	const match = COMPLETE_TAG.exec(span.rawTag);
	return match
		? { closing: match[1] === '/', name: (match[2] ?? '').toLocaleLowerCase('en') }
		: undefined;
}

/** Index pairs of unsupported opening and closing tags that wrap each other. */
function matchTagPairs(spans: readonly UnsupportedStyleSpan[]): Map<number, number> {
	const partners = new Map<number, number>();
	const openTags: number[] = [];

	spans.forEach((span, index) => {
		const tag = tagName(span);
		if (!tag) {
			return;
		}
		if (!tag.closing) {
			openTags.push(index);
			return;
		}
		for (let cursor = openTags.length - 1; cursor >= 0; cursor -= 1) {
			const candidate = openTags[cursor];
			if (candidate === undefined) {
				continue;
			}
			const openSpan = spans[candidate];
			if (!openSpan || tagName(openSpan)?.name !== tag.name) {
				continue;
			}
			partners.set(candidate, index);
			partners.set(index, candidate);
			// Opening tags nested inside this pair stay unmatched.
			openTags.length = cursor;
			break;
		}
	});

	return partners;
}

/**
 * Removal edits for every unsupported inline fragment, keyed by its offset.
 *
 * A wrapper's opening and closing tags are removed together so one confirmation
 * leaves the lyric line clean. Pairing never crosses a section boundary.
 */
function inlineRemovals(document: ParsedDocument): Map<Offset, TextEdit[]> {
	const removals = new Map<Offset, TextEdit[]>();

	for (const section of document.sections) {
		const spans = section.lines.flatMap((line) =>
			line.styleSpans.filter((span): span is UnsupportedStyleSpan => 'unsupported' in span)
		);
		const partners = matchTagPairs(spans);

		spans.forEach((span, index) => {
			const own = removalRange(span);
			if (!own) {
				return;
			}
			const partnerIndex = partners.get(index);
			const partnerSpan = partnerIndex === undefined ? undefined : spans[partnerIndex];
			const partner = partnerSpan ? removalRange(partnerSpan) : undefined;
			const ranges = partner ? [own, partner].sort((left, right) => left.from - right.from) : [own];
			removals.set(
				span.from,
				ranges.map((range) => ({ ...range, insert: '' }))
			);
		});
	}

	return removals;
}

/**
 * Rewrites that keep the voice, keyed by the offset of each tag they replace.
 *
 * Two shapes qualify. A paired `<em>` or `<strong>` becomes `<i>` or `<b>`. A
 * `<b>` wrapped directly around one `<i>` passage is the bold-italic slot in
 * the order `G-SECTIONS` does not write, so the two tags trade places.
 */
function inlineConversions(
	document: ParsedDocument
): Map<Offset, { label: string; edits: TextEdit[] }> {
	const conversions = new Map<Offset, { label: string; edits: TextEdit[] }>();

	for (const section of document.sections) {
		const spans = section.lines.flatMap((line) => line.styleSpans);
		const unsupported = spans.filter((span): span is UnsupportedStyleSpan => 'unsupported' in span);
		const partners = matchTagPairs(unsupported);

		unsupported.forEach((span, index) => {
			const partnerIndex = partners.get(index);
			const tag = tagName(span);
			if (partnerIndex === undefined || partnerIndex < index || !tag || tag.closing) {
				return;
			}
			const closing = unsupported[partnerIndex];
			if (!closing) {
				return;
			}
			const equivalent = EQUIVALENT_TAG.get(tag.name);
			if (equivalent) {
				const conversion = {
					label: `Replace with <${equivalent}>`,
					edits: [
						{ from: span.from, to: span.to, insert: `<${equivalent}>` },
						{ from: closing.from, to: closing.to, insert: `</${equivalent}>` }
					]
				};
				conversions.set(span.from, conversion);
				conversions.set(closing.from, conversion);
				return;
			}
			const inner = spans.find(
				(candidate) =>
					!('unsupported' in candidate) &&
					candidate.from === span.to &&
					candidate.to === closing.from &&
					candidate.rawTag === '<i>'
			);
			if (tag.name === 'b' && span.rawTag === '<b>' && inner && !('unsupported' in inner)) {
				const conversion = {
					label: 'Reorder as <i><b>',
					edits: [
						{ from: span.from, to: inner.contentFrom, insert: '<i><b>' },
						{ from: inner.contentTo, to: closing.to, insert: '</b></i>' }
					]
				};
				conversions.set(span.from, conversion);
				conversions.set(closing.from, conversion);
			}
		});
	}

	return conversions;
}

const SUPPORTED_LEGEND_MARKUP = /^(?:<i>[^<]+<\/i>|<b>[^<]+<\/b>|<i><b>[^<]+<\/b><\/i>)$/u;

/** The same two rewrites for one legend group, or nothing when neither applies. */
function legendConversion(
	group: LegendVoiceGroup
): { label: string; edits: TextEdit[] } | undefined {
	const renamed = group.raw
		.trim()
		.replace(/<(\/?)(em|strong)>/giu, (_tag, slash: string, name: string) => {
			return `<${slash}${EQUIVALENT_TAG.get(name.toLocaleLowerCase('en')) ?? name}>`;
		});
	const reordered = renamed.replace(/^<b><i>([^<]+)<\/i><\/b>$/u, '<i><b>$1</b></i>');
	if (reordered === group.raw.trim() || !SUPPORTED_LEGEND_MARKUP.test(reordered)) {
		return undefined;
	}
	const leading = group.raw.length - group.raw.trimStart().length;
	const from = group.from + leading;
	return {
		label: `Replace with ${reordered.replace(/>[^<]+</u, '>…<')}`,
		edits: [{ from, to: from + group.raw.trim().length, insert: reordered }]
	};
}

/** Removal edits stripping every tag from one legend group's exact raw text. */
function legendRemovals(group: LegendVoiceGroup): TextEdit[] {
	const edits = Array.from(group.raw.matchAll(/<\/?[A-Za-z][^>]*>/gu), (match) => ({
		from: group.from + match.index,
		to: group.from + match.index + match[0].length,
		insert: ''
	}));
	let remaining = '';
	let cursor = 0;
	for (const edit of edits) {
		remaining += group.raw.slice(cursor, edit.from - group.from);
		cursor = edit.to - group.from;
	}
	remaining += group.raw.slice(cursor);
	// Stripping the tags has to leave a performer name behind, not an empty slot.
	return remaining.trim().length > 0 ? edits : [];
}

export const syntaxUnsupportedVoiceMarkupRule: RuleDefinition = {
	id: 'syntax.unsupported-voice-markup',
	version: 3,
	defaultSeverity: 'error',
	fixability: 'preview',
	sourceIds: ['G-SECTIONS'],
	check(document, context) {
		const removals = inlineRemovals(document);
		const conversions = inlineConversions(document);
		const diagnostics: Diagnostic[] = document.syntaxIssues
			.filter((issue) => issue.code === 'unsupported-markup' || issue.code === 'malformed-markup')
			.map((issue) =>
				diagnostic(
					this,
					issue,
					'This formatting tag cannot show who is singing.',
					'Only plain text, italic (<i>), bold (<b>), and bold italic (<i><b>) tell singers apart. This tag is something else, or it is opened or closed in the wrong place. Use one of the four styles or remove the tag.',
					markupFixes(context, conversions.get(issue.from), removals.get(issue.from))
				)
			);

		for (const section of document.sections) {
			for (const group of section.header?.legendGroups ?? []) {
				if (!group.markupSupported) {
					diagnostics.push(
						diagnostic(
							this,
							group,
							'A formatting tag in this header cannot show who is singing.',
							'Only plain text, italic (<i>), bold (<b>), and bold italic (<i><b>) tell singers apart. Use one of the four styles for this name or remove the tag.',
							markupFixes(context, legendConversion(group), legendRemovals(group))
						)
					);
				}
			}
		}
		return diagnostics;
	}
};
