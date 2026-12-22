import { copyConversionFields, copySectionLinks, copyUnclearMarks } from '#lib/persistence/copy.js';
import { summarizeDraft } from '#lib/persistence/draft-summary.js';
import type {
	AutosaveController,
	AutosaveSnapshot,
	DraftRecord,
	DraftRepository,
	DraftIgnoreStore
} from '#lib/core/types.js';
import type {
	MediaHandleRecord,
	MediaRepository,
	SessionStorageLike
} from '#lib/persistence/index.js';

function cloneDraft(draft: DraftRecord): DraftRecord {
	const copy: DraftRecord = {
		...draft,
		performers: draft.performers.map((performer) => ({
			...performer,
			aliases: [...performer.aliases]
		})),
		editorSelection: draft.editorSelection ? { ...draft.editorSelection } : undefined
	};
	if (draft.lineAnchors) copy.lineAnchors = draft.lineAnchors.map((anchor) => ({ ...anchor }));
	if (draft.unclearMarks) copy.unclearMarks = copyUnclearMarks(draft.unclearMarks);
	if (draft.sectionLinks) copy.sectionLinks = copySectionLinks(draft.sectionLinks);
	if (draft.compareBaseline) copy.compareBaseline = { ...draft.compareBaseline };
	copyConversionFields(draft, copy);
	return copy;
}

export function createInMemoryDraftRepository(
	initialDrafts: readonly DraftRecord[] = []
): DraftRepository {
	const drafts = new Map(initialDrafts.map((draft) => [draft.id, cloneDraft(draft)]));
	let currentId: string | undefined = initialDrafts[0]?.id;
	let unsavedCurrent = false;
	let recentLanguages: string[] = [];
	const preferences = new Map<string, string>();

	return {
		async list() {
			return [...drafts.values()]
				.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
				.map(summarizeDraft);
		},
		async get(id) {
			const draft = drafts.get(id);
			return draft ? cloneDraft(draft) : undefined;
		},
		async create(draft) {
			if (drafts.has(draft.id)) {
				throw new Error(`'Scribe ${draft.id} already exists.`);
			}
			const stored = cloneDraft(draft);
			drafts.set(stored.id, stored);
			return cloneDraft(stored);
		},
		/**
		 * Import provenance and the creation date are the record's, not the
		 * snapshot's, the same two fields the real repository refuses to take
		 * from a save. A double that let a snapshot overwrite them would agree
		 * with a bug the real one rejects.
		 */
		async save(draft) {
			const existing = drafts.get(draft.id);
			const record = cloneDraft(draft);
			if (existing) {
				record.createdAt = existing.createdAt;
				if (existing.originalText !== undefined) record.originalText = existing.originalText;
			}
			drafts.set(record.id, record);
		},
		async rename(id, title) {
			const draft = drafts.get(id);
			if (!draft) throw new Error(`'Scribe ${id} was not found.`);
			// A rename touches the row, and the drafts list is ordered by
			// `updatedAt`, and the real repository stamps it, so this one does too.
			drafts.set(id, { ...draft, title, updatedAt: new Date().toISOString() });
		},
		async duplicate(id, newId) {
			const source = drafts.get(id);
			if (!source) throw new Error(`'Scribe ${id} was not found.`);
			const now = new Date().toISOString();
			// ` copy`, as the real repository writes it: the announcement after a
			// duplicate strips exactly this suffix.
			const duplicate = {
				...cloneDraft(source),
				id: newId,
				title: `${source.title} copy`,
				createdAt: now,
				updatedAt: now
			};
			drafts.set(newId, duplicate);
			return cloneDraft(duplicate);
		},
		async deleteIfUnchanged(id, expectedGeneration) {
			const existing = drafts.get(id);
			if (existing && (existing.storageGeneration ?? 0) !== expectedGeneration) return false;
			drafts.delete(id);
			return true;
		},
		async delete(id) {
			drafts.delete(id);
			if (currentId === id) currentId = undefined;
		},
		async deleteAll() {
			// The real repository resets to the initial state, preferences and
			// recent languages included, so the stub keeps the same meaning.
			drafts.clear();
			currentId = undefined;
			preferences.clear();
			recentLanguages = [];
		},
		async setCurrent(id, options) {
			currentId = id;
			unsavedCurrent = options?.unsaved === true;
		},
		async getCurrent() {
			return currentId;
		},
		async getUnsavedCurrent() {
			return unsavedCurrent ? currentId : undefined;
		},
		async getPreference(key) {
			return preferences.get(key);
		},
		async setPreference(key, value) {
			preferences.set(key, value);
		},
		async getRecentLanguages() {
			return [...recentLanguages];
		},
		async rememberLanguage(language) {
			const normalized = language.trim();
			if (!normalized) return;
			recentLanguages = [
				normalized,
				...recentLanguages.filter((candidate) => candidate !== normalized)
			].slice(0, 5);
		}
	};
}

/**
 * Attached-audio storage with no IndexedDB behind it.
 *
 * Tests and the contract harness use this; nothing here holds a real file
 * handle, which is exactly right: the browser is the only thing that can mint
 * one, so a fake that pretended to would be testing itself.
 */
export function createInMemoryMediaRepository(
	initialRecords: readonly MediaHandleRecord[] = []
): MediaRepository {
	const records = new Map(initialRecords.map((record) => [record.draftId, { ...record }]));

	return {
		async get(draftId) {
			const record = records.get(draftId);
			return record ? { ...record } : undefined;
		},
		/**
		 * Spread, never destructured field by field.
		 *
		 * This used to list the fields it kept, and it silently dropped `trackId`
		 * the day a third source was added, and a test double that quietly loses a
		 * field is worse than no double at all, because it makes the suite agree
		 * with the bug. The real repository has to enumerate (it stamps
		 * `attachedAt` and Dexie wants a clean record); this one has no such
		 * excuse.
		 */
		async attach({ draftId, ...rest }) {
			const record: MediaHandleRecord = {
				draftId,
				attachedAt: new Date().toISOString(),
				...rest
			};
			records.set(draftId, record);
			return { ...record };
		},
		async savePosition(draftId, position) {
			const record = records.get(draftId);
			if (!record) return;
			records.set(draftId, { ...record, position });
		},
		async saveName(draftId, name) {
			const record = records.get(draftId);
			if (!record) return;
			records.set(draftId, { ...record, name });
		},
		async detach(draftId) {
			records.delete(draftId);
		},
		async clear() {
			records.clear();
		}
	};
}

export function createInMemoryAutosaveController(
	repository: DraftRepository,
	options: {
		debounceMs?: number;
		onStatusChange?: (status: ReturnType<AutosaveController['status']>) => void;
	} = {}
): AutosaveController {
	let pending: AutosaveSnapshot | undefined;
	let latestSavedRevision = -1;
	let currentStatus: ReturnType<AutosaveController['status']> = 'idle';
	let timer: ReturnType<typeof setTimeout> | undefined;

	function setStatus(status: ReturnType<AutosaveController['status']>): void {
		currentStatus = status;
		options.onStatusChange?.(status);
	}

	const controller: AutosaveController = {
		schedule(snapshot) {
			if (!pending || snapshot.revision >= pending.revision) pending = snapshot;
			setStatus('scheduled');
			if (timer) clearTimeout(timer);
			timer = setTimeout(() => {
				timer = undefined;
				void controller.flush();
			}, options.debounceMs ?? 150);
		},
		async flush() {
			if (timer) {
				clearTimeout(timer);
				timer = undefined;
			}
			const snapshot = pending;
			if (!snapshot || snapshot.revision < latestSavedRevision) return;
			setStatus('saving');
			try {
				await repository.save(snapshot.draft);
				latestSavedRevision = snapshot.revision;
				if (pending?.revision === snapshot.revision) pending = undefined;
				setStatus('saved');
			} catch (error) {
				setStatus('failed');
				throw error;
			}
		},
		cancel() {
			if (timer) clearTimeout(timer);
			timer = undefined;
			pending = undefined;
			setStatus('idle');
		},
		status() {
			return currentStatus;
		}
	};
	return controller;
}

export function createMemorySessionStorage(): SessionStorageLike {
	const entries = new Map<string, string>();
	return {
		get length() {
			return entries.size;
		},
		key(index) {
			return Array.from(entries.keys())[index] ?? null;
		},
		getItem(key) {
			return entries.get(key) ?? null;
		},
		setItem(key, value) {
			entries.set(key, value);
		},
		removeItem(key) {
			entries.delete(key);
		}
	};
}

export function createContractIgnoreStore(storage: SessionStorageLike): DraftIgnoreStore {
	const key = (draftId: string) => `lyriclint:ignored-diagnostics:${draftId}`;

	function read(draftId: string): string[] {
		const raw = storage.getItem(key(draftId));
		if (!raw) return [];
		try {
			const value: unknown = JSON.parse(raw);
			return Array.isArray(value)
				? value.filter((ruleId): ruleId is string => typeof ruleId === 'string')
				: [];
		} catch {
			return [];
		}
	}

	function write(draftId: string, diagnosticKeys: readonly string[]): void {
		if (diagnosticKeys.length === 0) {
			storage.removeItem(key(draftId));
			return;
		}
		storage.setItem(key(draftId), JSON.stringify([...new Set(diagnosticKeys)].sort()));
	}

	return {
		isIgnored(draftId, diagnosticKey) {
			return read(draftId).includes(diagnosticKey);
		},
		ignore(draftId, diagnosticKey) {
			write(draftId, [...read(draftId), diagnosticKey]);
		},
		restore(draftId, diagnosticKey) {
			write(
				draftId,
				read(draftId).filter((candidate) => candidate !== diagnosticKey)
			);
		},
		list(draftId) {
			return read(draftId);
		},
		clearDraft(draftId) {
			storage.removeItem(key(draftId));
		}
	};
}
