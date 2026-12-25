import { canLintHeaderLanguage, getLanguagePack } from '#lib/languages/registry.js';
import type {
	Diagnostic,
	RuleDefinition,
	Section,
	SectionHeader,
	TextEdit
} from '#lib/core/types.js';
import { loneVerseTerm, romanNumeral } from './section-header-forms.js';
import { diagnostic, replacementFix } from './utils.js';

function semanticPart(header: SectionHeader, language: string): string | undefined {
	const pack = getLanguagePack(language);
	if (!canLintHeaderLanguage(pack)) return undefined;
	const normalized = header.namePart.trim().toLocaleLowerCase(pack.tag);
	return pack.headers.find((entry) =>
		entry.terms.some((term) => term.toLocaleLowerCase(pack.tag) === normalized)
	)?.semanticPart;
}

function ordinalRemovalRange(header: SectionHeader) {
	return header.ordinalRange
		? { from: header.nameRange.to, to: header.ordinalRange.to }
		: undefined;
}

function bodyKey(section: Section): string {
	return section.lines.map((line) => line.text).join('\n');
}

/**
 * The edit that puts `expected` on a verse header.
 *
 * A header that already carries a number has its digits replaced; one that
 * carries none takes an insertion at the end of its name, which is before the
 * legend rather than at the end of the header, so `[Vers: Ane]` numbers as
 * `[Vers 1: Ane]`.
 */
function numberEdit(header: SectionHeader, expected: number): TextEdit {
	return header.ordinalRange
		? { from: header.ordinalRange.from, to: header.ordinalRange.to, insert: String(expected) }
		: { from: header.nameRange.to, to: header.nameRange.to, insert: ` ${expected}` };
}

export const sectionVerseNumberingRule: RuleDefinition = {
	id: 'section.verse-numbering',
	version: 3,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['G-SECTION-NUMBERING'],
	// Whether a song has one distinct verse is unanswerable until it has been
	// written. Typed top to bottom a song has exactly one verse for the first
	// third of the session, so this fired on `[Verse 1` and told the transcriber
	// to unnumber a verse they were about to number correctly.
	settlesOn: 'document',
	check(document, context) {
		const diagnostics: Diagnostic[] = [];
		const verses: Section[] = [];
		const pack = getLanguagePack(context.language);
		const sourceIds = ['G-SECTION-NUMBERING', ...pack.sourceIds];
		for (const section of document.sections) {
			const header = section.header;
			if (!header) continue;
			const part = semanticPart(header, context.language);
			if (part === 'Verse') {
				verses.push(section);
				continue;
			}
			const removal = ordinalRemovalRange(header);
			if (!removal || part === undefined) continue;
			// A Part is the one other header the guide numbers, in Roman numerals:
			// taking the number off `[Part 2]` would leave two parts named alike.
			const numeral =
				part === 'Part' && header.ordinal !== undefined ? romanNumeral(header.ordinal) : undefined;
			if (numeral && header.ordinalRange) {
				diagnostics.push(
					diagnostic(
						this,
						header.ordinalRange,
						'Number Part headers with Roman numerals.',
						'The Genius section guide uses 1, 2, 3 for verses, and writes the parts of a song as Part I, Part II, Part III.',
						[
							replacementFix(
								context,
								'preview',
								`Replace with ${numeral}`,
								header.ordinalRange,
								numeral
							)
						],
						sourceIds
					)
				);
				continue;
			}
			diagnostics.push(
				diagnostic(
					this,
					header.ordinalRange ?? removal,
					`Do not number ${part} headers.`,
					'The Genius section guide keeps numbers for verses.',
					[replacementFix(context, 'preview', 'Remove section number', removal, '')],
					sourceIds
				)
			);
		}

		// Verses still waiting for their words repeat nothing, so each takes a number of its own.
		const numberByBody = new Map<string, number>();
		const numbers = new Map<Section, number>();
		let distinct = 0;
		for (const verse of verses) {
			const key = bodyKey(verse).trim();
			const number = (key && numberByBody.get(key)) || ++distinct;
			numberByBody.set(key, number);
			numbers.set(verse, number);
		}
		if (distinct === 1) {
			const loneTerm = loneVerseTerm(pack.tag);
			for (const verse of verses) {
				const header = verse.header;
				const removal = header && ordinalRemovalRange(header);
				if (!header?.ordinalRange || !removal) continue;
				diagnostics.push(
					diagnostic(
						this,
						header.ordinalRange,
						'This song has only one verse, so it needs no number.',
						loneTerm
							? `In ${pack.displayName}, the only verse of a song has the header “${loneTerm}”, even if it repeats.`
							: 'The Genius section guide does not number the only verse of a song, even if it repeats.',
						[
							loneTerm
								? replacementFix(
										context,
										'preview',
										`Replace with ${loneTerm}`,
										{ from: header.nameRange.from, to: header.ordinalRange.to },
										loneTerm
									)
								: replacementFix(context, 'preview', 'Remove verse number', removal, '')
						],
						sourceIds
					)
				);
			}
			return diagnostics;
		}

		// Every verse whose header does not already say the number this song's
		// distinct verses give it, in document order.
		const wanted = verses.flatMap((verse) => {
			const header = verse.header;
			const expected = numbers.get(verse);
			return header && expected !== undefined && header.ordinal !== expected
				? [{ header, expected }]
				: [];
		});
		if (wanted.length === 0) {
			return diagnostics;
		}

		if (wanted.every(({ header }) => header.ordinal !== undefined)) {
			// Every verse is numbered and some of the numbers disagree with the
			// order the song's distinct verses appear in. That is one wrong number
			// per header rather than a song that was never enumerated, so each one
			// is its own finding with its own correction.
			for (const { header, expected } of wanted) {
				if (!header.ordinalRange) continue;
				diagnostics.push(
					diagnostic(
						this,
						header.ordinalRange,
						`This verse should be numbered ${expected}.`,
						'Verses are numbered in order. A verse that repeats word for word keeps the number it had the first time.',
						[
							replacementFix(
								context,
								'preview',
								`Replace with ${expected}`,
								header.ordinalRange,
								String(expected)
							)
						],
						sourceIds
					)
				);
			}
			return diagnostics;
		}

		// A verse carries no number at all, so what is missing is the enumeration
		// itself. Two verses written out is a song that needs numbering, and a
		// verse still waiting for its words is not evidence of one, so the
		// trigger counts the verses that have words, while the numbers themselves
		// still count every verse. Otherwise pressing Enter on a fresh `[Verse]`
		// would ask for numbering before there was a second verse to distinguish.
		const written = new Set(verses.map(bodyKey).filter((key) => key.length > 0));
		if (written.size < 2) {
			return diagnostics;
		}

		const [lead, ...rest] = wanted;
		if (!lead) {
			return diagnostics;
		}
		// One finding for the song, not one per header. Numbering is a single
		// decision about a set, and a card per verse would be the same sentence down
		// a column, and each of them would only do part of the job.
		const scope =
			verses.length === distinct
				? `This song has ${verses.length} verses, and each one has different words.`
				: `This song has ${verses.length} verse headers and ${distinct} different verses. A verse that repeats word for word keeps the number it had the first time.`;
		const only = wanted.length === 1;
		const finding = diagnostic(
			this,
			{ from: lead.header.from, to: lead.header.to },
			only ? `This verse should be numbered ${lead.expected}.` : "Number this song's verses.",
			`${scope} The Genius section guide numbers different verses in order, so readers can tell them apart.`,
			[
				{
					kind: 'preview',
					label: only ? `Number this verse ${lead.expected}` : 'Number the verses',
					edit: {
						baseRevision: context.revision,
						edits: wanted.map(({ header, expected }) => numberEdit(header, expected))
					}
				}
			],
			sourceIds
		);
		if (rest.length > 0) {
			finding.relatedRanges = rest.map(({ header }) => ({ from: header.from, to: header.to }));
		}
		diagnostics.push(finding);
		return diagnostics;
	}
};
