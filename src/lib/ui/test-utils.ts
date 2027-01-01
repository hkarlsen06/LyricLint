import type { ConversionEnvelope } from '#lib/persistence/conversion.js';
import { legacyWriting, newWriting } from '#lib/persistence/writing.js';
import { parseDocument } from '#lib/core/parser.js';
import type {
	AtomicDocumentEdit,
	Diagnostic,
	DraftRecord,
	EditorHandle,
	EditorSnapshot,
	LineAnchor,
	PerformerRecord,
	SectionLink,
	SerializedSelection,
	SourceReference,
	TextRange
} from '#lib/core/types.js';
import type { MediaRepository } from '#lib/persistence/media-repository.js';
import type { WorkspaceBackupController } from '#lib/persistence/backup.js';
import { createFeedbackState } from './state/feedback.svelte.js';
import type { MediaPlayer } from './state/media-player.svelte.js';
import {
	createContractIgnoreStore,
	createInMemoryAutosaveController,
	createInMemoryDraftRepository,
	createMemorySessionStorage
} from './state/in-memory.js';
import { createWorkbenchController } from './state/workbench.svelte.js';

interface EditorCallLog {
	focusCount: number;
	revealed: TextRange[];
	selections: SerializedSelection[];
	navigation: Array<'selection' | 'reveal'>;
	dispatched: AtomicDocumentEdit[];
	undoCount: number;
	redoCount: number;
	sectionHeaderRequestCount: number;
	lineAnchors: LineAnchor[];
}

const testSource: SourceReference = {
	id: 'G-SECTIONS',
	url: 'https://genius.com/9250687',
	annotationId: 9250687,
	pageTitle: 'How to Format Lyrics',
	sectionTitle: 'Vocalist formatting',
	retrievedAt: '2026-07-20',
	lastVerifiedAt: '2026-07-20',
	reviewStatus: 'reviewed',
	authority: 'editorial'
};

export function diagnostic(
	overrides: Partial<Diagnostic> & Pick<Diagnostic, 'ruleId' | 'severity' | 'message'>
): Diagnostic {
	return {
		from: 0,
		to: 4,
		explanation: 'This finding is backed by the reviewed lyric formatting source.',
		sourceIds: ['G-SECTIONS'],
		...overrides
	};
}

export function performer(
	id: string,
	displayName: string,
	order: number,
	colorId = 'plum'
): PerformerRecord {
	return {
		id,
		displayName,
		normalizedKey: displayName.trim().toLocaleLowerCase(),
		aliases: [],
		colorId,
		order
	};
}

/**
 * Which of the two clipboard stubs a test supplied: a fixed string, or a reader
 * that can also be made to reject, which is how the refusal paths are driven.
 */
function readsClipboard(
	source: string | (() => Promise<string>) | undefined
): source is () => Promise<string> {
	return typeof source === 'function';
}

export function createTestWorkbench(options?: {
	conversion?: ConversionEnvelope;
	text?: string;
	diagnostics?: Diagnostic[];
	performers?: PerformerRecord[];
	/** Links the draft was saved with, for the re-seating a reload performs. */
	sectionLinks?: SectionLink[];
	drafts?: DraftRecord[];
	copyLog?: string[];
	/** What the system clipboard hands back, or a rejection to fall back from. */
	clipboardText?: string | (() => Promise<string>);
	exportLog?: Array<{ text: string; filename: string }>;
	selection?: SerializedSelection;
	revision?: number;
	recentLanguages?: readonly string[];
	/**
	 * Give this workbench audio. Off by default, because a controller with a media
	 * store is one more thing running behind every unrelated assertion, and
	 * because the player has to be a stub: the real one builds an `<audio>`
	 * element and can fetch Google's IFrame API.
	 */
	media?: { repository: MediaRepository; player: MediaPlayer };
	backup?: WorkspaceBackupController;
}) {
	const text = options?.conversion?.projectionText ?? options?.text ?? '[Verse]\nLine';
	const selection = options?.selection ?? { anchor: 0, head: 4 };
	const initialDraft: DraftRecord = {
		id: 'draft-1',
		title: 'Test draft',
		text,
		language: options?.conversion?.model.defaultLanguage ?? 'en',
		performers: options?.performers ?? [],
		createdAt: '2026-07-20T10:00:00.000Z',
		updatedAt: '2026-07-20T10:00:00.000Z',
		ruleSetVersion: '2026.7',
		editorSelection: selection
	};
	if (options?.conversion) {
		initialDraft.conversion = options.conversion;
		initialDraft.writing = legacyWriting(options.conversion.profile);
	} else if (text.length === 0) initialDraft.writing = newWriting('genius');
	// Absent rather than empty where a test asked for none: a reload re-seats
	// only the links the record actually carries.
	if (options?.sectionLinks) initialDraft.sectionLinks = options.sectionLinks;
	let snapshot: EditorSnapshot = {
		revision: options?.revision ?? 4,
		text,
		selection,
		parsed: parseDocument(text),
		diagnostics: options?.diagnostics ?? [],
		composing: false,
		canUndo: true,
		canRedo: false
	};
	if (options?.conversion) snapshot.conversion = options.conversion;
	const calls: EditorCallLog = {
		focusCount: 0,
		revealed: [],
		selections: [],
		navigation: [],
		dispatched: [],
		undoCount: 0,
		redoCount: 0,
		sectionHeaderRequestCount: 0,
		lineAnchors: []
	};
	const editor: EditorHandle = {
		focus() {
			calls.focusCount += 1;
		},
		getSnapshot() {
			return snapshot;
		},
		dispatchAtomic(edit) {
			calls.dispatched.push(edit);
		},
		undo() {
			calls.undoCount += 1;
		},
		redo() {
			calls.redoCount += 1;
		},
		revealRange(range) {
			calls.navigation.push('reveal');
			calls.revealed.push(range);
		},
		setSelection(selection) {
			calls.navigation.push('selection');
			calls.selections.push(selection);
			snapshot = { ...snapshot, selection };
		},
		requestSectionHeader() {
			calls.sectionHeaderRequestCount += 1;
		},
		getLineAnchors() {
			return calls.lineAnchors.map((anchor) => ({ ...anchor }));
		},
		setLineAnchors(anchors) {
			calls.lineAnchors = anchors.map((anchor) => ({ ...anchor }));
		}
	};
	const repository = createInMemoryDraftRepository(options?.drafts ?? [initialDraft]);
	const autosave = createInMemoryAutosaveController(repository);
	const ignoreStore = createContractIgnoreStore(createMemorySessionStorage());
	const feedback = createFeedbackState();
	let nextId = 1;
	const workbenchDeps: Parameters<typeof createWorkbenchController>[0] = {
		editor,
		initialSnapshot: snapshot,
		initialDraft,
		initialRecentLanguages: options?.recentLanguages,
		repository,
		autosave,
		ignoreStore,
		feedback,
		sources: [testSource],
		ruleSet: {
			version: '2026.7',
			publishedAt: '2026-07-20',
			sourceIds: ['G-SECTIONS'],
			ruleIds: ['section.header-missing']
		},
		readClipboard: async () => {
			const source = options?.clipboardText;
			if (readsClipboard(source)) return source();
			if (source === undefined) throw new Error('Clipboard reads are unavailable.');
			return source;
		},
		exportText: (canonicalText, filename) => {
			options?.exportLog?.push({ text: canonicalText, filename });
		},
		idFactory: () => `generated-${nextId++}`,
		now: () => `2026-07-20T10:00:0${nextId}.000Z`,
		onOpenDraft(draft) {
			snapshot = {
				revision: 0,
				text: draft.text,
				selection: draft.editorSelection ?? { anchor: 0, head: 0 },
				parsed: parseDocument(draft.text),
				diagnostics: [],
				composing: false,
				canUndo: false,
				canRedo: false
			};
			if (draft.conversion) snapshot.conversion = draft.conversion;
			if (draft.conversionRecovery) snapshot.conversionRecovery = draft.conversionRecovery;
			if (draft.originalRecovery) snapshot.originalRecovery = draft.originalRecovery;
			return snapshot;
		}
	};
	// Each of these stays off the object where the test did not ask for it: the
	// controller branches on the key's presence, not on its value.
	if (options?.media) {
		workbenchDeps.mediaRepository = options.media.repository;
		workbenchDeps.mediaPlayer = options.media.player;
	}
	if (options?.backup) workbenchDeps.backup = options.backup;
	if (options?.copyLog) {
		workbenchDeps.copy = async (canonicalText: string) => {
			options.copyLog?.push(canonicalText);
		};
	}
	const controller = createWorkbenchController(workbenchDeps);

	return { controller, repository, feedback, calls, editor, initialDraft };
}

/**
 * Choose a row of the shared `Select` the way a user does: press the combobox,
 * then press the option in its list, which is portalled out of the component.
 * `vitest/browser` is imported here rather than at the top because Node tests
 * import this file too.
 */
export async function chooseOption(combobox: Element, name: string): Promise<void> {
	const { page, userEvent } = await import('vitest/browser');
	await userEvent.click(combobox);
	await page.getByRole('option', { name, exact: true }).click();
}

/**
 * Give a mounted component the side padding its page would. Rounded boxes reach
 * a few pixels into that gutter (`.box-outset`), so a component flush to the
 * viewport reads as overflow that no page shows.
 */
export function addPageGutter(container: HTMLElement): void {
	container.style.paddingInline = 'var(--space-3)';
}
