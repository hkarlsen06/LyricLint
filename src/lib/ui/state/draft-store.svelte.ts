import {
	beginWriting,
	legacyWriting,
	newWriting,
	withExportCopy,
	withoutExportCopy,
	CREATION_PROFILE_PREFERENCE,
	type DraftWriting
} from '#lib/persistence/writing.js';
import type { ProfileId } from '#lib/profiles/types.js';
import { generateExport } from '#lib/conversion/export-output.js';
import { normalizeGeniusUrl } from '#lib/core/genius-url.js';
import {
	copyCompareBaseline,
	copySectionLinks,
	copyUnclearMarks,
	copyConversionFields
} from '#lib/persistence/copy.js';
import {
	hasConversionMetadata,
	type ConversionEnvelope,
	type ConversionRecovery,
	type OriginalRecovery
} from '#lib/persistence/conversion.js';
// The broadened controller, not the frozen one: `noteDraftLoaded` is the
// persistence layer's own hook and is what a reopened draft's saves depend on.
import type {
	AutosaveController,
	DraftSaveSideRecords,
	DraftSaveResult
} from '#lib/persistence/types.js';
import type {
	AutosaveStatus,
	CompareBaselineRecord,
	DraftIgnoreStore,
	DraftRecord,
	LineAnchor,
	UnclearMark,
	DraftRepository,
	DraftSummary,
	EditorSnapshot,
	PerformerRecord,
	RuleSetManifest,
	SectionLink
} from '#lib/core/types.js';
import type { FeedbackState } from './feedback.svelte.js';
import type { ProgressCheckpoint } from './media-store.svelte.js';
import { NOTICE_TOAST_DURATION } from './feedback.svelte.js';
import { cloneRoster } from './roster-store.svelte.js';
import { hasSavedWork } from '#lib/persistence/recovery.js';
import { DEFAULT_DRAFT_TITLE } from '#lib/persistence/draft-repository.js';

const maxRecentLanguages = 5;

/** What a save that stopped landing says when nothing more specific applies. */
const saveFailedMessage = 'Local save failed. Keep this tab open and try again.';

/**
 * A draft's title as a filename, with whatever extension the export wants.
 * One sanitiser for all of them, because a second copy is one edit away from
 * disagreeing about which characters a disk will take.
 */
export function safeFilename(title: string, extension = 'txt'): string {
	const withoutControls = [...title.trim()]
		.map((character) => (character.charCodeAt(0) < 32 ? '_' : character))
		.join('');
	const filename = withoutControls.replace(/[<>:"/\\|?*]/g, '_') || DEFAULT_DRAFT_TITLE;
	return `${filename}.${extension}`;
}

function prependRecentLanguage(languages: readonly string[], language: string): string[] {
	const normalized = language.trim();
	const unique = languages.filter(
		(candidate, index) =>
			candidate.trim().length > 0 &&
			candidate !== normalized &&
			languages.indexOf(candidate) === index
	);
	return normalized ? [normalized, ...unique].slice(0, maxRecentLanguages) : unique;
}

/**
 * The parts of a loaded draft the draft store does not own itself. Switching
 * drafts has to move the roster, the stored ignores, and the editor along with
 * the draft identity, so the composing controller supplies that step.
 */
interface DraftStoreBindings {
	readonly conversion?: ConversionEnvelope;
	readonly conversionRecovery?: ConversionRecovery;
	readonly originalRecovery?: OriginalRecovery;
	readonly saveSideRecords?: DraftSaveSideRecords;
	onDraftForked?(result: DraftSaveResult): void;
	readonly snapshot: EditorSnapshot;
	readonly performers: readonly PerformerRecord[];
	/** The editor's live anchors, saved with the text they describe. */
	readonly lineAnchors: readonly LineAnchor[];
	/** The editor's remembered `[?]` moments, saved with the text that holds the markers. */
	readonly unclearMarks: readonly UnclearMark[];
	/** The editor's live section links, saved with the sections they tie together. */
	readonly sectionLinks: readonly SectionLink[];
	onDraftLoaded(draft: DraftRecord): void;
}

interface DraftStoreDependencies {
	initialDraft: DraftRecord;
	initialRecentLanguages?: readonly string[];
	repository: DraftRepository;
	autosave: AutosaveController;
	feedback: FeedbackState;
	ruleSet?: RuleSetManifest;
	exportText: (text: string, filename: string) => void;
	idFactory: () => string;
	now: () => string;
	bindings: DraftStoreBindings;
	/**
	 * Whether this draft has audio attached, and therefore something to recover
	 * even with no words in it.
	 *
	 * "An empty document is not a draft" is right about text and wrong about a
	 * song: choosing what a draft is transcribed *from* is deliberate work, and
	 * without this it was thrown away on reload: the media record kept pointing
	 * at a transient id that no draft would ever carry again.
	 */
	hasAttachment?: () => boolean;
	/**
	 * The set-aside diagnostics, for the one thing this store does that the
	 * repository cannot report: dropping a draft's record.
	 *
	 * `delete` clears the draft's ignore rows inside its own transaction, while
	 * the store answers from an in-memory mirror hydrated once at boot, so
	 * without this, a draft emptied out (or deleted) goes on reporting ignores
	 * for the rest of the session that a reload will not find. Only `clearDraft`
	 * is asked for: every other ignore operation belongs to the panel.
	 *
	 * Optional, and it is the composing controller that holds the store: a
	 * controller that does not pass it leaves the mirror answering for a record
	 * that is gone until the next reload.
	 */
	ignoreStore?: Pick<DraftIgnoreStore, 'clearDraft' | 'reloadDraft'>;
	/** Capture the outgoing playhead before draining its guarded save. */
	beforeFlush?: () => Promise<void>;
}

interface DraftStore {
	readonly writing: DraftWriting;
	chooseProfile(profile: ProfileId): void;
	/**
	 * Whether a new draft should ask for its format. Asked once per workspace:
	 * an answer, or any other saved draft, settles it. False until both are read,
	 * so someone who has answered never sees the question flash.
	 */
	readonly asksFormat: boolean;
	/**
	 * Keep output edited in the export dialog. `base` is the generated output
	 * these edits have answered for; left out, the saved one stays.
	 */
	setExport(text: string, base?: string): void;
	/** Drop the edited output, so Export shows what the draft generates again. */
	clearExport(): void;
	readonly draftId: string;
	readonly title: string;
	readonly geniusUrl: string | undefined;
	setGeniusUrl(value: string): boolean;
	readonly language: string;
	readonly recentLanguages: readonly string[];
	readonly drafts: readonly DraftSummary[];
	readonly saveStatus: AutosaveStatus;
	/** The Compare dialog's pasted page text for this draft, if one is stored. */
	readonly compareBaseline: CompareBaselineRecord | undefined;
	/**
	 * Store the Compare dialog's baseline, stamped now. Its own save trigger,
	 * like the anchors': a baseline changes no text, so nothing else would
	 * write it.
	 */
	setCompareBaseline(text: string): void;
	/** The shared save seam: the current draft as it would be persisted now. */
	draftFromSnapshot(currentSnapshot?: EditorSnapshot): DraftRecord;
	scheduleSave(): void;
	/**
	 * Give a wordless draft a record anyway, because something other than its
	 * text is now worth keeping. Attaching audio is the one caller.
	 */
	keepDraft(): void;
	/** Whether running audio may record its position without saving the draft. */
	progressCheckpoint(ownerId: string): ProgressCheckpoint;
	setSaveStatus(status: AutosaveStatus): void;
	flushAutosave(): Promise<void>;
	setTitle(title: string): Promise<void>;
	setLanguage(language: string): void;
	refreshDrafts(): Promise<void>;
	createDraft(): Promise<void>;
	openDraft(id: string): Promise<void>;
	renameDraft(id: string, title: string): Promise<void>;
	duplicateDraft(id: string): Promise<void>;
	exportDraft(id?: string): Promise<void>;
	deleteDraft(id: string): Promise<void>;
	deleteAllDrafts(): Promise<boolean>;
}

/**
 * An export saved before its base was kept gets one on load. Such a copy was
 * only ever on disk in step with its original, because an original edit used
 * to remove it, so what that original generates is what its edits were made
 * against. Where generation refuses, the copy stays without one and is shown
 * as it was saved.
 */
function withExportBase(
	writing: DraftWriting,
	source: Pick<
		DraftRecord,
		'text' | 'conversion' | 'language' | 'conversionRecovery' | 'originalRecovery'
	>
): DraftWriting {
	if (writing.phase !== 'writing' || !writing.export || writing.export.base !== undefined)
		return writing;
	if (source.conversionRecovery || source.originalRecovery) return writing;
	const generated = generateExport({
		text: source.text,
		conversion: source.conversion,
		profile: writing.profile,
		language: source.language
	});
	if (!generated.ok) return writing;
	try {
		return withExportCopy(writing, writing.export.text, generated.value);
	} catch {
		return writing;
	}
}

export function createDraftStore(deps: DraftStoreDependencies): DraftStore {
	const initialWriting =
		deps.initialDraft.writing ?? legacyWriting(deps.initialDraft.conversion?.profile);
	let writing = $state<DraftWriting>(
		initialWriting.phase === 'writing' && initialWriting.export
			? withExportBase(initialWriting, {
					...deps.initialDraft,
					text: deps.bindings.snapshot.text,
					conversion: deps.bindings.snapshot.conversion
				})
			: initialWriting
	);
	let creationProfile: ProfileId = 'genius';
	let choseProfile = $state(false);
	let creationPreferenceRead = $state(false);
	let draftsRead = $state(false);
	const creationPreferenceReady = deps.repository
		.getPreference(CREATION_PROFILE_PREFERENCE)
		.then((value) => {
			if (choseProfile || (value !== 'genius' && value !== 'musixmatch')) return;
			creationProfile = value;
			choseProfile = true;
		})
		.catch(() => {})
		.finally(() => {
			creationPreferenceRead = true;
		});
	// A fork changes the saved ID of the same document. A load replaces
	// the document, so an operation already in progress keeps its own target.
	let loadedDraft = $state({ id: deps.initialDraft.id });
	const draftId = $derived(loadedDraft.id);
	let title = $state(deps.initialDraft.title);
	let geniusUrl = $state(deps.initialDraft.geniusUrl);
	let language = $state(deps.initialDraft.language);
	let recentLanguages = $state(
		prependRecentLanguage(deps.initialRecentLanguages ?? [], deps.initialDraft.language)
	);
	let createdAt = $state(deps.initialDraft.createdAt);
	let originalText = $state(deps.initialDraft.originalText);
	let compareBaseline = $state(deps.initialDraft.compareBaseline);
	let storageGeneration = deps.initialDraft.storageGeneration;
	let storageWriteId = deps.initialDraft.storageWriteId;
	let drafts = $state<DraftSummary[]>([]);
	let saveStatus = $state<AutosaveStatus>(deps.autosave.status());
	let statusRefreshTimer: ReturnType<typeof setTimeout> | undefined;
	// Whether a save has been scheduled since the list was last re-read. See
	// `noteSaveStatus`.
	let sawPendingSave = false;
	// A deliberate clear of saved work remains a recoverable, guarded save.
	// Only a new draft that has never been saved can remain transient.
	let persisted = hasSavedWork(deps.initialDraft);

	const feedback = deps.feedback;
	const bindings = deps.bindings;

	/**
	 * A refused draft operation draws a toast *and* announces. The toast region
	 * is not a live region and the live region draws nothing, so either alone
	 * loses an audience, the same split `report` makes in the editor session.
	 * Successes keep announcing only: the change on screen is the confirmation.
	 */
	function reportFailure(message: string): void {
		feedback.announce(message);
		// A refusal is a sentence the user has never read, and the instruction in
		// this one is what they have to act on, and the confirmation timer is sized
		// for restating something they just did.
		feedback.addToast({ message, duration: NOTICE_TOAST_DURATION });
	}

	function draftFromSnapshot(currentSnapshot = bindings.snapshot): DraftRecord {
		if (
			writing.phase === 'new' &&
			(currentSnapshot.text.length > 0 ||
				hasConversionMetadata(bindings.conversion) ||
				bindings.conversionRecovery !== undefined ||
				bindings.originalRecovery !== undefined)
		)
			writing = beginWriting(writing);
		const record: DraftRecord = {
			writing,
			id: draftId,
			title,
			text: currentSnapshot.text,
			language: bindings.conversion?.model.defaultLanguage ?? language,
			performers: cloneRoster(bindings.performers),
			createdAt,
			updatedAt: deps.now(),
			ruleSetVersion: deps.ruleSet?.version ?? deps.initialDraft.ruleSetVersion,
			editorSelection: { ...currentSnapshot.selection },
			lineAnchors: bindings.lineAnchors.map((anchor) => ({ ...anchor })),
			sectionLinks: copySectionLinks(bindings.sectionLinks)
		};
		// Optional metadata stays absent rather than present-and-undefined: a record is compared
		// field by field on its way to disk, and a key nobody set is not a value.
		if (originalText !== undefined) record.originalText = originalText;
		if (geniusUrl !== undefined) record.geniusUrl = geniusUrl;
		if (compareBaseline !== undefined) {
			record.compareBaseline = copyCompareBaseline(compareBaseline);
		}
		const unclearMarks = copyUnclearMarks(bindings.unclearMarks);
		if (unclearMarks) record.unclearMarks = unclearMarks;
		if (storageGeneration !== undefined) record.storageGeneration = storageGeneration;
		if (storageWriteId !== undefined) record.storageWriteId = storageWriteId;
		if (bindings.conversion !== undefined) record.conversion = bindings.conversion;
		if (bindings.conversionRecovery !== undefined)
			record.conversionRecovery = bindings.conversionRecovery;
		if (bindings.originalRecovery !== undefined)
			record.originalRecovery = bindings.originalRecovery;
		copyConversionFields(record, record);
		return record;
	}

	/**
	 * Take a save status, and re-read the drafts list whenever a save has landed.
	 *
	 * **A landed save is what puts a draft in the list.** The list was otherwise
	 * read once at boot and then only by the operations that change it, so a
	 * draft's *first* save, the one that creates its record, left `drafts` at
	 * the empty value it booted with, and the menu went on saying "No saved
	 * 'scribes yet. This one will appear after its first local save" over a
	 * record already on disk, for the rest of the session. That is the only
	 * question that menu exists to answer, and the toolbar deliberately draws
	 * nothing while saving is going well, so it was the only answer on screen and
	 * it was the wrong one.
	 *
	 * **Every landed save, not only the first.** The row carries the draft's own
	 * `updatedAt` and the list is ordered by it, so a list re-read once would go
	 * on reporting `Yesterday` under a draft being typed into now, the same lie
	 * with a smaller radius.
	 *
	 * `sawPendingSave` is what keeps that to one read per save rather than one
	 * per report: a settle is heard twice, once from this store's own poll and
	 * once from the autosave controller's `onStatusChange`, which the page wires
	 * to `setSaveStatus`. A status that has not passed through a pending state
	 * since the last read has nothing new to show.
	 *
	 * A failed read is silent. The list simply stays as it was, and a message
	 * about a menu nobody has opened is noise.
	 *
	 * **A failure is not silent, wherever it came from.** A save that stops
	 * landing in the background reached exactly one surface, a 13px readout in
	 * the toolbar, which is not a live region, so persistence could stop with no
	 * warning at all to a screen reader and nearly none to anyone else. It is
	 * reported on the way *into* the state rather than on every report of it: the
	 * status is re-read by this store's own 250ms poll and again by the autosave
	 * controller, and the same sentence four times a second is the failure wearing
	 * a different hat. `failure` is the exception, and it is for an aimed press
	 * whose own refusal is worth saying whether or not the status moved.
	 */
	function noteSaveStatus(status: AutosaveStatus, failure?: string): void {
		const wasFailed = saveStatus === 'failed';
		saveStatus = status;
		if (status === 'failed' && (failure !== undefined || !wasFailed)) {
			reportFailure(failure ?? saveFailedMessage);
		}
		if (status === 'scheduled' || status === 'saving') {
			sawPendingSave = true;
			return;
		}
		if (status !== 'saved' || !sawPendingSave) return;
		sawPendingSave = false;
		void store.refreshDrafts().catch(() => {});
	}

	function scheduleSave(keepEmpty = false): void {
		const draft = draftFromSnapshot();

		// Never-saved blank drafts are transient. Clearing saved work is an edit,
		// so it must pass through CAS and preserve a conflicting empty local copy.
		if (
			!persisted &&
			draft.text.trim().length === 0 &&
			!hasConversionMetadata(draft.conversion) &&
			draft.conversionRecovery === undefined &&
			draft.originalRecovery === undefined &&
			!geniusUrl?.trim() &&
			!keepEmpty &&
			!(deps.hasAttachment?.() ?? false)
		) {
			if (deps.autosave.cancelDraft) deps.autosave.cancelDraft(draftId);
			else deps.autosave.cancel();
			noteSaveStatus(deps.autosave.status());
			return;
		}

		deps.autosave.schedule({
			revision: bindings.snapshot.revision,
			draft,
			sideRecords: bindings.saveSideRecords
		});
		if (!persisted) {
			// The first text is what creates the record, so it is also what makes
			// this the draft a reload comes back to.
			persisted = true;
			void deps.repository.setCurrent(draftId).catch(() => {});
		}
		noteSaveStatus(deps.autosave.status());
		if (statusRefreshTimer) clearTimeout(statusRefreshTimer);
		const refreshStatus = () => {
			noteSaveStatus(deps.autosave.status());
			statusRefreshTimer =
				saveStatus === 'scheduled' || saveStatus === 'saving'
					? setTimeout(refreshStatus, 250)
					: undefined;
		};
		statusRefreshTimer = setTimeout(refreshStatus, 250);
	}

	async function flushPendingSaves(): Promise<void> {
		await deps.beforeFlush?.();
		await deps.autosave.flush();
	}

	function rememberLanguage(nextLanguage: string): void {
		recentLanguages = prependRecentLanguage(recentLanguages, nextLanguage);
		void deps.repository.rememberLanguage(nextLanguage).catch(() => {
			feedback.announce('Recent languages could not be saved locally.');
		});
	}

	/** `isPersisted` is false for a draft that exists only in memory so far. */
	function loadDraft(nextDraft: DraftRecord, isPersisted: boolean): void {
		// Loading a draft mounts a fresh editor, whose revisions start again at
		// zero, so the autosave's high-water mark for this draft describes a
		// session that no longer exists, and every save made in the new one was
		// dropped as stale until it out-typed the old one. A sync run never does,
		// because an anchor changes no text: a reopened draft's whole timing pass
		// went nowhere. Here rather than in `openDraft`, because every path that
		// loads a draft into the editor resets that counter, including the delete that
		// opens whatever is left.
		deps.autosave.noteDraftLoaded?.(nextDraft.id);
		persisted = isPersisted;
		loadedDraft = { id: nextDraft.id };
		title = nextDraft.title;
		geniusUrl = nextDraft.geniusUrl;
		language = nextDraft.language;
		rememberLanguage(nextDraft.language);
		createdAt = nextDraft.createdAt;
		originalText = nextDraft.originalText;
		compareBaseline = nextDraft.compareBaseline;
		writing = withExportBase(
			nextDraft.writing ?? legacyWriting(nextDraft.conversion?.profile),
			nextDraft
		);
		storageGeneration = nextDraft.storageGeneration;
		storageWriteId = nextDraft.storageWriteId;
		bindings.onDraftLoaded(nextDraft);
	}

	function emptyTransientDraft(): DraftRecord {
		const timestamp = deps.now();
		return {
			writing: newWriting(creationProfile),
			id: deps.idFactory(),
			title: DEFAULT_DRAFT_TITLE,
			text: '',
			language,
			performers: [],
			createdAt: timestamp,
			updatedAt: timestamp,
			ruleSetVersion: deps.ruleSet?.version ?? deps.initialDraft.ruleSetVersion,
			editorSelection: { anchor: 0, head: 0 }
		};
	}

	// Destruction and editor replacement share one queue so neither outlives its input.
	let destructiveQueue = Promise.resolve();
	function runDestructive<T>(operation: () => Promise<T>): Promise<T> {
		const result = destructiveQueue.then(operation);
		destructiveQueue = result.then(
			() => {},
			() => {}
		);
		return result;
	}

	function suspendSaves(id?: string) {
		if (deps.autosave.suspend) return deps.autosave.suspend(id);
		const restore =
			id !== undefined && deps.autosave.cancelDraft
				? deps.autosave.cancelDraft(id)
				: id === undefined || id === draftId
					? deps.autosave.cancel()
					: undefined;
		return {
			ready: undefined,
			restore: () => {
				if (typeof restore === 'function') restore();
			},
			discard() {}
		};
	}

	const store: DraftStore = {
		get writing() {
			return writing;
		},
		get asksFormat() {
			return (
				writing.phase === 'new' &&
				creationPreferenceRead &&
				draftsRead &&
				!choseProfile &&
				!drafts.some((summary) => summary.id !== draftId)
			);
		},
		chooseProfile(profile) {
			choseProfile = true;
			if (writing.phase !== 'new') return;
			writing = newWriting(profile);
			creationProfile = profile;
			void deps.repository
				.setPreference(CREATION_PROFILE_PREFERENCE, profile)
				.catch(() => reportFailure('The new draft format could not be remembered.'));
		},
		setExport(text, base) {
			draftFromSnapshot();
			const current = beginWriting(writing);
			writing = withExportCopy(current, text, base ?? current.export?.base);
			scheduleSave(true);
		},
		clearExport() {
			if (writing.phase !== 'writing' || !writing.export) return;
			writing = withoutExportCopy(writing);
			scheduleSave(true);
		},
		get draftId() {
			return draftId;
		},
		get title() {
			return title;
		},
		get geniusUrl() {
			return geniusUrl;
		},
		setGeniusUrl(value) {
			const normalized = normalizeGeniusUrl(value);
			if (value.trim() && normalized === undefined) {
				reportFailure('Enter a Genius page link, such as https://genius.com/Artist-song-lyrics.');
				return false;
			}
			geniusUrl = normalized;
			scheduleSave();
			return true;
		},
		get language() {
			return language;
		},
		get recentLanguages() {
			return recentLanguages;
		},
		get drafts() {
			return drafts;
		},
		get saveStatus() {
			return saveStatus;
		},
		get compareBaseline() {
			return compareBaseline;
		},
		setCompareBaseline(text) {
			compareBaseline = { text, pastedAt: deps.now() };
			scheduleSave();
		},
		draftFromSnapshot,
		scheduleSave: () => scheduleSave(),
		keepDraft: () => scheduleSave(true),
		progressCheckpoint(ownerId) {
			const status = deps.autosave.status();
			if (status === 'failed') return 'guarded';
			// Every scheduled snapshot captures the live playhead, so a save on its way
			// already records it, and it moves the generation a checkpoint would check.
			// Audio still owned by the draft being left was saved before the switch.
			if (ownerId !== draftId || status === 'scheduled' || status === 'saving') return 'covered';
			return storageGeneration === undefined ? 'guarded' : { generation: storageGeneration };
		},
		setSaveStatus(status) {
			noteSaveStatus(status);
		},
		async flushAutosave() {
			noteSaveStatus('saving');
			try {
				await flushPendingSaves();
				noteSaveStatus(deps.autosave.status());
			} catch {
				// `noteSaveStatus` carries the report; a second one here would be the
				// same sentence twice for one flush.
				noteSaveStatus('failed');
			}
		},
		async setTitle(nextTitle) {
			const trimmed = nextTitle.trim() || DEFAULT_DRAFT_TITLE;
			title = trimmed;
			// An empty draft has no record to rename. The title rides along with the
			// first save that gives it one.
			if (!persisted) return;
			try {
				scheduleSave();
				await flushPendingSaves();
				if (deps.autosave.status() === 'failed') throw new Error('Unsaved draft title');
				await store.refreshDrafts();
			} catch {
				noteSaveStatus('failed', "'Scribe title could not be saved locally.");
			}
		},
		setLanguage(nextLanguage) {
			language = nextLanguage;
			rememberLanguage(nextLanguage);
			scheduleSave();
		},
		async refreshDrafts() {
			// A failed read is deliberately quiet: the list simply stays as it was,
			// and a message about a menu nobody has opened is noise. Not rejecting
			// also keeps an operation that already landed (a delete, a rename)
			// from reading as failed because the re-read after it did.
			try {
				drafts = await deps.repository.list();
			} catch {
				// Keep the previous list.
			}
			draftsRead = true;
		},
		createDraft() {
			return runDestructive(async () => {
				try {
					await flushPendingSaves();
					if (deps.autosave.status() === 'failed') {
						noteSaveStatus('failed');
						return;
					}
				} catch {
					// Swapping to a fresh draft over a failed flush would abandon the
					// unsaved work; keep the user where their words still are. The report
					// is `noteSaveStatus`'s, so this press cannot say it twice.
					noteSaveStatus('failed');
					return;
				}
				// No record is written: a new draft abandoned untouched leaves no row
				// behind, and its first save creates one. The pointer still follows it,
				// so a reload comes back to the new draft the user chose.
				await creationPreferenceReady;
				const created = emptyTransientDraft();
				await deps.repository.setCurrent(created.id, { unsaved: true }).catch(() => {});
				loadDraft(created, false);
				await store.refreshDrafts();
				feedback.announce("New 'scribe created.");
			});
		},
		openDraft(id) {
			return runDestructive(async () => {
				try {
					await flushPendingSaves();
					if (deps.autosave.status() === 'failed') {
						noteSaveStatus('failed');
						return;
					}
					if (id === draftId) return;
					let draft: DraftRecord | undefined;
					try {
						draft = await deps.repository.get(id);
					} catch {
						draft = await deps.repository.recoverUnreadable?.(id);
					}
					if (!draft) {
						feedback.announce("That 'scribe is no longer available.");
						return;
					}
					await deps.ignoreStore?.reloadDraft?.(draft.id);
					await deps.repository.setCurrent(draft.id);
					loadDraft(draft, true);
					await store.refreshDrafts();
					feedback.announce(`Opened ${draft.title}.`);
				} catch {
					reportFailure("That 'scribe could not be opened.");
				}
			});
		},
		async renameDraft(id, nextTitle) {
			const trimmed = nextTitle.trim() || DEFAULT_DRAFT_TITLE;
			if (id === draftId && !persisted) {
				// Same as `setTitle`: an empty draft has no record to rename yet.
				title = trimmed;
				feedback.announce(`Renamed 'scribe to ${trimmed}.`);
				return;
			}
			try {
				if (id === draftId) {
					title = trimmed;
					scheduleSave();
					await flushPendingSaves();
					if (deps.autosave.status() === 'failed') throw new Error('Unsaved draft title');
				} else await deps.repository.rename(id, trimmed);
			} catch {
				reportFailure("'Scribe title could not be saved locally.");
				return;
			}
			await store.refreshDrafts();
			feedback.announce(`Renamed 'scribe to ${trimmed}.`);
		},
		async duplicateDraft(id) {
			// Flushing can fork the open draft if another tab saved first.
			const source = id === draftId ? loadedDraft : { id };
			try {
				await flushPendingSaves();
				if (deps.autosave.status() === 'failed') throw new Error('Unsaved draft');
				const duplicate = await deps.repository.duplicate(source.id, deps.idFactory());
				await store.refreshDrafts();
				await store.openDraft(duplicate.id);
				if (draftId === duplicate.id) feedback.announce(`Opened ${duplicate.title}.`);
				else
					reportFailure(
						"The copy was saved but could not be opened. Choose it from saved 'scribes."
					);
			} catch {
				reportFailure("The 'scribe could not be duplicated.");
			}
		},
		async exportDraft(id = draftId) {
			let draft: DraftRecord | undefined;
			try {
				draft = id === draftId ? draftFromSnapshot() : await deps.repository.get(id);
			} catch {
				draft = undefined;
			}
			if (!draft) {
				reportFailure("That 'scribe could not be exported.");
				return;
			}
			deps.exportText(draft.text, safeFilename(draft.title));
			feedback.announce(`Exported ${draft.title} as UTF-8 text.`);
		},
		deleteDraft(id) {
			return runDestructive(async () => {
				let canceled: ReturnType<typeof suspendSaves> | undefined;
				let committed = false;
				try {
					// Read for its title alone: a row this build cannot read must still delete.
					const deleted = await deps.repository.get(id).catch(() => undefined);
					canceled = suspendSaves(id);
					await canceled.ready;
					await deps.repository.delete(id);
					committed = true;
					// The rows went with the record, and the
					// mirror is what would otherwise go on answering for a deleted draft.
					deps.ignoreStore?.clearDraft(id, false);
					if (id === draftId) {
						// An unreadable row is passed over, not recovered: a delete writes no
						// new 'scribe, and opening that row is what recovers it.
						let next: DraftRecord | undefined;
						for (const candidate of await deps.repository.list()) {
							next = await deps.repository.get(candidate.id).catch(() => undefined);
							if (next) break;
						}
						if (next) {
							await deps.ignoreStore?.reloadDraft?.(next.id);
							await deps.repository.setCurrent(next.id);
							loadDraft(next, true);
						} else {
							await creationPreferenceReady;
							loadDraft(emptyTransientDraft(), false);
						}
					}
					await store.refreshDrafts();
					feedback.announce(`Deleted ${deleted?.title ?? "'scribe"}.`);
				} catch {
					if (!committed) canceled?.restore();
					reportFailure("The 'scribe could not be deleted.");
				} finally {
					if (committed) {
						if (id === draftId) {
							await creationPreferenceReady;
							loadDraft(emptyTransientDraft(), false);
						}
						canceled?.discard();
					}
				}
			});
		},
		deleteAllDrafts() {
			return runDestructive(async () => {
				let canceled: ReturnType<typeof suspendSaves> | undefined;
				let committed = false;
				try {
					canceled = suspendSaves();
					await canceled.ready;
					await deps.repository.deleteAll();
					committed = true;
					drafts = [];
					await creationPreferenceReady;
					creationProfile = 'genius';
					choseProfile = false;
					loadDraft(emptyTransientDraft(), false);
					feedback.announce("All local 'scribes deleted.");
					return true;
				} catch {
					if (!committed) canceled?.restore();
					reportFailure("Local 'scribes could not be deleted.");
					return false;
				} finally {
					if (committed) canceled?.discard();
				}
			});
		}
	};

	// The seeded list already leads with the opened draft's language; this call
	// is what persists it for the next session.
	rememberLanguage(deps.initialDraft.language);
	deps.autosave.subscribeSaved?.((result) => {
		if (result.sourceId !== draftId) return;
		storageGeneration = result.draft.storageGeneration;
		storageWriteId = result.draft.storageWriteId;
		if (!result.conflicted) return;
		loadedDraft.id = result.draft.id;
		title = result.draft.title;
		createdAt = result.draft.createdAt;
		persisted = true;
		bindings.onDraftForked?.(result);
		feedback.announce(
			'Another tab saved this draft. Your edits were saved as a separate conflict copy.'
		);
		feedback.addToast({
			message: 'Your edits were saved as a separate conflict copy.',
			duration: NOTICE_TOAST_DURATION
		});
		void store.refreshDrafts();
	});

	return store;
}
