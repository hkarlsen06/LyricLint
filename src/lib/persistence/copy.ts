// Rules: docs/subsystems/drafts.md and docs/subsystems/section-links.md. Read both before changing this file, and update them with any behavior change.
import type { CompareBaselineRecord, SectionLink, UnclearMark } from '../core/types.js';
import { validateLinkPassages } from '../core/link-record.js';
import {
	copyConversionEnvelope,
	parseConversionRecovery,
	parseOriginalRecovery
} from './conversion.js';
import { hasConversionMetadata } from './conversion.js';
import { parseWriting, beginWriting } from './writing.js';
import type { DraftRecord } from './types.js';

/** Rich state is authoritative; legacy view coordinates are migration inputs only. */
export function copyConversionFields(source: DraftRecord, target: DraftRecord): void {
	if (source.storageWriteId !== undefined) {
		if (
			!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u.test(source.storageWriteId)
		)
			throw new Error('Invalid draft write identity.');
		target.storageWriteId = source.storageWriteId;
	}
	if (source.originalRecovery !== undefined)
		target.originalRecovery = parseOriginalRecovery(source.originalRecovery);
	if (source.storageGeneration !== undefined) {
		if (!Number.isSafeInteger(source.storageGeneration) || source.storageGeneration < 0) {
			throw new Error('Invalid draft storage generation.');
		}
		target.storageGeneration = source.storageGeneration;
	}
	if (source.conversionRecovery !== undefined) {
		target.conversionRecovery = parseConversionRecovery(source.conversionRecovery, source.text);
		if (
			source.conversion === undefined ||
			JSON.stringify(source.conversion) !== JSON.stringify(source.conversionRecovery.checkpoint)
		) {
			throw new Error('The recovery checkpoint and conversion document do not match.');
		}
	}
	if (source.conversion !== undefined) {
		if (
			source.conversion.model.defaultLanguage !== source.language &&
			source.conversionRecovery === undefined
		) {
			throw new Error('The draft language and conversion document do not match.');
		}
		target.conversion = copyConversionEnvelope(
			source.conversion,
			target.conversionRecovery ? undefined : source.text
		);
		delete target.lineAnchors;
		delete target.sectionLinks;
	}
	if (source.writing !== undefined) {
		const writing = parseWriting(source.writing, target.conversion?.profile);
		target.writing =
			writing.phase === 'new' &&
			(source.text.length > 0 ||
				hasConversionMetadata(source.conversion) ||
				source.conversionRecovery !== undefined ||
				source.originalRecovery !== undefined)
				? beginWriting(writing)
				: writing;
	}
}

/**
 * A deep copy of a draft's section links.
 *
 * Shared rather than written out at each of the copiers, because this is the
 * exact shape of the bug `docs/subsystems/drafts.md` warns about: `copySnapshot` and
 * `copyDraft` each list the fields they keep by hand, and both of them spelled
 * out `{ lines: [...link.lines] }`. A link that gained a second field (which is
 * what happened the moment two choruses were allowed to differ) would have been
 * dropped on the way past by both of them, silently, while the editor, the
 * controller and the repository all looked correct.
 *
 * One function is not a guarantee either, but it is one place to change instead
 * of two to remember.
 */
export function copySectionLinks(links: readonly SectionLink[]): SectionLink[] {
	return links.map((link) => {
		const copy: SectionLink = { lines: [...link.lines] };
		if (link.holes) copy.holes = link.holes.map((hole) => ({ ...hole }));
		// Repository reads pass here before the editor can inspect an IndexedDB row.
		// Validate atomically, and retain [] rather than activating a legacy mirror.
		Object.assign(copy, validateLinkPassages(link, link.lines));
		return copy;
	});
}

/**
 * A copy of the Compare dialog's baseline, shared by the same four copiers for
 * the same reason as the links above: a field spelled out by hand in each of
 * them is dropped in silence by whichever one a later change misses.
 */
export function copyCompareBaseline(baseline: CompareBaselineRecord): CompareBaselineRecord {
	return { text: baseline.text, pastedAt: baseline.pastedAt };
}

/**
 * The remembered `[?]` moments a record holds, or undefined when it holds none
 * that can be read. Every reader and copier passes here, files included: a
 * moment that cannot be read costs one listen, so it is dropped and the draft
 * kept.
 */
export function copyUnclearMarks(marks: unknown): UnclearMark[] | undefined {
	if (!Array.isArray(marks)) return undefined;
	const copied = marks.flatMap((mark: Partial<UnclearMark> | null) => {
		const { from, time } = mark ?? {};
		return typeof from === 'number' &&
			Number.isSafeInteger(from) &&
			from >= 0 &&
			typeof time === 'number' &&
			Number.isFinite(time) &&
			time >= 0
			? [{ from, time }]
			: [];
	});
	return copied.length > 0 ? copied : undefined;
}
