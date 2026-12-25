import { parseWriting } from './writing.js';
import { normalizeGeniusUrl } from '../core/genius-url.js';
import { copyConversionFields, copyUnclearMarks } from './copy.js';
import {
	parseConversionEnvelope,
	parseConversionRecovery,
	parseOriginalRecovery,
	localRecoverySource
} from './conversion.js';
import { validateLinkPassages } from '../core/link-record.js';
import Dexie, { type ObservabilitySet } from 'dexie';

import { randomId } from '../core/random-id.js';
import { mutatedKeys } from './mutation-keys.js';
import { UNSAVED_CURRENT_KEY } from './draft-repository.js';
import {
	invalidBackup,
	MAX_JSON_BYTES,
	readBackupEntries,
	WorkspaceBackupError,
	type Json
} from './backup-reader.js';
import { ASSISTANT_DRAFT_ACCESS_PREFIX } from '../assistant/permissions.js';
import {
	MAX_RECENT_LANGUAGES,
	RECENT_LANGUAGES_KEY,
	parseRecentLanguages
} from './recent-languages.js';
import type { LyricLintDatabase } from './database.js';
import type {
	AppMetadataRecord,
	BackupHandleRecord,
	DraftRecord,
	MediaHandleRecord,
	PerformerRecord,
	DraftIgnoreStore
} from './types.js';

const FORMAT = 'lyriclint-workspace';
const VERSION = 3;
const HANDLE_KEY = 'workspace';
const AUTOSAVE_DELAY_MS = 750;
const POSITION_BACKUP_DELAY_MS = 30_000;
const CURRENT_DRAFT_KEY = 'currentDraftId';

type SerializableMediaRecord = Omit<MediaHandleRecord, 'handle'>;
type FilePermission = 'granted' | 'prompt' | 'denied';
type BackupStatus = 'idle' | 'saving' | 'saved' | 'failed';

interface WritableFileHandle extends FileSystemFileHandle {
	createWritable(): Promise<FileSystemWritableFileStream>;
	queryPermission(options: { mode: 'readwrite' }): Promise<FilePermission>;
	requestPermission(options: { mode: 'readwrite' }): Promise<FilePermission>;
}

type SaveFilePicker = (options: {
	suggestedName: string;
	types: Array<{ description: string; accept: Record<string, string[]> }>;
}) => Promise<WritableFileHandle>;

declare global {
	interface Window {
		/**
		 * The File System Access picker, which the DOM types do not declare and
		 * Firefox does not implement, hence optional, and read through a
		 * presence check before it is ever called.
		 */
		showSaveFilePicker?: SaveFilePicker;
	}
}

/** One draft's suppressed occurrences, as the backup carries them. */
interface IgnoredDiagnosticsRecord {
	draftId: string;
	keys: string[];
}

interface WorkspaceBackupFile {
	format: typeof FORMAT;
	version: 1 | 2 | typeof VERSION;
	createdAt: string;
	drafts: DraftRecord[];
	appMetadata: AppMetadataRecord[];
	media: SerializableMediaRecord[];
	ignoredDiagnostics: IgnoredDiagnosticsRecord[];
}

export interface WorkspaceBackupState {
	supported: boolean;
	linkedFileName?: string;
	permission?: FilePermission;
	status: BackupStatus;
}

export interface WorkspaceBackupController {
	state(): WorkspaceBackupState;
	subscribe(listener: (state: WorkspaceBackupState) => void): () => void;
	serialize(): Promise<string>;
	restore(file: File): Promise<number>;
	chooseFile(beforeWrite: () => Promise<void>): Promise<boolean>;
	requestPermission(beforeWrite: () => Promise<void>): Promise<boolean>;
	unlink(): Promise<void>;
	schedule(): void;
	flush(): Promise<void>;
	destroy(): void;
}

interface WorkspaceBackupOptions {
	showSaveFilePicker?: SaveFilePicker;
	now?: () => string;
	ignoreStore?: DraftIgnoreStore;
}

export { WorkspaceBackupError };

/** A JSON object, which is the shape every record in a backup has to be. */
type JsonObject = { [key: string]: Json };

function isRecord(value: Json | undefined): value is JsonObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: Json | undefined): value is string {
	return typeof value === 'string';
}

function isNumber(value: Json | undefined): value is number {
	return typeof value === 'number';
}

/** `Number.isInteger` as a narrowing, since it answers false for every non-number. */
function isInteger(value: Json | undefined): value is number {
	return Number.isInteger(value);
}

/** A link's membership is 1-based header lines, so zero and below name nothing. */
function isHeaderLine(value: Json | undefined): value is number {
	return isInteger(value) && value >= 1;
}

function stringField(record: JsonObject, key: string): string {
	const value = record[key];
	if (!isString(value)) throw new WorkspaceBackupError(`Invalid ${key} in backup.`);
	return value;
}

function optionalStringField(record: JsonObject, key: string): string | undefined {
	const value = record[key];
	if (value !== undefined && !isString(value)) {
		throw new WorkspaceBackupError(`Invalid ${key} in backup.`);
	}
	return value;
}

function optionalNumberField(record: JsonObject, key: string): number | undefined {
	const value = record[key];
	if (value !== undefined && (!isNumber(value) || !Number.isFinite(value) || value < 0)) {
		throw new WorkspaceBackupError(`Invalid ${key} in backup.`);
	}
	return value;
}

function parsePerformer(value: Json): PerformerRecord {
	if (!isRecord(value)) throw new WorkspaceBackupError('Invalid performer in backup.');
	const aliases = value.aliases;
	if (!Array.isArray(aliases) || !aliases.every(isString)) {
		throw new WorkspaceBackupError('Invalid performer aliases in backup.');
	}
	if (!isNumber(value.order) || !Number.isInteger(value.order) || value.order < 0) {
		throw new WorkspaceBackupError('Invalid performer order in backup.');
	}
	return {
		id: stringField(value, 'id'),
		displayName: stringField(value, 'displayName'),
		normalizedKey: stringField(value, 'normalizedKey'),
		aliases: [...aliases],
		colorId: stringField(value, 'colorId'),
		order: value.order
	};
}

function parseDraft(value: Json): DraftRecord {
	if (!isRecord(value)) throw new WorkspaceBackupError("Invalid 'scribe in backup.");
	if (!Array.isArray(value.performers)) {
		throw new WorkspaceBackupError("Invalid 'scribe performers in backup.");
	}
	const text = stringField(value, 'text');
	const draft: DraftRecord = {
		id: stringField(value, 'id'),
		title: stringField(value, 'title'),
		text,
		language: stringField(value, 'language'),
		performers: value.performers.map(parsePerformer),
		createdAt: stringField(value, 'createdAt'),
		updatedAt: stringField(value, 'updatedAt'),
		ruleSetVersion: stringField(value, 'ruleSetVersion')
	};
	if (value.storageWriteId !== undefined)
		draft.storageWriteId = stringField(value, 'storageWriteId');
	if (value.storageGeneration !== undefined) {
		if (!Number.isSafeInteger(value.storageGeneration) || Number(value.storageGeneration) < 0) {
			throw new WorkspaceBackupError('Invalid storage generation in backup.');
		}
		draft.storageGeneration = Number(value.storageGeneration);
	}
	try {
		if (value.originalRecovery !== undefined)
			draft.originalRecovery = parseOriginalRecovery(value.originalRecovery);
		if (value.conversionRecovery !== undefined) {
			draft.conversionRecovery = parseConversionRecovery(value.conversionRecovery, text);
		}
		if (value.conversion !== undefined) {
			draft.conversion = parseConversionEnvelope(
				value.conversion,
				draft.conversionRecovery ? undefined : text
			);
		}
		if (value.writing !== undefined)
			draft.writing = parseWriting(value.writing, draft.conversion?.profile);
		copyConversionFields(draft, draft);
	} catch (error) {
		throw new WorkspaceBackupError(
			error instanceof Error ? error.message : 'Invalid conversion document in backup.'
		);
	}

	if (value.geniusUrl !== undefined) {
		const geniusUrl = normalizeGeniusUrl(value.geniusUrl);
		if (geniusUrl === undefined)
			throw new WorkspaceBackupError('Invalid Genius page link in backup.');
		draft.geniusUrl = geniusUrl;
	}

	const originalText = optionalStringField(value, 'originalText');
	if (originalText !== undefined) draft.originalText = originalText;

	if (value.editorSelection !== undefined) {
		if (!isRecord(value.editorSelection)) {
			throw new WorkspaceBackupError('Invalid editor selection in backup.');
		}
		const { anchor, head } = value.editorSelection;
		if (
			!isInteger(anchor) ||
			!isInteger(head) ||
			anchor < 0 ||
			head < 0 ||
			anchor > text.length ||
			head > text.length
		) {
			throw new WorkspaceBackupError('Invalid editor selection in backup.');
		}
		draft.editorSelection = { anchor, head };
	}

	if (value.lineAnchors !== undefined) {
		if (!Array.isArray(value.lineAnchors)) {
			throw new WorkspaceBackupError('Invalid line anchors in backup.');
		}
		draft.lineAnchors = value.lineAnchors.map((anchor) => {
			if (
				!isRecord(anchor) ||
				!isInteger(anchor.line) ||
				anchor.line < 1 ||
				!isNumber(anchor.time) ||
				!Number.isFinite(anchor.time) ||
				anchor.time < 0
			) {
				throw new WorkspaceBackupError('Invalid line anchor in backup.');
			}
			return { line: anchor.line, time: anchor.time };
		});
	}

	const unclearMarks = copyUnclearMarks(value.unclearMarks);
	if (unclearMarks) draft.unclearMarks = unclearMarks;

	if (value.sectionLinks !== undefined) {
		if (!Array.isArray(value.sectionLinks)) {
			throw new WorkspaceBackupError('Invalid section links in backup.');
		}
		draft.sectionLinks = value.sectionLinks.map((link) => {
			if (!isRecord(link) || !Array.isArray(link.lines)) {
				throw new WorkspaceBackupError('Invalid section link in backup.');
			}
			const lines = link.lines;
			if (lines.length < 2 || !lines.every(isHeaderLine)) {
				throw new WorkspaceBackupError('Invalid section link in backup.');
			}
			if (link.holes !== undefined && !Array.isArray(link.holes)) {
				throw new WorkspaceBackupError('Invalid section link in backup.');
			}
			// A run whose numbers cannot be read is dropped rather than throwing: the
			// link itself is still good, and losing a difference costs the user one
			// re-tick, while refusing the whole backup costs them the draft.
			const holes = (link.holes ?? []).flatMap((hole) =>
				isRecord(hole) &&
				isInteger(hole.line) &&
				isInteger(hole.column) &&
				isInteger(hole.endLine) &&
				isInteger(hole.endColumn)
					? [
							{
								line: hole.line,
								column: hole.column,
								endLine: hole.endLine,
								endColumn: hole.endColumn
							}
						]
					: []
			);
			return {
				...(holes.length > 0 ? { lines, holes } : { lines }),
				...validateLinkPassages(link, lines, text.split('\n'))
			};
		});
	}

	// A baseline that cannot be read is dropped rather than throwing: it is a
	// paste the user can repeat in one press, while refusing the whole backup
	// costs them the draft.
	if (isRecord(value.compareBaseline)) {
		const { text: baselineText, pastedAt } = value.compareBaseline;
		if (isString(baselineText) && isString(pastedAt)) {
			draft.compareBaseline = { text: baselineText, pastedAt };
		}
	}

	copyConversionFields(draft, draft);
	return draft;
}

function parseMetadata(value: Json): AppMetadataRecord {
	if (!isRecord(value)) throw new WorkspaceBackupError('Invalid application metadata in backup.');
	return {
		key: stringField(value, 'key'),
		value: stringField(value, 'value'),
		updatedAt: stringField(value, 'updatedAt')
	};
}

const mediaSources = new Set<string>(['file', 'youtube', 'spotify', 'apple']);

/**
 * One of the four kinds a remembered source can be.
 *
 * A set rather than a chain of inequalities: a fourth source made the chain
 * long enough to read wrong, and a fifth would make it longer.
 */
function isMediaSource(value: string): value is NonNullable<SerializableMediaRecord['source']> {
	return mediaSources.has(value);
}

function parseMedia(value: Json): SerializableMediaRecord {
	if (!isRecord(value)) throw new WorkspaceBackupError('Invalid remembered media in backup.');
	const source = optionalStringField(value, 'source');
	const videoId = optionalStringField(value, 'videoId');
	const trackId = optionalStringField(value, 'trackId');
	const songId = optionalStringField(value, 'songId');
	const size = optionalNumberField(value, 'size');
	const position = optionalNumberField(value, 'position');
	const recordingId = optionalStringField(value, 'recordingId');
	if (recordingId !== undefined && !/^file:[A-Za-z0-9_-]{1,200}$/u.test(recordingId))
		throw new WorkspaceBackupError('Invalid local recording identity in backup.');
	if (source !== undefined && !isMediaSource(source)) {
		throw new WorkspaceBackupError('Invalid media source in backup.');
	}
	const record: SerializableMediaRecord = {
		draftId: stringField(value, 'draftId'),
		name: stringField(value, 'name'),
		attachedAt: stringField(value, 'attachedAt')
	};
	if (source !== undefined) record.source = source;
	if (videoId !== undefined) record.videoId = videoId;
	if (trackId !== undefined) record.trackId = trackId;
	if (songId !== undefined) record.songId = songId;
	if (size !== undefined) record.size = size;
	if (position !== undefined) record.position = position;
	if (recordingId !== undefined) record.recordingId = recordingId;
	return record;
}

/**
 * An imported metadata row rewritten for the id its draft actually landed
 * under, or nothing where it describes a draft this import does not carry.
 *
 * `assistantDraftAccess:<id>` names a draft, and a colliding id is remapped on
 * the way in, so imported verbatim the decision would answer for whichever
 * local draft happens to hold the old id. A decision whose draft is not in the
 * import at all is an orphan nothing ever clears, because deleting a draft
 * sweeps only its own key.
 */
function remapImportedMetadata(
	record: AppMetadataRecord,
	idMap: ReadonlyMap<string, string>
): AppMetadataRecord | undefined {
	if (record.key.startsWith('conversionRecovery:')) {
		const source = idMap.get(record.key.slice('conversionRecovery:'.length));
		const recovery = idMap.get(record.value);
		return source && recovery
			? { ...record, key: `conversionRecovery:${source}`, value: recovery }
			: undefined;
	}
	if (!record.key.startsWith(ASSISTANT_DRAFT_ACCESS_PREFIX)) return record;
	const importedId = idMap.get(record.key.slice(ASSISTANT_DRAFT_ACCESS_PREFIX.length));
	return importedId === undefined
		? undefined
		: { ...record, key: `${ASSISTANT_DRAFT_ACCESS_PREFIX}${importedId}` };
}

function unique(values: readonly string[], label: string): void {
	if (new Set(values).size !== values.length) {
		throw new WorkspaceBackupError(`Duplicate ${label} in backup.`);
	}
}

function parseIgnoredDiagnostics(value: Json): IgnoredDiagnosticsRecord {
	if (!isRecord(value) || !Array.isArray(value.keys)) {
		throw new WorkspaceBackupError('Invalid ignored diagnostics in backup.');
	}
	const keys = value.keys;
	if (!keys.every(isString)) {
		throw new WorkspaceBackupError('Invalid ignored diagnostic in backup.');
	}
	return {
		draftId: stringField(value, 'draftId'),
		keys: [...new Set(keys)].sort()
	};
}

function unsupportedBackup(): WorkspaceBackupError {
	return new WorkspaceBackupError('This LyricLint backup version is not supported.');
}

function incompleteBackup(): WorkspaceBackupError {
	return new WorkspaceBackupError('This LyricLint backup is incomplete.');
}

function supportedVersion(
	format: Json | undefined,
	version: Json | undefined
): WorkspaceBackupFile['version'] {
	if (format !== FORMAT || (version !== 1 && version !== 2 && version !== VERSION)) {
		throw unsupportedBackup();
	}
	return version;
}

export function parseWorkspaceBackup(text: string): WorkspaceBackupFile {
	let value: Json;
	try {
		value = JSON.parse(text);
	} catch {
		throw invalidBackup();
	}
	if (!isRecord(value)) throw unsupportedBackup();
	const version = supportedVersion(value.format, value.version);
	if (
		!Array.isArray(value.drafts) ||
		!Array.isArray(value.appMetadata) ||
		!Array.isArray(value.media) ||
		!Array.isArray(value.ignoredDiagnostics)
	) {
		throw incompleteBackup();
	}

	return checkedBackup({
		version,
		createdAt: value.createdAt,
		drafts: value.drafts.map(parseDraft),
		appMetadata: value.appMetadata.map(parseMetadata),
		media: value.media.map(parseMedia),
		ignoredDiagnostics: value.ignoredDiagnostics.map(parseIgnoredDiagnostics)
	});
}

/**
 * Read a backup too large to parse in one piece.
 *
 * Every export opens with its format and version, so a file that does not is
 * refused before its content is read. Each record then passes the same parser
 * as in a small file, on its own, before the next one is read.
 */
async function readLargeBackup(file: File): Promise<WorkspaceBackupFile> {
	const drafts: DraftRecord[] = [];
	const appMetadata: AppMetadataRecord[] = [];
	const media: SerializableMediaRecord[] = [];
	const ignoredDiagnostics: IgnoredDiagnosticsRecord[] = [];
	const lists = new Map<string, (value: Json) => void>([
		['drafts', (value) => drafts.push(parseDraft(value))],
		['appMetadata', (value) => appMetadata.push(parseMetadata(value))],
		['media', (value) => media.push(parseMedia(value))],
		['ignoredDiagnostics', (value) => ignoredDiagnostics.push(parseIgnoredDiagnostics(value))]
	]);
	const opened = new Set<string>();
	let formatRead = false;
	let version: WorkspaceBackupFile['version'] | undefined;
	let createdAt: Json | undefined;
	for await (const entry of readBackupEntries(file, new Set(lists.keys()))) {
		if (version === undefined) {
			const expected = formatRead ? 'version' : 'format';
			if (entry.kind !== 'field' || entry.key !== expected) throw unsupportedBackup();
			if (formatRead) version = supportedVersion(FORMAT, entry.value);
			else if (entry.value !== FORMAT) throw unsupportedBackup();
			formatRead = true;
		} else if (entry.kind === 'list') opened.add(entry.key);
		else if (entry.kind === 'item') lists.get(entry.key)?.(entry.value);
		else if (entry.key === 'createdAt') createdAt = entry.value;
	}
	if (version === undefined) throw unsupportedBackup();
	if (opened.size !== lists.size) throw incompleteBackup();
	return checkedBackup({ version, createdAt, drafts, appMetadata, media, ignoredDiagnostics });
}

/** What has to hold between the records, once each one has been read on its own. */
function checkedBackup(
	content: Omit<WorkspaceBackupFile, 'format' | 'createdAt'> & { createdAt: Json | undefined }
): WorkspaceBackupFile {
	const { version, createdAt, drafts, appMetadata, media, ignoredDiagnostics } = content;
	if (version !== 3 && drafts.some((draft) => draft.writing !== undefined))
		throw new WorkspaceBackupError('Writing state requires backup version 3.');
	if (
		version === 1 &&
		drafts.some(
			(draft) =>
				draft.conversion !== undefined ||
				draft.conversionRecovery !== undefined ||
				draft.originalRecovery !== undefined
		)
	) {
		throw new WorkspaceBackupError('A conversion backup must use the current file version.');
	}
	unique(
		drafts.map((draft) => draft.id),
		"'scribe IDs"
	);
	unique(
		appMetadata.map((metadata) => metadata.key),
		'metadata keys'
	);
	unique(
		media.map((record) => record.draftId),
		'media records'
	);
	unique(
		ignoredDiagnostics.map((record) => record.draftId),
		'ignored-diagnostic records'
	);
	const draftIds = new Set(drafts.map((draft) => draft.id));
	if (
		media.some((record) => !draftIds.has(record.draftId)) ||
		ignoredDiagnostics.some((record) => !draftIds.has(record.draftId))
	) {
		throw new WorkspaceBackupError("Backup data refers to a missing 'scribe.");
	}

	if (!isString(createdAt)) throw new WorkspaceBackupError('Invalid createdAt in backup.');
	return { format: FORMAT, version, createdAt, drafts, appMetadata, media, ignoredDiagnostics };
}

async function createBackupFile(
	database: LyricLintDatabase,
	now: () => string,
	ignoreStore?: DraftIgnoreStore
): Promise<WorkspaceBackupFile> {
	const [drafts, appMetadata, media, storedIgnores] = await database.transaction(
		'r',
		database.drafts,
		database.appMetadata,
		database.mediaHandles,
		database.draftIgnores,
		() =>
			Promise.all([
				database.drafts.toArray(),
				database.appMetadata.toArray(),
				database.mediaHandles.toArray(),
				database.draftIgnores.toArray()
			])
	);
	return {
		format: FORMAT,
		version: drafts.some((draft) => draft.writing !== undefined)
			? 3
			: drafts.some(
						(draft) =>
							draft.conversion !== undefined ||
							draft.conversionRecovery !== undefined ||
							draft.originalRecovery !== undefined
				  )
				? 2
				: 1,
		createdAt: now(),
		drafts,
		appMetadata,
		media: media.map((record) => {
			const copy = { ...record };
			delete copy.handle;
			return copy;
		}),
		ignoredDiagnostics: drafts.flatMap((draft) => {
			const stored = storedIgnores.find((record) => record.draftId === draft.id)?.keys ?? [];
			// Guarded rows and side records were committed together. A stale tab's
			// session mirror must never replace the newer original's choices in a backup.
			const keys =
				draft.storageGeneration !== undefined ? stored : (ignoreStore?.list(draft.id) ?? stored);
			return keys.length > 0 ? [{ draftId: draft.id, keys }] : [];
		})
	};
}

function serializeBackupFile(backup: WorkspaceBackupFile): string {
	return `${JSON.stringify(backup, null, 2)}\n`;
}

/** Playback alone changes position; every other portable attachment fact needs a prompt backup. */
function mediaIdentity(record: MediaHandleRecord): string {
	const copy = { ...record };
	delete copy.handle;
	delete copy.position;
	return JSON.stringify(copy);
}

/**
 * The browser's own save-file picker, where there is a browser carrying one.
 *
 * `window` is guaranteed by the DOM types rather than by the runtime (this
 * module is loaded on the server too), so the optional chain is what stands in
 * for the environment check the types cannot express.
 */
function nativeSaveFilePicker(): SaveFilePicker | undefined {
	const picker = globalThis.window?.showSaveFilePicker;
	return picker === undefined ? undefined : picker.bind(window);
}

export function createWorkspaceBackup(
	database: LyricLintDatabase,
	options: WorkspaceBackupOptions = {}
): WorkspaceBackupController {
	const now = options.now ?? (() => new Date().toISOString());
	const ignoreStore = options.ignoreStore;
	const picker = options.showSaveFilePicker ?? nativeSaveFilePicker();
	let currentState: WorkspaceBackupState = {
		supported: picker !== undefined,
		status: 'idle'
	};
	let handle: WritableFileHandle | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let timerDue = 0;
	let dirtyVersion = 0;
	let savedVersion = 0;
	let writing: Promise<void> | undefined;
	let destroyed = false;
	const listeners = new Set<(state: WorkspaceBackupState) => void>();
	let backedUpMedia = new Map<string, string>();

	function publish(update: Partial<WorkspaceBackupState>): void {
		currentState = { ...currentState, ...update };
		for (const listener of listeners) listener({ ...currentState });
	}

	async function permissionFor(candidate: WritableFileHandle): Promise<FilePermission> {
		try {
			return await candidate.queryPermission({ mode: 'readwrite' });
		} catch {
			return 'denied';
		}
	}

	const ready = database.backupHandles
		.get(HANDLE_KEY)
		.then(async (record) => {
			if (!record || destroyed) return;
			// SAFETY: the only writer of this row is `chooseFile`, which stores the
			// handle the save-file picker returned, and a picker handle carries
			// `createWritable` and the permission pair the record's type omits.
			handle = record.handle as WritableFileHandle;
			// A remembered destination does not prove the previous session's last
			// write succeeded. The first authorized flush must establish a fresh backup.
			dirtyVersion += 1;
			publish({
				linkedFileName: record.name,
				permission: await permissionFor(handle)
			});
		})
		.catch(() => {
			// IndexedDB can refuse the boot read (notably in private browsing). Treat
			// that exactly like an absent remembered handle so autosaves stay local.
			handle = undefined;
		});

	const databasePrefix = `idb://${database.name}/`;
	function scheduleWrite(delay: number): void {
		if (destroyed) return;
		dirtyVersion += 1;
		void ready.then(() => {
			if (destroyed || !handle || currentState.permission !== 'granted') return;
			const due = Date.now() + delay;
			if (timer !== undefined && timerDue <= due) return;
			if (timer !== undefined) clearTimeout(timer);
			timerDue = due;
			timer = setTimeout(() => {
				timer = undefined;
				void controller.flush();
			}, delay);
		});
	}

	async function checkMediaChanges(parts: ObservabilitySet): Promise<void> {
		await ready;
		if (destroyed || !handle || currentState.permission !== 'granted') return;
		const keys = mutatedKeys(parts, `${databasePrefix}${database.mediaHandles.name}/`);
		try {
			const records =
				keys === undefined
					? await database.mediaHandles.toArray()
					: await database.mediaHandles.bulkGet(keys);
			const next = new Map(
				records.flatMap((record) =>
					record ? [[record.draftId, mediaIdentity(record)] as const] : []
				)
			);
			const changed = keys ?? [...new Set([...backedUpMedia.keys(), ...next.keys()])];
			if (changed.some((key) => next.get(key) !== backedUpMedia.get(key))) {
				scheduleWrite(AUTOSAVE_DELAY_MS);
			}
		} catch {
			// If classification is unavailable, retain the ordinary backup deadline.
			scheduleWrite(AUTOSAVE_DELAY_MS);
		}
	}

	const mutationListener = (parts: ObservabilitySet) => {
		if (
			parts.all ||
			Object.keys(parts).some((part) =>
				[database.drafts.name, database.appMetadata.name, database.draftIgnores.name].some(
					(table) => part.startsWith(`${databasePrefix}${table}/`)
				)
			)
		) {
			controller.schedule();
		}
		if (
			Object.keys(parts).some((part) =>
				part.startsWith(`${databasePrefix}${database.mediaHandles.name}/`)
			)
		) {
			// A full library rewrite is disproportionate to a five-second progress checkpoint.
			// Mark it dirty immediately so an explicit flush never waits on classification.
			scheduleWrite(POSITION_BACKUP_DELAY_MS);
			void checkMediaChanges(parts);
		}
	};
	Dexie.on.storagemutated.subscribe(mutationListener);

	async function writeUntilClean(): Promise<void> {
		while (
			savedVersion < dirtyVersion &&
			handle &&
			currentState.permission === 'granted' &&
			!destroyed
		) {
			const version = dirtyVersion;
			publish({ status: 'saving' });
			try {
				const writable = await handle.createWritable();
				const backup = await createBackupFile(database, now, ignoreStore);
				await writable.write(serializeBackupFile(backup));
				await writable.close();
				savedVersion = version;
				backedUpMedia = new Map(
					backup.media.map((record) => [record.draftId, mediaIdentity(record)])
				);
				publish({ status: 'saved' });
			} catch {
				publish({
					status: 'failed',
					permission: handle ? await permissionFor(handle) : undefined
				});
				break;
			}
			// Changes arriving during a write keep their deadline. An explicit flush cancels
			// that timer and drains immediately, including when another write is in flight.
			if (timer !== undefined) break;
		}
	}

	const controller: WorkspaceBackupController = {
		state() {
			return { ...currentState };
		},
		subscribe(listener) {
			listeners.add(listener);
			listener({ ...currentState });
			return () => listeners.delete(listener);
		},
		async serialize() {
			return serializeBackupFile(await createBackupFile(database, now, ignoreStore));
		},
		async restore(file) {
			const backup =
				file.size > MAX_JSON_BYTES
					? await readLargeBackup(file)
					: parseWorkspaceBackup(await file.text());
			const draftIdMap = await database.transaction(
				'rw',
				database.drafts,
				database.appMetadata,
				database.mediaHandles,
				database.draftIgnores,
				async () => {
					const [localDrafts, localMetadata] = await Promise.all([
						database.drafts.toArray(),
						database.appMetadata.toArray()
					]);
					const occupiedIds = new Set(localDrafts.map((draft) => draft.id));
					const idMap = new Map<string, string>();
					const ownership = new Map(backup.appMetadata.map((record) => [record.key, record.value]));
					for (const draft of backup.drafts) {
						for (const recovery of [draft.originalRecovery, draft.conversionRecovery]) {
							if (!recovery) continue;
							recovery.localSourceDraftId = localRecoverySource({
								recovery,
								draftId: draft.id,
								rememberedOwnerId: ownership.get(`conversionRecovery:${recovery.sourceDraftId}`)
							});
						}
					}
					const importedDrafts = backup.drafts.map((draft) => {
						let id = draft.id;
						while (occupiedIds.has(id)) id = randomId();
						occupiedIds.add(id);
						idMap.set(draft.id, id);
						return id === draft.id ? draft : { ...draft, id };
					});
					for (const draft of importedDrafts) {
						for (const recovery of [draft.originalRecovery, draft.conversionRecovery]) {
							if (!recovery) continue;
							const source = recovery.localSourceDraftId;
							recovery.localSourceDraftId = source ? (idMap.get(source) ?? null) : null;
						}
					}
					// SAFETY: `parseWorkspaceBackup` refuses a backup whose media names a
					// draft it does not carry, and the loop above mapped every draft it
					// carries, so every one of these ids is in `idMap`.
					const importedMedia = backup.media.map((media) => ({
						...media,
						draftId: idMap.get(media.draftId) as string
					}));

					if (importedDrafts.length > 0) await database.drafts.bulkAdd(importedDrafts);
					if (importedMedia.length > 0) await database.mediaHandles.bulkAdd(importedMedia);

					// The ignores go in here rather than after the transaction commits.
					// The caller reloads the page the moment this resolves, so a write
					// left queued behind it is a write the unload aborts, and one put
					// per key rewrote the whole row every time.
					// SAFETY: the same refusal covers the ignored diagnostics, so each of
					// these draft ids was mapped with its draft above.
					const importedIgnores = backup.ignoredDiagnostics.map(({ draftId, keys }) => ({
						draftId: idMap.get(draftId) as string,
						keys
					}));
					if (importedIgnores.length > 0) {
						const localIgnores = await database.draftIgnores.bulkGet(
							importedIgnores.map((record) => record.draftId)
						);
						await database.draftIgnores.bulkPut(
							importedIgnores.map((record, index) => ({
								draftId: record.draftId,
								// Merged and sorted, exactly as the in-memory mirror keeps a
								// row, so the two cannot disagree about what was imported.
								keys: [...new Set([...(localIgnores[index]?.keys ?? []), ...record.keys])].sort(),
								updatedAt: now()
							}))
						);
					}

					const metadata = new Map(localMetadata.map((record) => [record.key, record]));
					const backupMetadata = new Map(backup.appMetadata.map((record) => [record.key, record]));
					const additions = backup.appMetadata.flatMap((record) => {
						if (
							record.key === CURRENT_DRAFT_KEY ||
							record.key === UNSAVED_CURRENT_KEY ||
							record.key === RECENT_LANGUAGES_KEY
						)
							return [];
						const remapped = remapImportedMetadata(record, idMap);
						return remapped === undefined || metadata.has(remapped.key) ? [] : [remapped];
					});
					if (additions.length > 0) await database.appMetadata.bulkAdd(additions);

					const localCurrent = metadata.get(CURRENT_DRAFT_KEY);
					if (!localCurrent || !localDrafts.some((draft) => draft.id === localCurrent.value)) {
						const importedCurrent = backupMetadata.get(CURRENT_DRAFT_KEY);
						const mappedCurrent = importedCurrent && idMap.get(importedCurrent.value);
						if (importedCurrent && mappedCurrent) {
							await database.appMetadata.put({ ...importedCurrent, value: mappedCurrent });
						}
					}

					const recentLanguages = [
						...new Set([
							...parseRecentLanguages(metadata.get(RECENT_LANGUAGES_KEY)?.value),
							...parseRecentLanguages(backupMetadata.get(RECENT_LANGUAGES_KEY)?.value)
						])
					].slice(0, MAX_RECENT_LANGUAGES);
					if (recentLanguages.length > 0) {
						await database.appMetadata.put({
							key: RECENT_LANGUAGES_KEY,
							value: JSON.stringify(recentLanguages),
							updatedAt: now()
						});
					}

					return idMap;
				}
			);
			// The rows are already written; this is the mirror the doomed pre-reload
			// session goes on answering from, so a restore made with no reload behind
			// it still reads back what it imported. It reads the rows and never writes
			// them: one write per key could be cut off by the reload, and the shorter
			// list it had reached would replace the imported one.
			if (ignoreStore) {
				await Promise.all(
					backup.ignoredDiagnostics.map(({ draftId }) => {
						const importedDraftId = draftIdMap.get(draftId);
						return importedDraftId && ignoreStore.reloadDraft?.(importedDraftId);
					})
				).catch(() => {
					// The import is already saved, so a failed read must not report it as failed.
				});
			}
			return backup.drafts.length;
		},
		async chooseFile(beforeWrite) {
			if (!picker) return false;
			let chosen: WritableFileHandle;
			try {
				chosen = await picker({
					suggestedName: 'LyricLint backup.json',
					types: [
						{
							description: 'LyricLint workspace backup',
							accept: { 'application/json': ['.json'] }
						}
					]
				});
			} catch (error) {
				if (error instanceof DOMException && error.name === 'AbortError') return false;
				throw error;
			}
			await beforeWrite();
			handle = chosen;
			const permission = await permissionFor(chosen);
			const record: BackupHandleRecord = {
				key: HANDLE_KEY,
				name: chosen.name,
				handle: chosen,
				linkedAt: now()
			};
			await database.backupHandles.put(record);
			publish({ linkedFileName: chosen.name, permission });
			if (permission === 'granted') {
				dirtyVersion += 1;
				await controller.flush();
			}
			return true;
		},
		async requestPermission(beforeWrite) {
			if (!handle) return false;
			const permissionPromise = handle.requestPermission({ mode: 'readwrite' });
			const permission = await permissionPromise;
			publish({ permission });
			if (permission !== 'granted') return false;
			await beforeWrite();
			dirtyVersion += 1;
			await controller.flush();
			return true;
		},
		async unlink() {
			if (timer) clearTimeout(timer);
			timer = undefined;
			savedVersion = dirtyVersion;
			handle = undefined;
			await database.backupHandles.delete(HANDLE_KEY);
			currentState = { supported: currentState.supported, status: 'idle' };
			publish({});
		},
		schedule() {
			scheduleWrite(AUTOSAVE_DELAY_MS);
		},
		async flush() {
			await ready;
			if (timer) clearTimeout(timer);
			timer = undefined;
			if (!handle || currentState.permission !== 'granted' || destroyed) return;
			const requiredVersion = dirtyVersion;
			do {
				if (!writing && savedVersion < requiredVersion) {
					writing = writeUntilClean().finally(() => {
						writing = undefined;
					});
				}
				await writing;
				if (currentState.status === 'failed') return;
				// A request arriving as the previous writer settles still owes its own
				// committed changes; merely awaiting that older promise could miss them.
			} while (
				savedVersion < requiredVersion &&
				handle &&
				currentState.permission === 'granted' &&
				!destroyed
			);
		},
		destroy() {
			destroyed = true;
			if (timer) clearTimeout(timer);
			Dexie.on.storagemutated.unsubscribe(mutationListener);
			listeners.clear();
		}
	};

	return controller;
}
