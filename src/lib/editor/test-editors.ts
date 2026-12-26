import { vi } from 'vitest';
import type { DraftRecord } from '#lib/core/types.js';
import { createAutosaveController } from '#lib/persistence/autosave.js';
import {
	createContractIgnoreStore,
	createInMemoryDraftRepository,
	createMemorySessionStorage
} from '#lib/ui/state/in-memory.js';
import { createWorkbenchController } from '#lib/ui/state/workbench.svelte.js';
import { createLyricEditor, type LyricEditorInstance } from './create-editor.js';

/** Editors a test mounted; `destroyEditors` takes them and their hosts down. */
export const editors: LyricEditorInstance[] = [];

export function destroyEditors(): void {
	for (const editor of editors.splice(0)) {
		const host = editor.view.dom.parentElement;
		editor.destroy();
		host?.remove();
	}
}

/** A tracked editor wired to a workbench controller the way the shell wires it. */
export function mountWorkbench(initial: DraftRecord) {
	const repository = createInMemoryDraftRepository([initial]);
	const host = document.createElement('div');
	document.body.append(host);
	const callbacks = {
		onSnapshot: vi.fn(),
		onAssignRequest: vi.fn(),
		onSectionHeaderRequest: vi.fn(),
		onDiagnosticActivate: vi.fn(),
		onAnnouncement: vi.fn()
	};
	const editor = createLyricEditor(host, {
		initialText: initial.text,
		initialConversion: initial.conversion,
		context: { language: 'en', performers: [], ruleSetVersion: 'test' },
		callbacks
	});
	editors.push(editor);
	const controller = createWorkbenchController({
		editor: editor.handle,
		initialSnapshot: editor.handle.getSnapshot(),
		initialDraft: initial,
		repository,
		autosave: createAutosaveController(repository),
		ignoreStore: createContractIgnoreStore(createMemorySessionStorage())
	});
	editor.updateCallbacks({
		...callbacks,
		onSnapshot: (value) => controller.onSnapshot(value),
		onPerformerRecordsChanged: (delta) => controller.adoptPerformerRecords(delta),
		getNextPerformerOrder: () => controller.nextPerformerOrder,
		onPerformerRenamed: ({ performerId, previousName, displayName }) =>
			controller.adoptHeaderRename(performerId, previousName, displayName)
	});
	const refresh = () =>
		editor.updateContext({
			language: 'en',
			performers: controller.performers,
			ruleSetVersion: 'test'
		});

	return { editor, controller, refresh, repository };
}
