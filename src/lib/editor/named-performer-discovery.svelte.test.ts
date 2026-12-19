import { afterEach, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { createLyricEditor, type LyricEditorInstance } from './create-editor.js';
import { createWorkbenchController } from '#lib/ui/state/workbench.svelte.js';
import { createAutosaveController } from '#lib/persistence/autosave.js';
import {
	createContractIgnoreStore,
	createInMemoryDraftRepository,
	createMemorySessionStorage
} from '#lib/ui/state/in-memory.js';
import { isolateHistory } from '@codemirror/commands';
import { setComposingEffect } from './extensions/editor-state.js';
import { parseScribe, serializeScribe } from '#lib/scribe/format.js';
import type { DraftRecord } from '#lib/core/types.js';

const editors: LyricEditorInstance[] = [];
afterEach(() => {
	for (const editor of editors.splice(0)) {
		const host = editor.view.dom.parentElement;
		editor.destroy();
		host?.remove();
	}
});

const fixture =
	'[Verse: Mira]\nThe [silver compass](123456) by the door\n<i>Stay beside me</i>\n\n[Chorus: Noor]\nHold the light\n\n[Chorus 2: Noor]\nHold the light';
function mount() {
	const initial: DraftRecord = {
		id: 'new',
		title: 'New',
		text: '',
		language: 'en',
		performers: [],
		createdAt: '2026-11-06',
		updatedAt: '2026-11-06',
		ruleSetVersion: 'test'
	};
	const repository = createInMemoryDraftRepository([initial]);
	const host = document.createElement('div');
	document.body.append(host);
	const editor = createLyricEditor(host, {
		initialText: initial.text,
		context: { language: 'en', performers: [], ruleSetVersion: 'test' },
		callbacks: {
			onSnapshot: vi.fn(),
			onAssignRequest: vi.fn(),
			onSectionHeaderRequest: vi.fn(),
			onDiagnosticActivate: vi.fn(),
			onAnnouncement: vi.fn()
		}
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
		onSnapshot: (value) => controller.onSnapshot(value),
		onPerformerRecordsChanged: (delta) => controller.adoptPerformerRecords(delta),
		getNextPerformerOrder: () => controller.nextPerformerOrder,
		onPerformerRenamed: ({ performerId, previousName, displayName }) =>
			controller.adoptHeaderRename(performerId, previousName, displayName),
		onAssignRequest: vi.fn(),
		onSectionHeaderRequest: vi.fn(),
		onDiagnosticActivate: vi.fn(),
		onAnnouncement: vi.fn()
	});
	const refresh = () =>
		editor.updateContext({
			language: 'en',
			performers: controller.performers,
			ruleSetVersion: 'test'
		});

	return { editor, controller, refresh, repository };
}
function insert(editor: LyricEditorInstance, text: string) {
	editor.view.dispatch({
		changes: { from: editor.view.state.doc.length, insert: text },
		userEvent: 'input.type',
		annotations: isolateHistory.of('full')
	});
}
function bound(
	editor: LyricEditorInstance,
	controller: ReturnType<typeof createWorkbenchController>
) {
	const voices = editor.handle
		.getSnapshot()
		.conversion!.model.voices.filter((voice) => voice.rawNameText === 'Noor');
	expect(voices).toHaveLength(2);
	const noor = controller.performers.find((record) => record.displayName === 'Noor')!;
	expect(noor).toBeDefined();
	for (const voice of voices) {
		expect(voice.performerIds).toEqual([noor.id]);
		expect(voice.anonymous).not.toBe(true);
	}
	return voices;
}
it('discovers short native-sized headers before first promotion and retains bindings through Scribe and history', () => {
	const { editor, controller, refresh } = mount();
	for (const [index, line] of fixture.split('\n').entries()) {
		if (index) insert(editor, '\n');
		insert(editor, line);
		refresh();
	}
	expect(editor.handle.getSnapshot().conversion).toBeUndefined();
	expect(controller.performers.map((record) => record.displayName)).toEqual(['Mira', 'Noor']);
	expect(
		controller.applyConversionAction({ kind: 'setContentKind', contentKind: 'original' })
	).toBe(true);
	refresh();
	const voices = bound(editor, controller);
	expect(controller.getExport()).toBeDefined();
	refresh();
	expect(editor.handle.getSnapshot().text).toBe(fixture);
	expect(bound(editor, controller)).toEqual(voices);
	editor.handle.undo();
	refresh();
	bound(editor, controller);
	editor.handle.redo();
	refresh();
	expect(editor.handle.getSnapshot().text).toBe(fixture);
	const saved = editor.handle.getSnapshot();
	const restored = parseScribe(
		serializeScribe({
			title: 'Typed',
			language: 'en',
			performers: controller.performers,
			lyrics: saved.text,
			lineAnchors: [],
			sectionLinks: [],
			ignoredDiagnostics: [],
			conversion: saved.conversion
		})
	);
	expect(restored.performers).toEqual(controller.performers);
	expect(restored.document.conversion?.model.voices).toEqual(saved.conversion!.model.voices);
});
it('completes a new rich header atomically without discovering partial or provisional names', () => {
	const { editor, controller, refresh } = mount();
	insert(editor, '[Verse: Mira]\nLine');
	refresh();
	expect(
		controller.applyConversionAction({ kind: 'setContentKind', contentKind: 'original' })
	).toBe(true);
	refresh();
	expect(controller.getExport()).toBeDefined();
	refresh();
	insert(editor, '\n\n[Chorus: Noor');
	refresh();
	expect(controller.performers.map((record) => record.displayName)).toEqual(['Mira']);
	editor.view.dispatch({ effects: setComposingEffect.of(true) });
	insert(editor, ']');
	expect(controller.performers.map((record) => record.displayName)).toEqual(['Mira']);
	editor.view.dispatch({ effects: setComposingEffect.of(false) });
	refresh();
	expect(controller.performers.map((record) => record.displayName)).toEqual(['Mira', 'Noor']);
	const noor = controller.performers[1]!;
	expect(
		editor.handle
			.getSnapshot()
			.conversion!.model.voices.some((voice) => voice.performerIds.includes(noor.id))
	).toBe(true);
	controller.addPerformer('Independent');
	refresh();
	editor.handle.undo();
	refresh();
	expect(editor.handle.getSnapshot().text).toBe('[Verse: Mira]\nLine\n\n[Chorus: Noor');
	expect(controller.performers.map((record) => record.displayName)).toEqual([
		'Mira',
		'Independent'
	]);
	editor.handle.redo();
	refresh();
	expect(controller.performers.find((record) => record.id === noor.id)).toEqual(noor);
});
it('undoes a legacy composition and its discovered identity together', () => {
	const { editor, controller, refresh } = mount();
	insert(editor, '[Verse: ]');
	refresh();
	editor.view.dispatch({ effects: setComposingEffect.of(true) });
	editor.view.dispatch({
		changes: { from: 8, insert: 'No' },
		userEvent: 'input.type.compose.start',
		annotations: isolateHistory.of('before')
	});
	editor.view.dispatch({
		changes: { from: 10, insert: 'or' },
		userEvent: 'input.type.compose'
	});
	expect(controller.performers).toEqual([]);
	editor.view.dispatch({ effects: setComposingEffect.of(false) });
	refresh();
	const noor = controller.performers[0]!;
	expect(noor.displayName).toBe('Noor');

	editor.handle.undo();
	refresh();
	expect(editor.handle.getSnapshot().text).toBe('[Verse: ]');
	expect(controller.performers).toEqual([]);
	editor.handle.redo();
	refresh();
	expect(editor.handle.getSnapshot().text).toBe('[Verse: Noor]');
	expect(controller.performers).toEqual([noor]);
	expect(
		controller.applyConversionAction({ kind: 'setContentKind', contentKind: 'original' })
	).toBe(true);
	refresh();
	expect(editor.handle.getSnapshot().conversion?.model.voices[0]?.performerIds).toEqual([noor.id]);
});

it('keeps a removed performer before identities discovered while its Undo is available', () => {
	const { editor, controller, refresh } = mount();
	controller.addPerformer('Mira');
	refresh();
	controller.addPerformer('Noor');
	refresh();
	const noor = controller.performers[1]!;
	controller.removePerformer(noor.id);
	refresh();
	const removal = controller.feedback.toasts.find(
		(toast) => toast.message === 'Removed Noor from the roster.'
	);
	expect(removal?.action).toBeDefined();
	insert(editor, '[Verse: Lena]');
	refresh();
	removal!.action!();
	refresh();

	expect(controller.performers.map((record) => record.displayName)).toEqual([
		'Mira',
		'Noor',
		'Lena'
	]);
	expect(new Set(controller.performers.map((record) => record.order)).size).toBe(3);
	expect(controller.performers.find((record) => record.id === noor.id)).toEqual(noor);
});

it('imports Genius text with its discovered roster before constructing the model', async () => {
	const { controller, repository } = mount();
	expect(await controller.importLyrics(new File([fixture], 'Lyrics.txt'), 'genius')).toBe(true);
	const summary = (await repository.list()).find((record) => record.title === 'Lyrics')!;
	const saved = (await repository.get(summary.id))!;
	const host = document.createElement('div');
	document.body.append(host);
	const editor = createLyricEditor(host, {
		initialText: saved.text,
		initialConversion: saved.conversion,
		context: { language: saved.language, performers: saved.performers, ruleSetVersion: 'test' },
		callbacks: {
			onSnapshot: vi.fn(),
			onAssignRequest: vi.fn(),
			onSectionHeaderRequest: vi.fn(),
			onDiagnosticActivate: vi.fn(),
			onAnnouncement: vi.fn()
		}
	});
	editors.push(editor);
	expect(editor.handle.getSnapshot().text).toBe(fixture);
	bound(editor, controller);
});

it('does not discover a long unfinished or malformed pasted legend', () => {
	const { editor, controller, refresh } = mount();
	insert(editor, '[Verse: <i>A very long unfinished performer name');
	refresh();
	expect(controller.performers).toEqual([]);
	insert(editor, ']');
	refresh();
	expect(controller.performers).toEqual([]);
});

it('keeps an empty styled legend anonymous in native edits and Genius file import', async () => {
	const { editor, controller, refresh, repository } = mount();
	const text = '[Verse: <i></i>]\n<i>Line</i>';
	insert(editor, text);
	refresh();
	expect(controller.performers).toEqual([]);
	expect(editor.handle.getSnapshot().text).toBe(text);
	expect(
		controller.applyConversionAction({ kind: 'setContentKind', contentKind: 'original' })
	).toBe(true);
	refresh();
	expect(
		editor.handle.getSnapshot().conversion?.model.voices.flatMap((voice) => voice.performerIds)
	).toEqual([]);
	expect(controller.getExport()).toBeDefined();
	refresh();
	expect(editor.handle.getSnapshot().text).toBe(text);

	expect(await controller.importLyrics(new File([text], 'Anonymous.txt'), 'genius')).toBe(true);
	const summary = (await repository.list()).find((record) => record.title === 'Anonymous')!;
	const saved = (await repository.get(summary.id))!;
	expect(saved.performers).toEqual([]);
	expect(saved.conversion?.model.voices.flatMap((voice) => voice.performerIds)).toEqual([]);
	expect(saved.text).toBe(text);
});

// A dead key in the middle of a typed rename: the composed letter is mirrored
// when the composition ends, so discovery finds the renamed performer in
// every header and adds nobody.
it('mirrors a letter composed mid-rename into every header and the roster', () => {
	const { editor, controller, refresh } = mount();
	const song = '[Verse 1: Beyonce]\nOne\n\n[Chorus: Beyonce]\nTwo\n\n[Bridge: Beyonce]\nThree';
	insert(editor, song);
	refresh();
	expect(controller.performers.map((record) => record.displayName)).toEqual(['Beyonce']);
	const end = song.indexOf('Beyonce') + 'Beyonce'.length;

	editor.view.dispatch({
		changes: { from: end - 1, to: end },
		selection: { anchor: end - 1 },
		userEvent: 'delete.backward'
	});
	refresh();
	expect(editor.handle.getSnapshot().text).toBe(song.replaceAll('Beyonce', 'Beyonc'));

	editor.view.dispatch({ effects: setComposingEffect.of(true) });
	editor.view.dispatch({
		changes: { from: end - 1, insert: '´' },
		selection: { anchor: end },
		userEvent: 'input.type.compose.start',
		annotations: isolateHistory.of('before')
	});
	editor.view.dispatch({
		changes: { from: end - 1, to: end, insert: 'é' },
		selection: { anchor: end },
		userEvent: 'input.type.compose'
	});
	expect(editor.view.state.doc.toString()).toContain('[Chorus: Beyonc]');
	editor.view.dispatch({ effects: setComposingEffect.of(false) });
	refresh();

	expect(editor.handle.getSnapshot().text).toBe(song.replaceAll('Beyonce', 'Beyoncé'));
	expect(controller.performers.map((record) => record.displayName)).toEqual(['Beyoncé']);
	const receipt = editor.view.dom.querySelector('.ll-rename-receipt');
	expect(receipt?.querySelector('.ll-rename-receipt-text')?.textContent).toBe(
		'Renamed Beyonce to Beyoncé in 2 other headers.'
	);
	expect(receipt?.querySelectorAll('button')).toHaveLength(2);

	editor.handle.undo();
	refresh();
	expect(editor.handle.getSnapshot().text).toBe(song.replaceAll('Beyonce', 'Beyonc'));
	expect(controller.performers.map((record) => record.displayName)).toEqual(['Beyonc']);
});

/** The find bar, opened, with its fields and buttons by their labels. */
function findBar(editor: LyricEditorInstance, refresh: () => void) {
	editor.handle.toggleSearch!();
	const bar = editor.view.dom.querySelector('.ll-find')!;
	return {
		fill(label: string, value: string) {
			const input = bar.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
			input.value = value;
			input.dispatchEvent(new Event('input', { bubbles: true }));
		},
		press(label: string) {
			const button = [...bar.querySelectorAll('button')].find(
				(entry) => !entry.hidden && entry.textContent === label
			);
			if (!button) throw new Error(`The bar offers no ${label}.`);
			button.click();
			refresh();
		},
		status: () => bar.querySelector('.ll-find__status')?.textContent
	};
}

it('replaces only the header match it previewed, and renames the performer once no header keeps the name', () => {
	const { editor, controller, refresh } = mount();
	const song =
		'[Verse 1: Mara Lune]\nOne\n\n[Chorus: Mara Lune]\nTwo\n\n[Verse 2: Mara Lune]\nThree';
	insert(editor, song);
	refresh();
	const names = () => controller.performers.map((record) => record.displayName);
	const [original] = controller.performers;
	expect(names()).toEqual(['Mara Lune']);

	const { fill, press, status } = findBar(editor, refresh);
	fill('Find', 'lune');
	fill('Replace with', 'luna');
	expect(status()).toBe('1 of 3');

	// One press changes the one match. The other headers still say Mara Lune,
	// so the changed header names somebody new and Mara Lune is who she was.
	press('Replace');
	expect(editor.handle.getSnapshot().text).toBe(song.replace('Lune', 'Luna'));
	expect(status()).toBe('1 of 2');
	expect(names()).toEqual(['Mara Lune', 'Mara Luna']);
	expect(controller.performers[0]).toEqual(original);

	editor.handle.undo();
	refresh();
	expect(editor.handle.getSnapshot().text).toBe(song);
	expect(names()).toEqual(['Mara Lune']);
	expect(status()).toBe('1 of 3');

	// Every header at once leaves nobody on the old name: she is renamed, and
	// keeps her identity, her color and the old spelling as an alias.
	press('Replace all 3');
	expect(editor.handle.getSnapshot().text).toBe(song.replaceAll('Lune', 'Luna'));
	expect(controller.performers).toEqual([
		{ ...original, displayName: 'Mara Luna', normalizedKey: 'mara luna', aliases: ['Mara Lune'] }
	]);
	expect(editor.view.dom.querySelector('.ll-rename-receipt')).toBeNull();

	// One undo takes back the text and the name.
	editor.handle.undo();
	refresh();
	expect(editor.handle.getSnapshot().text).toBe(song);
	expect(controller.performers).toEqual([original]);
});

const duet = '[Verse 1: Kito]\nWalk with me\n\n[Verse 2: Mara]\nStay with me';
/** The names the headers read, in document order. */
const headerNames = (text: string) => [...text.matchAll(/: ([^\]]*)\]/gu)].map((match) => match[1]);

// A featured artist is named in one header. Correcting the spelling there has
// nothing to mirror, and each letter leaves a complete header behind it, so
// without a rename session discovery read every spelling as somebody new.
it('renames a performer typed over in the only header that names them, and discovers nobody on the way', async () => {
	const { editor, controller, refresh } = mount();
	insert(editor, duet);
	refresh();
	const names = () => controller.performers.map((record) => record.displayName);
	const text = () => editor.handle.getSnapshot().text;
	const [kito, mara] = controller.performers;
	expect(names()).toEqual(['Kito', 'Mara']);
	const keys = async (letters: string) => {
		for (const key of letters) {
			await userEvent.keyboard(key);
			refresh();
			// The roster is the headers' names at every letter, and nobody else.
			expect(names()).toEqual(headerNames(text()));
		}
	};
	const juno = { ...kito, displayName: 'Juno', normalizedKey: 'juno', aliases: ['Kito'] };

	const from = duet.indexOf('Kito');
	editor.handle.setSelection({ anchor: from, head: from + 'Kito'.length });
	editor.handle.focus();
	await keys('Juno');
	expect(text()).toBe(duet.replace('Kito', 'Juno'));
	expect(controller.performers).toEqual([juno, mara]);

	const after = text().indexOf('Mara') + 'Mara'.length;
	editor.handle.setSelection({ anchor: after, head: after });
	await keys('lyn');
	expect(text()).toBe(duet.replace('Kito', 'Juno').replace('Mara]', 'Maralyn]'));
	expect(controller.performers).toEqual([
		juno,
		{ ...mara, displayName: 'Maralyn', normalizedKey: 'maralyn', aliases: ['Mara'] }
	]);
	// No other header changed, so there is nothing to report or to answer.
	expect(editor.view.dom.querySelector('.ll-rename-receipt')).toBeNull();

	// Undo takes the text and the record back together, however the letters
	// were grouped, and redo brings both forward again.
	let undone = 0;
	for (; undone < 8 && text() !== duet; undone += 1) {
		editor.handle.undo();
		refresh();
		expect(names()).toEqual(headerNames(text()));
	}
	expect(text()).toBe(duet);
	expect(controller.performers).toEqual([kito, mara]);
	for (; undone > 0; undone -= 1) {
		editor.handle.redo();
		refresh();
	}
	expect(text()).toBe(duet.replace('Kito', 'Juno').replace('Mara]', 'Maralyn]'));
	expect(names()).toEqual(['Juno', 'Maralyn']);
});

it('gives the only header that names a performer to another one typed over it, and keeps both', async () => {
	const { editor, controller, refresh } = mount();
	insert(editor, duet);
	refresh();
	const roster = [...controller.performers];
	const from = duet.indexOf('Kito');
	editor.handle.setSelection({ anchor: from, head: from + 'Kito'.length });
	editor.handle.focus();
	for (const key of 'Mara') {
		await userEvent.keyboard(key);
		refresh();
	}

	expect(editor.handle.getSnapshot().text).toBe(duet.replace('Kito', 'Mara'));
	// Kito has the record it had, in no header now. Nobody was merged or added.
	expect(controller.performers).toEqual(roster);
	expect(editor.view.dom.querySelector('.ll-rename-receipt')).toBeNull();
});

// The find bar agrees with typing: a name replaced in the only header that
// spells it is the same performer under the new name.
it('renames a performer whose only header name the find bar replaced', () => {
	const { editor, controller, refresh } = mount();
	insert(editor, duet);
	refresh();
	const [kito, mara] = controller.performers;
	const { fill, press } = findBar(editor, refresh);
	fill('Find', 'Kito');
	fill('Replace with', 'Juno');
	press('Replace');

	expect(editor.handle.getSnapshot().text).toBe(duet.replace('Kito', 'Juno'));
	expect(controller.performers).toEqual([
		{ ...kito, displayName: 'Juno', normalizedKey: 'juno', aliases: ['Kito'] },
		mara
	]);
});

/** Type `letters` one key at a time, publishing the roster after each as the shell does. */
async function typeKeys(letters: string, refresh: () => void) {
	// A `{Named}` key is one press; `[` opens a descriptor too, so it is doubled.
	for (const key of letters.match(/\{[^}]+\}|./gsu) ?? []) {
		await userEvent.keyboard(key === '[' ? '[[' : key);
		refresh();
	}
}

it('renames once through an emptied name and through a paste over the name', async () => {
	const { editor, controller, refresh } = mount();
	insert(editor, duet);
	refresh();
	const names = () => controller.performers.map((record) => record.displayName);
	const [kito, mara] = controller.performers;
	const juno = { ...kito, displayName: 'Juno', normalizedKey: 'juno', aliases: ['Kito'] };
	const from = duet.indexOf('Kito');

	// Delete the whole name, then type another.
	editor.handle.setSelection({ anchor: from, head: from + 'Kito'.length });
	editor.handle.focus();
	await typeKeys('{Backspace}', refresh);
	expect(editor.handle.getSnapshot().text).toBe(duet.replace('Kito', ''));
	expect(controller.performers).toEqual([kito, mara]);
	await typeKeys('Juno', refresh);
	expect(controller.performers).toEqual([juno, mara]);

	while (editor.handle.getSnapshot().text !== duet) {
		editor.handle.undo();
		refresh();
	}
	expect(controller.performers).toEqual([kito, mara]);

	// Select the name and paste another over it.
	editor.handle.setSelection({ anchor: from, head: from + 'Kito'.length });
	const clipboard = new DataTransfer();
	clipboard.setData('text/plain', 'Juno');
	editor.view.contentDOM.dispatchEvent(
		new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true })
	);
	refresh();
	expect(editor.handle.getSnapshot().text).toBe(duet.replace('Kito', 'Juno'));
	expect(controller.performers).toEqual([juno, mara]);
	editor.handle.undo();
	refresh();
	expect(editor.handle.getSnapshot().text).toBe(duet);
	expect(names()).toEqual(['Kito', 'Mara']);
});

// A header that is already closed is complete at every letter typed into it.
// The first letter is discovered, the rest rename that one performer, and no
// letter on the way is kept as a name it answers to.
it('adds one performer for a name typed into a closed header, and one for a header typed whole', async () => {
	const { editor, controller, refresh } = mount();
	const song = '[Verse 1]\nWalk with me\n\n[Chorus]\nStay with me';
	insert(editor, song);
	refresh();
	const text = () => editor.handle.getSnapshot().text;
	const caretBefore = (needle: string) => {
		const at = text().indexOf(needle);
		editor.handle.setSelection({ anchor: at, head: at });
		editor.handle.focus();
	};

	caretBefore(']');
	await typeKeys(': Kito', refresh);
	expect(text()).toBe(song.replace('[Verse 1]', '[Verse 1: Kito]'));
	expect(controller.performers).toHaveLength(1);
	expect(controller.performers[0]).toMatchObject({ displayName: 'Kito', aliases: [] });
	const [kito] = controller.performers;

	// A second name that begins the same way is somebody else, and Kito's
	// header is not renamed by it.
	caretBefore(']\nStay');
	await typeKeys(': Kira', refresh);
	expect(text()).toBe(
		song.replace('[Verse 1]', '[Verse 1: Kito]').replace('[Chorus]', '[Chorus: Kira]')
	);
	expect(controller.performers).toHaveLength(2);
	expect(controller.performers[0]).toEqual(kito);
	expect(controller.performers[1]).toMatchObject({ displayName: 'Kira', aliases: [] });
	expect(editor.view.dom.querySelector('.ll-rename-receipt')).toBeNull();

	// A header typed left to right is complete only at its bracket.
	editor.handle.setSelection({ anchor: text().length, head: text().length });
	await typeKeys('{Enter}{Enter}[Bridge: Noo', refresh);
	expect(controller.performers).toHaveLength(2);
	await typeKeys('r]', refresh);
	expect(controller.performers.map((record) => record.displayName)).toEqual([
		'Kito',
		'Kira',
		'Noor'
	]);
});

// The header of a linked section is no passage, so the link mirror carries
// nothing: the copies' own headers are the other headers of the rename.
it('renames once across the headers of linked sections, with one receipt', async () => {
	const { editor, controller, refresh } = mount();
	const song = '[Chorus: Kito]\nHold on\n\n[Verse: Mara]\nStay\n\n[Chorus: Kito]\nHold on';
	insert(editor, song);
	refresh();
	const first = song.indexOf('[Chorus');
	editor.handle.linkSections?.({ headers: [first, song.indexOf('[Chorus', first + 1)] });
	refresh();
	expect(editor.handle.getSectionLinks?.()).toHaveLength(1);
	const [kito, mara] = controller.performers;

	const end = song.indexOf(']');
	editor.handle.setSelection({ anchor: end, head: end });
	editor.handle.focus();
	await typeKeys('s', refresh);

	expect(editor.handle.getSnapshot().text).toBe(song.replaceAll('Kito]', 'Kitos]'));
	expect(controller.performers).toEqual([
		{ ...kito, displayName: 'Kitos', normalizedKey: 'kitos', aliases: ['Kito'] },
		mara
	]);
	const receipts = editor.view.dom.querySelectorAll('.ll-rename-receipt-text');
	expect([...receipts].map((receipt) => receipt.textContent)).toEqual([
		'Renamed Kito to Kitos in 1 other header.'
	]);
});
