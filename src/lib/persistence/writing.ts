import type { ProfileId } from '../profiles/types.js';
import { CONVERSION_LIMITS } from '../conversion/model.js';
import { ConversionStorageError } from './conversion.js';

/** Creation choice stays editable until the first original content is authored. */
export type DraftWriting =
	| { schema: 1; phase: 'new'; profile: ProfileId }
	| {
			schema: 1;
			phase: 'writing';
			profile: 'genius';
			export?: ExportCopy<'musixmatch'>;
	  }
	| {
			schema: 1;
			phase: 'writing';
			profile: 'musixmatch';
			export?: ExportCopy<'genius'>;
	  };

/**
 * Output edited by hand in the export dialog. `base` is the generated output
 * those edits have answered for: what the draft generated when they were made,
 * moved forward as the draft's later changes are brought in or declined. A
 * copy saved before the base was kept has none.
 */
export interface ExportCopy<Profile extends ProfileId = ProfileId> {
	profile: Profile;
	text: string;
	base?: string;
}

export type AuthoredWriting = Extract<DraftWriting, { phase: 'writing' }>;
export const CREATION_PROFILE_PREFERENCE = 'newDraftProfile';

export function otherProfile(profile: ProfileId): ProfileId {
	return profile === 'genius' ? 'musixmatch' : 'genius';
}

export function newWriting(profile: ProfileId): DraftWriting {
	return { schema: 1, phase: 'new', profile };
}

function authored(profile: ProfileId, text?: string, base?: string): AuthoredWriting {
	const copy = <Profile extends ProfileId>(target: Profile): ExportCopy<Profile> | undefined =>
		text === undefined
			? undefined
			: base === undefined
				? { profile: target, text }
				: { profile: target, text, base };
	if (profile === 'genius') {
		const state: AuthoredWriting = { schema: 1, phase: 'writing', profile };
		const output = copy('musixmatch');
		if (output) state.export = output;
		return state;
	}
	const state: AuthoredWriting = { schema: 1, phase: 'writing', profile };
	const output = copy('genius');
	if (output) state.export = output;
	return state;
}

/** Legacy drafts keep the representation that was saved, never a creation preference. */
export function legacyWriting(savedProfile: ProfileId = 'genius'): AuthoredWriting {
	return authored(savedProfile);
}

export function beginWriting(state: DraftWriting): AuthoredWriting {
	return state.phase === 'writing' ? state : authored(state.profile);
}

/**
 * A complete draft save owns the source and its edited export atomically. An
 * edit to the original never removes the export: the copy stays as written and
 * `base` is what lets the draft's later changes be brought into it.
 */
export function withExportCopy(
	state: AuthoredWriting,
	text: string,
	base?: string
): AuthoredWriting {
	if (text.length > CONVERSION_LIMITS.text || (base?.length ?? 0) > CONVERSION_LIMITS.text)
		throw new ConversionStorageError('The edited export exceeds the supported text size.');
	return authored(state.profile, text, base);
}

/** Starting an export over drops the edited copy. An original edit never does. */
export function withoutExportCopy(state: DraftWriting): DraftWriting {
	return state.phase === 'new' ? state : authored(state.profile);
}

interface StoredWriting {
	schema?: unknown;
	phase?: unknown;
	profile?: unknown;
	export?: unknown;
	text?: unknown;
	base?: unknown;
}

function object(value: unknown): value is StoredWriting {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Disk and portable files validate the whole state before keeping any edited export. */
export function parseWriting(value: unknown, conversionProfile?: ProfileId): DraftWriting {
	if (
		!object(value) ||
		value.schema !== 1 ||
		(value.phase !== 'new' && value.phase !== 'writing') ||
		(value.profile !== 'genius' && value.profile !== 'musixmatch')
	)
		throw new ConversionStorageError('The saved writing format is invalid.');
	if (conversionProfile !== undefined && value.profile !== conversionProfile)
		throw new ConversionStorageError(
			'The main format and saved lyric representation do not match.'
		);
	if (value.phase === 'new') {
		if (value.export !== undefined)
			throw new ConversionStorageError('A new writing choice cannot carry an edited export.');
		return newWriting(value.profile);
	}
	if (value.export === undefined) return authored(value.profile);
	if (
		!object(value.export) ||
		value.export.profile !== otherProfile(value.profile) ||
		typeof value.export.text !== 'string' ||
		(value.export.base !== undefined && typeof value.export.base !== 'string')
	)
		throw new ConversionStorageError('The saved export does not match its main draft.');
	return withExportCopy(authored(value.profile), value.export.text, value.export.base);
}
