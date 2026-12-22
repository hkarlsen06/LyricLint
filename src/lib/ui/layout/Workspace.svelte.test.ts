import { fireEvent, screen, waitFor, within } from '@testing-library/dom';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AssistantState } from '#lib/assistant/assistant.svelte.js';
import type { AssistantDraftBridge } from '#lib/assistant/draft-bridge.js';
import type { Diagnostic, TextRange } from '#lib/core/types.js';
import type { HarperDiagnosticProvider } from '#lib/rules/index.js';
import LiveRegion from '../primitives/LiveRegion.svelte';
import { createTestWorkbench } from '../test-utils.js';
import { createFeedbackState } from '../state/feedback.svelte.js';
import { createInMemoryMediaRepository } from '../state/in-memory.js';
import { createMediaPlayer, type MediaPlayer } from '../state/media-player.svelte.js';
import type { MediaStore } from '../state/media-store.svelte.js';
import { StubAudio } from '../state/media-test-audio.js';
import { createStubPoll, createStubYouTubeApi } from '../state/media-test-youtube.js';
import EditorPane from '#lib/editor/EditorPane.svelte';
import DocumentToolbar from './DocumentToolbar.svelte';
import MockEditorPane from './MockEditorPane.svelte';
import Workspace from './Workspace.svelte';
import WorkspaceWithAssistant from './WorkspaceWithAssistant.svelte';

const noHarper: HarperDiagnosticProvider = {
	lint: async () => [],
	dispose: async () => {}
};

async function renderWorkspace(
	controller: ReturnType<typeof createTestWorkbench>['controller'],
	harperProvider: HarperDiagnosticProvider = noHarper,
	assistant?: AssistantState
) {
	const props = { controller, editorComponent: MockEditorPane, harperProvider };
	// With an assistant, mount through the host that provides the real context,
	// the same door the app layout uses, rather than mocking the module.
	const view = assistant
		? await render(WorkspaceWithAssistant, { assistant, ...props })
		: await render(Workspace, props);
	await screen.findByRole('tab', { name: /Review/ });
	return view;
}

describe('Workspace and toolbar', () => {
	beforeEach(async () => {
		await page.viewport(800, 600);
	});
	afterEach(async () => {
		await cleanup();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});

	// The live region is `sr-only`, so a refusal that only announced left the
	// screen exactly as it was and read as a key that does nothing.
	test('shows a refusing shortcut as a toast as well as announcing it', async () => {
		await page.viewport(1200, 800);
		// Under no header there is neither a passage nor a section to ask about.
		const { controller, feedback } = createTestWorkbench({
			text: 'A clean line',
			selection: { anchor: 0, head: 0 }
		});
		await render(Workspace, { controller, editorComponent: EditorPane, harperProvider: noHarper });
		const editor = page.getByRole('textbox', { name: 'Lyrics editor' });
		await expect.element(editor).toBeVisible();
		await waitFor(() => expect(controller.editor.toggleSearch).toBeTypeOf('function'));

		controller.editor.focus();
		await userEvent.keyboard('{Control>}{Alt>}p{/Alt}{/Control}');

		const refusal =
			'Put the caret in a section that has a header, or select its lyrics, before assigning performers.';
		await waitFor(() => expect(feedback.announcement).toBe(refusal));
		expect(feedback.toasts.map((toast) => toast.message)).toEqual([refusal]);
	});

	test('copies the exact canonical string and announces copy completion', async () => {
		const canonical = '[Chorus: A & B]\r\n<i>歌 é 🎤</i>';
		const writeText = vi.fn(async () => {});
		vi.stubGlobal('navigator', { clipboard: { writeText } });
		const { controller, feedback } = createTestWorkbench({ text: canonical });
		await render(DocumentToolbar, { controller });
		await render(LiveRegion, { feedback });

		await fireEvent.click(screen.getByRole('button', { name: 'Copy lyrics' }));
		expect(writeText).toHaveBeenCalledWith(canonical);
		await waitFor(() =>
			expect(screen.getByTestId('live-region').textContent).toContain(
				'Canonical Genius markup copied'
			)
		);
	});

	// The confirmation is the button itself: same slot, same tier, label
	// following the state, and it only says so when the clipboard took it.
	test('confirms a copy in the button, and stays silent when the clipboard refuses', async () => {
		const writeText = vi.fn(async () => {});
		vi.stubGlobal('navigator', { clipboard: { writeText } });
		const { controller } = createTestWorkbench({ text: '[Verse]\nLine' });
		await render(DocumentToolbar, { controller });

		await fireEvent.click(screen.getByRole('button', { name: 'Copy lyrics' }));
		await waitFor(() => expect(screen.getByRole('button', { name: 'Lyrics copied' })).toBeTruthy());

		writeText.mockRejectedValueOnce(new Error('denied'));
		await fireEvent.click(screen.getByRole('button', { name: 'Lyrics copied' }));
		await waitFor(() => expect(screen.getByRole('button', { name: 'Copy lyrics' })).toBeTruthy());
	});

	test('copies without interrupting with song metadata even when facts are available', async () => {
		const writeText = vi.fn(async () => {});
		vi.stubGlobal('navigator', { clipboard: { writeText } });
		const { controller } = createTestWorkbench({ text: '[Verse]\nLine' });
		const player: Partial<MediaPlayer> = {
			songDetails: { artist: 'Mul', title: 'Sensommer', label: 'Sony', isrc: 'NOA1234' }
		};
		const withSong: typeof controller = {
			...controller,
			media: { player } as MediaStore
		};
		await render(DocumentToolbar, { controller: withSong });
		await fireEvent.click(screen.getByRole('button', { name: 'Copy lyrics' }));
		await waitFor(() => expect(screen.getByRole('button', { name: 'Lyrics copied' })).toBeTruthy());
		expect(writeText).toHaveBeenCalledWith('[Verse]\nLine');
		expect(document.querySelector('dialog.copy-receipt')).toBeNull();
		expect(document.querySelector('dialog[open]')).toBeNull();
	});

	// The paste end of the work, and the empty document's other ways to begin,
	// are the start tray's (`DraftStart.svelte.test.ts`).
	test('holds copy in the contrast slot once the document has something in it', async () => {
		const { controller } = createTestWorkbench({ text: '[Verse]\nLine' });
		await render(DocumentToolbar, { controller });

		expect(screen.getByRole('button', { name: 'Copy lyrics' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Paste lyrics' })).toBeNull();
	});

	test('keeps document creation, navigation, language, and copy in the toolbar', async () => {
		const { controller } = createTestWorkbench();
		await render(DocumentToolbar, { controller });

		// Section insertion and performer assignment stay reachable through the
		// editor itself (ghost control and selection surface).
		expect(screen.getByRole('button', { name: "New 'scribe" })).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Copy lyrics' })).toBeTruthy();
		expect(screen.getByRole('button', { name: "Open saved 'scribes" })).toBeTruthy();
		// The left edge is the brand lockup now, and it returns to the marketing home.
		expect(screen.getByRole('link', { name: 'LyricLint home' })).toHaveAttribute('href', '/');
		expect(screen.queryByRole('button', { name: 'Open drafts menu' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Insert section' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Assign performer' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Undo document edit' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Redo document edit' })).toBeNull();
	});

	test('waits for the boot reveal before handing the wordmark into the toolbar', async () => {
		const { controller } = createTestWorkbench();
		const view = await render(DocumentToolbar, { controller, brandRevealed: false });
		const wordmark = document.querySelector('.app-wordmark') as HTMLElement;
		const title = screen.getByLabelText("'Scribe title");
		const awayLeft = title.getBoundingClientRect().left;

		expect(wordmark).toHaveAttribute('data-visible', 'false');
		// The lockup reserves nothing while it is away, so the draft's name starts
		// at the head of the toolbar rather than beside a hand of empty chrome.
		expect(wordmark.getBoundingClientRect().width).toBe(0);

		await view.rerender({ controller, brandRevealed: true });
		expect(screen.getByRole('img', { name: 'LyricLint' })).toBe(wordmark);
		expect(wordmark).toHaveAttribute('data-visible', 'true');

		// And the name is pushed along by the arriving word rather than sitting
		// still while it fills a slot that was already open.
		await Promise.all(wordmark.getAnimations().map((animation) => animation.finished));
		const width = wordmark.getBoundingClientRect().width;
		expect(width).toBeGreaterThan(0);
		expect(title.getBoundingClientRect().left).toBeCloseTo(awayLeft + width, 0);
	});

	test('replaces the selection with an unknown lyric marker in one undoable edit', async () => {
		const { controller, calls } = createTestWorkbench({
			text: '[Verse]\nI heard something',
			selection: { anchor: 15, head: 10 }
		});

		controller.insertUnknownMarker();

		expect(calls.dispatched).toEqual([
			{
				baseRevision: 4,
				edits: [{ from: 10, to: 15, insert: '[?]' }],
				selectionAfter: { anchor: 13, head: 13 }
			}
		]);
		expect(calls.focusCount).toBe(1);
	});

	// The drafts trigger is the draft name's own disclosure now, not a hamburger
	// at the far end of the command strip.
	test('the draft list names its Open action beside the title field', async () => {
		const { controller } = createTestWorkbench();
		await render(DocumentToolbar, { controller });

		const trigger = screen.getByRole('button', { name: "Open saved 'scribes" });
		const switcher = trigger.closest('.draft-switcher');
		expect(switcher).toBeTruthy();
		// One control: the field you rename in and the chevron that swaps the draft.
		expect(within(switcher as HTMLElement).getByLabelText("'Scribe title")).toBe(
			screen.getByLabelText("'Scribe title")
		);
		expect(trigger.textContent?.trim()).toBe('Open');
		expect(trigger.getAttribute('aria-expanded')).toBe('false');
		await userEvent.click(trigger);
		// `bind:open` rides the details element's `toggle` event, which lands a
		// frame after the click, so the expansion state settles asynchronously.
		await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('true'));
		expect(screen.getByText("Saved 'scribes")).toBeTruthy();
	});

	test('the plus button creates and opens a new draft', async () => {
		const { controller, repository } = createTestWorkbench();
		const initialDraftId = controller.draftId;
		await render(DocumentToolbar, { controller });

		await fireEvent.click(screen.getByRole('button', { name: "New 'scribe" }));

		await waitFor(() => expect(controller.draftId).not.toBe(initialDraftId));
		expect(controller.title).toBe('Untitled transcription');
		// Nothing is stored for it while it is empty, so the list still holds only
		// the draft that has something in it.
		expect((await repository.list()).map(({ id }) => id)).toEqual([initialDraftId]);
	});

	test('reads brand, draft name, the new-draft plus, then the format across the identity strip', async () => {
		const { controller } = createTestWorkbench();
		controller.setMusixmatchToolsEnabled(true);
		await render(DocumentToolbar, { controller });

		const identity = document.querySelector('.document-toolbar__identity');
		expect(identity).toBeTruthy();
		expect([...identity!.children].filter((child) => child.tagName !== 'LABEL')).toEqual([
			screen.getByRole('link', { name: 'LyricLint home' }),
			// The name is a control now (the field and its drafts disclosure) so
			// the middle of the strip is the switcher rather than a bare input.
			screen.getByLabelText("'Scribe title").closest('.draft-switcher'),
			// Creation sits with the draft it creates, in the slot the save glyph
			// used to hold; the save readout trails it, silent unless it fails.
			screen.getByRole('button', { name: "New 'scribe" }),
			// The fixed format is what this draft is, so it reads with its name.
			document.querySelector('.profile-picker--fixed'),
			screen.getByRole('img', { name: /^Autosave status/ })
		]);
	});

	test('returns the keyboard to the lyrics when Enter commits a title', async () => {
		await page.viewport(1280, 800);
		const { controller, calls } = createTestWorkbench({ text: '[Verse]\nA line' });
		await render(DocumentToolbar, { controller });

		const title = screen.getByLabelText("'Scribe title") as HTMLInputElement;
		await userEvent.fill(title, 'Night drive');
		await userEvent.keyboard('{Enter}');

		await waitFor(() => expect(controller.title).toBe('Night drive'));
		expect(calls.focusCount).toBe(1);
	});

	test('selects the whole default title on click without overriding a named draft caret', async () => {
		const { controller } = createTestWorkbench();
		await controller.setTitle('Untitled transcription');
		await render(DocumentToolbar, { controller });

		const title = screen.getByLabelText("'Scribe title") as HTMLInputElement;
		await fireEvent.click(title);
		expect(title.selectionStart).toBe(0);
		expect(title.selectionEnd).toBe('Untitled transcription'.length);

		await controller.setTitle('Test draft');
		await waitFor(() => expect(title.value).toBe('Test draft'));
		const select = vi.spyOn(title, 'select');
		await fireEvent.click(title);
		expect(select).not.toHaveBeenCalled();
	});

	test.each([1280, 1440])('keeps a long title clear of desktop commands at %ipx', async (width) => {
		await page.viewport(width, 900);
		const { controller } = createTestWorkbench({ text: '[Verse]\nA line to review' });
		controller.setMusixmatchToolsEnabled(true);
		await renderWorkspace(controller);
		const title = screen.getByLabelText("'Scribe title") as HTMLInputElement;
		const open = screen.getByRole('button', { name: "Open saved 'scribes" });
		const create = screen.getByRole('button', { name: "New 'scribe" });
		const genius = screen.getByRole('button', { name: 'Export to Musixmatch' });
		const copy = screen.getByRole('button', { name: 'Copy Genius' });
		const commandPosition = copy.getBoundingClientRect().toJSON();
		const longTitle =
			'A very long song title that should stay readable beside the document controls '.repeat(3);

		await userEvent.fill(title, longTitle);
		await userEvent.tab();
		await waitFor(() => expect(controller.title).toBe(longTitle.trim()));

		function expectSeparated() {
			const controls = [title, open, create, genius];
			for (let index = 1; index < controls.length; index++) {
				expect(controls[index - 1].getBoundingClientRect().right).toBeLessThanOrEqual(
					controls[index].getBoundingClientRect().left
				);
			}
			expect(copy.getBoundingClientRect().toJSON()).toEqual(commandPosition);
			expect(title.value).toBe(longTitle.trim());
		}
		await waitFor(expectSeparated);
		controller.setSaveStatus('failed');
		await waitFor(expectSeparated);
	});

	test('draws nothing while saving is going well, then spells the failure out', async () => {
		const { controller } = createTestWorkbench();
		await render(DocumentToolbar, { controller });

		const status = screen.getByRole('img', { name: /^Autosave status/ });
		// The healthy states draw nothing at all, no glyph and no words, but stay in
		// the accessible tree through the name and the tooltip.
		expect(status.textContent?.trim()).toBe('');
		expect(status.querySelector('svg')).toBeNull();
		expect(status.classList.contains('sr-only')).toBe(true);
		expect(status.getAttribute('title')).toBe("Local 'scribe");

		controller.setSaveStatus('saved');
		await waitFor(() => expect(status.getAttribute('title')).toContain('Saved locally'));
		expect(status.textContent?.trim()).toBe('');
		expect(status.classList.contains('sr-only')).toBe(true);

		// A failure is the one state that draws, and it must not be carried by red
		// alone, so it comes back with both its label and an alert glyph.
		controller.setSaveStatus('failed');
		await waitFor(() => expect(status.textContent).toContain('Save failed'));
		expect(status.classList.contains('failed')).toBe(true);
		expect(status.classList.contains('sr-only')).toBe(false);
		expect(status.querySelector('svg')).toBeTruthy();
	});

	test('leaves document commands in the command strip, with drafts and creation out of it', async () => {
		const { controller } = createTestWorkbench();
		controller.setMusixmatchToolsEnabled(true);
		await render(DocumentToolbar, { controller });

		const commands = document.querySelector('.document-toolbar__commands');
		expect(commands).toBeTruthy();
		const undo = screen.getByRole('button', { name: 'Undo' });
		const redo = screen.getByRole('button', { name: 'Redo' });
		const format = screen.getByRole('button', { name: 'Export to Musixmatch' });
		const language = screen.getByRole('button', { name: 'Document language: English' });
		// Comparing acts on the whole document, so its trigger belongs to this
		// strip, beside the contrast action whose press it is the review before.
		const compare = screen.getByRole('button', { name: 'Compare' });
		const copy = screen.getByRole('button', { name: 'Copy Genius' });
		expect([
			...commands!.querySelectorAll(
				':scope > button, .profile-picker > button, .document-toolbar__secondary-actions > button'
			)
		]).toEqual([undo, redo, language, compare, format, copy]);
		// Navigation between drafts left the strip for the draft's own name, and
		// creation followed it; neither acts on the document this strip commands.
		expect(commands!.contains(screen.getByRole('button', { name: "Open saved 'scribes" }))).toBe(
			false
		);
		expect(commands!.contains(screen.getByRole('button', { name: "New 'scribe" }))).toBe(false);
		expect(commands!.lastElementChild).toBe(copy);
		// Copy ends the tab order too, not just the visual row.
		const order = [...commands!.querySelectorAll('button, summary')];
		expect(order.indexOf(copy)).toBe(order.length - 1);
	});

	test('mutes a history command that would do nothing, and follows the snapshot', async () => {
		const { controller, calls } = createTestWorkbench();
		await render(DocumentToolbar, { controller });

		const undo = screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement;
		const redo = screen.getByRole('button', { name: 'Redo' }) as HTMLButtonElement;
		expect(undo.disabled).toBe(false);
		expect(redo.disabled).toBe(true);

		await fireEvent.click(undo);
		expect(calls.undoCount).toBe(1);

		// The editor is the only thing that knows what is left in the history, so
		// the muting is read off its snapshot rather than counted here.
		controller.onSnapshot({ ...controller.snapshot, canUndo: false, canRedo: true });
		await waitFor(() => expect(undo.disabled).toBe(true));
		expect(redo.disabled).toBe(false);

		await fireEvent.click(redo);
		expect(calls.redoCount).toBe(1);
	});

	test('reflects a late autosave failure instead of remaining on saving', async () => {
		const { controller } = createTestWorkbench();
		await render(DocumentToolbar, { controller });

		controller.setSaveStatus('saving');
		await waitFor(() =>
			expect(screen.getByRole('img', { name: /^Autosave status/ }).getAttribute('title')).toContain(
				'Saving'
			)
		);
		controller.setSaveStatus('failed');

		await waitFor(() =>
			expect(screen.getByRole('img', { name: /^Autosave status/ }).textContent).toContain(
				'Save failed'
			)
		);
	});

	test('spans the toolbar across both columns with the panel tabs beneath it', async () => {
		const { controller } = createTestWorkbench({ text: '[Verse]\nA lyric' });
		await renderWorkspace(controller);

		// The toolbar belongs to the window, not to the editor half of it, so it
		// is a child of the workspace grid rather than of the editor region.
		const workspace = screen.getByTestId('workspace');
		const toolbar = screen.getByRole('banner', { name: 'Document controls' });
		expect(toolbar.parentElement).toBe(workspace);
		expect(document.querySelector('.editor-region')?.contains(toolbar)).toBe(false);
		expect(getComputedStyle(toolbar).gridColumnStart).toBe('1');
		expect(getComputedStyle(toolbar).gridColumnEnd).toBe('-1');

		// The tab strip then hangs under it: in the row the two columns share, or,
		// once the columns have folded into one, in the row directly below the
		// editor's. Either way both halves are rows of the same viewport-height
		// grid and neither half scrolls the window. The test runner's own viewport
		// decides which shape is live. There is no third row and no status bar:
		// each column ends on its own controls.
		const stacked = window.matchMedia('(max-width: 68rem)').matches;
		const editorRegion = document.querySelector('.editor-region')!;
		const panel = document.querySelector('.right-panel')!;
		expect(getComputedStyle(editorRegion).gridRowStart).toBe('2');
		expect(getComputedStyle(panel).gridRowStart).toBe(stacked ? '4' : '2');
		expect(document.querySelector('.status-bar')).toBeNull();
		expect(getComputedStyle(workspace).display).toBe('grid');
		expect(panel.querySelector('.panel-tabs')).toBeTruthy();
	});

	test('continues the controller revision when the editor mounts', async () => {
		const { controller } = createTestWorkbench({ text: '“hello”', revision: 5 });
		await renderWorkspace(controller);

		await fireEvent.input(screen.getByRole('textbox', { name: 'Lyrics editor' }), {
			target: { value: '"hello”' }
		});

		await waitFor(() => expect(controller.snapshot.revision).toBe(6));
		expect(controller.snapshot.text).toBe('"hello”');
	});

	test('re-lints the current document immediately when its language changes', async () => {
		const { controller } = createTestWorkbench({ text: '[Verse]\nA lyric' });
		await renderWorkspace(controller);

		await waitFor(() =>
			expect(
				controller.snapshot.diagnostics.some(
					(diagnostic) => diagnostic.ruleId === 'section.header-language'
				)
			).toBe(false)
		);

		await fireEvent.click(screen.getByRole('button', { name: 'Document language: English' }));
		const dialog = screen.getByRole('dialog', { name: 'Document language' });
		await fireEvent.input(within(dialog).getByPlaceholderText('Search languages'), {
			target: { value: 'Norwegian' }
		});
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Norwegian' }));
		await waitFor(() => expect(controller.language).toBe('no'));
		await waitFor(() =>
			expect(
				controller.snapshot.diagnostics.some(
					(diagnostic) => diagnostic.ruleId === 'section.header-language'
				)
			).toBe(true)
		);

		await fireEvent.click(screen.getByRole('button', { name: 'Document language: Norwegian' }));
		await fireEvent.click(
			within(screen.getByRole('dialog', { name: 'Document language' })).getByRole('button', {
				name: 'English'
			})
		);
		await waitFor(() =>
			expect(
				controller.snapshot.diagnostics.some(
					(diagnostic) => diagnostic.ruleId === 'section.header-language'
				)
			).toBe(false)
		);
	});

	/*
	 * A link changes no text, so the editor emits no snapshot when the draft's
	 * links are re-seated onto it at boot, and the suppression that hides an
	 * answered `section.unlinked-repeat` runs on snapshots. It worked by accident
	 * while the only way to make a link was the card, which collapses the
	 * selection on the way out and emits one; a reload came back with the
	 * suggestion still on every linked section, and it went away on the first
	 * press in the document.
	 */
	test('hides a suggestion the draft has already answered, without waiting for a press', async () => {
		// Under 40 characters on purpose: past that the language detector schedules
		// a republish of its own 150ms later, which re-runs the suppression and
		// hides the bug this test is here to catch.
		const song = ['[Chorus]', 'Go', '', '[Verse]', 'Hey', '', '[Chorus 2]', 'Go'].join('\n');
		expect(song.length).toBeLessThan(40);
		const suggested = () =>
			controller.snapshot.diagnostics.some(
				(diagnostic) => diagnostic.ruleId === 'section.unlinked-repeat'
			);

		// Unlinked, the rule points at the repeat: without this the assertion
		// below would pass on a fixture that never produced the finding at all.
		let { controller } = createTestWorkbench({ text: song });
		await renderWorkspace(controller);
		await waitFor(() => expect(suggested()).toBe(true));
		await cleanup();

		// The draft's own links, re-seated onto the editor exactly as a reload
		// does it. Nothing else publishes a snapshot here, so the diagnostics
		// arriving at all is the hand-off having asked for them.
		({ controller } = createTestWorkbench({ text: song, sectionLinks: [{ lines: [1, 7] }] }));
		await renderWorkspace(controller);
		await waitFor(() => expect(controller.snapshot.diagnostics.length).toBeGreaterThan(0));
		expect(suggested()).toBe(false);
	});

	test('reuses diagnostics when only the editor selection changes', async () => {
		const { controller } = createTestWorkbench({ text: '[Verse]\nImma go' });
		const lint = vi.fn(async () => []);
		await renderWorkspace(controller, { lint, dispose: async () => {} });
		await waitFor(() => expect(lint).toHaveBeenCalledOnce());
		const editor = screen.getByRole('textbox', { name: 'Lyrics editor' }) as HTMLTextAreaElement;

		editor.setSelectionRange(2, 2);
		await fireEvent.select(editor);
		await waitFor(() => expect(controller.snapshot.selection.anchor).toBe(2));
		await new Promise((resolve) => setTimeout(resolve, 300));

		expect(lint).toHaveBeenCalledOnce();
	});

	test('merges revision-matched Harper findings after the native lint pass', async () => {
		const text = '[Verse]\nThis are wrong';
		const from = text.indexOf('are');
		const harperProvider: HarperDiagnosticProvider = {
			lint: vi.fn(async ({ revision }) => [
				{
					from,
					to: from + 3,
					ruleId: 'grammar.harper',
					severity: 'suggestion' as const,
					message: 'Use is here.',
					explanation: 'Grammar detected by Harper.',
					sourceIds: ['G-SECTIONS'],
					fixes: [
						{
							kind: 'preview' as const,
							label: 'Replace with is',
							edit: {
								baseRevision: revision,
								edits: [{ from, to: from + 3, insert: 'is' }]
							}
						}
					]
				}
			]),
			dispose: vi.fn(async () => {})
		};
		const { controller } = createTestWorkbench({ text });
		await renderWorkspace(controller, harperProvider);

		await waitFor(() => expect(harperProvider.lint).toHaveBeenCalledOnce());
		await waitFor(() =>
			expect(
				controller.snapshot.diagnostics.some(
					(diagnostic) =>
						diagnostic.ruleId === 'grammar.harper' && diagnostic.message === 'Use is here.'
				)
			).toBe(true)
		);
		expect(screen.getByText('Use is here.')).toBeTruthy();
	});

	// Rules: docs/subsystems/diagnostics.md (*A whole document that arrives from the keyboard is
	// shown at its leading finding, and the caret stays*).
	test('marks a snapshot while a check has yet to answer for its text', async () => {
		let answer: (findings: Diagnostic[]) => void = () => {};
		const harperProvider: HarperDiagnosticProvider = {
			lint: vi.fn(() => new Promise<Diagnostic[]>((resolve) => (answer = resolve))),
			dispose: vi.fn(async () => {})
		};
		const { controller } = createTestWorkbench({ text: '[Verse]\nA clean line' });
		await renderWorkspace(controller, harperProvider);

		// The catalog has answered and found nothing; grammar is still reading.
		await waitFor(() => expect(harperProvider.lint).toHaveBeenCalledOnce());
		expect(controller.snapshot.diagnostics).toEqual([]);
		expect(controller.snapshot.checksPending).toBe(true);

		answer([]);
		await waitFor(() => expect(controller.snapshot.checksPending).toBeUndefined());
		expect(controller.snapshot.diagnostics).toEqual([]);
	});

	test('keeps unaffected Harper findings in place while a keystroke is re-linted', async () => {
		const text = '[Verse]\nThis sentnce stays\nWalking home';
		let callCount = 0;
		const lint = vi.fn(({ text: requestText, revision }) => {
			callCount += 1;
			const from = requestText.indexOf('sentnce');
			const findings: Diagnostic[] = [
				{
					from,
					to: from + 7,
					ruleId: 'spelling.harper',
					severity: 'suggestion',
					message: 'Keep this typed-past finding.',
					explanation: 'Spelling detected by Harper.',
					sourceIds: ['G-SECTIONS'],
					fixes: [
						{
							kind: 'preview',
							label: 'Replace sentnce',
							edit: { baseRevision: revision, edits: [{ from, to: from + 7, insert: 'sentence' }] }
						}
					]
				}
			];
			// Every answer after the first never lands, so only the carry can show it.
			return callCount === 1 ? Promise.resolve(findings) : new Promise<Diagnostic[]>(() => {});
		});
		const { controller } = createTestWorkbench({ text });
		await renderWorkspace(controller, { lint, dispose: async () => {} });
		await waitFor(() => expect(screen.getByText('Keep this typed-past finding.')).toBeTruthy());

		const end = controller.snapshot.text.length;
		controller.editor.setSelection({ anchor: end, head: end });
		controller.editor.focus();
		await userEvent.keyboard('s');
		await waitFor(() => expect(controller.snapshot.text).toBe(`${text}s`));
		await waitFor(() => expect(lint).toHaveBeenCalledTimes(2));

		expect(screen.getByText('Keep this typed-past finding.')).toBeTruthy();
		expect(
			controller.snapshot.diagnostics.find(
				(diagnostic) => diagnostic.message === 'Keep this typed-past finding.'
			)?.fixes?.[0]?.edit.baseRevision
		).toBe(controller.snapshot.revision);
	});

	test('keeps Harper findings while the same text is re-linted for a new lint key', async () => {
		const text = '[Verse]\nThis sentnce stays\nWalking home';
		let callCount = 0;
		const lint = vi.fn(({ text: requestText }) => {
			callCount += 1;
			const from = requestText.indexOf('sentnce');
			const findings: Diagnostic[] = [
				{
					from,
					to: from + 7,
					ruleId: 'spelling.harper',
					severity: 'suggestion',
					message: 'Keep this re-linted finding.',
					explanation: 'Spelling detected by Harper.',
					sourceIds: ['G-SECTIONS']
				}
			];
			// Every answer after the first never lands, so only the carry can show it.
			return callCount === 1 ? Promise.resolve(findings) : new Promise<Diagnostic[]>(() => {});
		});
		const { controller } = createTestWorkbench({ text });
		await renderWorkspace(controller, { lint, dispose: async () => {} });
		await waitFor(() => expect(screen.getByText('Keep this re-linted finding.')).toBeTruthy());

		// Still English, so Harper runs again, but the lint key changed and the text did not:
		// the same path the language detector takes when it finishes loading.
		controller.setLanguage('en-GB');
		await waitFor(() => expect(lint).toHaveBeenCalledTimes(2));

		expect(screen.getByText('Keep this re-linted finding.')).toBeTruthy();
	});

	test('keeps unaffected Harper findings in place while a normal fix is re-linted', async () => {
		const text = '[Verse]\nok then song';
		let callCount = 0;
		let finishSecondLint: (() => void) | undefined;
		const lint = vi.fn(({ text: requestText, revision }) => {
			callCount += 1;
			const from = requestText.indexOf('song');
			const findings: Diagnostic[] = [
				{
					from,
					to: from + 4,
					ruleId: 'spelling.harper',
					severity: 'suggestion',
					message: 'Keep this Harper finding.',
					explanation: 'Spelling detected by Harper.',
					sourceIds: ['G-SECTIONS'],
					fixes: [
						{
							kind: 'preview',
							label: 'Replace song',
							edit: {
								baseRevision: revision,
								edits: [{ from, to: from + 4, insert: 'track' }]
							}
						}
					]
				}
			];
			if (callCount === 1) return Promise.resolve(findings);
			return new Promise<Diagnostic[]>((resolve) => {
				finishSecondLint = () => resolve(findings);
			});
		});
		const { controller } = createTestWorkbench({ text });
		await renderWorkspace(controller, { lint, dispose: async () => {} });

		await waitFor(() => expect(screen.getByText('Keep this Harper finding.')).toBeTruthy());
		await fireEvent.click(
			screen.getByRole('button', { name: 'Go to Use “Okay” instead of “ok”.' })
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Replace with Okay' }));
		await waitFor(() => expect(controller.snapshot.text).toBe('[Verse]\nOkay then song'));
		await waitFor(() => expect(lint).toHaveBeenCalledTimes(2));

		// The second worker result is deliberately still unresolved. The first
		// result remains visible at its rebased range instead of disappearing for
		// the debounce and worker round trip.
		expect(screen.getByText('Keep this Harper finding.')).toBeTruthy();
		const carried = controller.snapshot.diagnostics.find(
			(diagnostic) => diagnostic.message === 'Keep this Harper finding.'
		);
		expect(carried).toMatchObject({
			from: controller.snapshot.text.indexOf('song'),
			to: controller.snapshot.text.indexOf('song') + 4
		});
		expect(carried?.fixes?.[0]?.edit.baseRevision).toBe(controller.snapshot.revision);

		expect(finishSecondLint).toBeDefined();
		finishSecondLint?.();
		await waitFor(() =>
			expect(
				controller.snapshot.diagnostics.some(
					(diagnostic) => diagnostic.message === 'Keep this Harper finding.'
				)
			).toBe(true)
		);
	});

	test('shows and clears a language mismatch issue in the linter panel', async () => {
		const { controller } = createTestWorkbench({
			text: '[Verse]\nJe regarde la lumière du matin\nEt je sais que tu resteras avec moi ce soir'
		});
		await renderWorkspace(controller);

		const message = 'Lyrics appear to be French, but English is selected.';
		await waitFor(() =>
			expect(
				controller.snapshot.diagnostics.some(
					(diagnostic) => diagnostic.ruleId === 'language.selection-mismatch'
				)
			).toBe(true)
		);
		await waitFor(() => expect(screen.getByText(message)).toBeTruthy());

		const setLanguage = screen.getByRole('button', { name: 'Set language to French' });
		expect(setLanguage.classList.contains('button--contrast')).toBe(true);
		expect(screen.getByRole('button', { name: 'Ignore' })).toBeTruthy();
		await fireEvent.click(setLanguage);

		await waitFor(() => expect(controller.language).toBe('fr'));
		await waitFor(() => expect(screen.queryByText(message)).toBeNull());
		await waitFor(() =>
			expect(document.activeElement).toBe(
				screen.getByRole('button', {
					name: 'Go to “Verse” is not a header in the selected language, French.'
				})
			)
		);
	});

	test('offers the complete Genius language inventory in the selector', async () => {
		const { controller } = createTestWorkbench();
		await render(DocumentToolbar, { controller });

		await fireEvent.click(screen.getByRole('button', { name: 'Document language: English' }));
		const dialog = screen.getByRole('dialog', { name: 'Document language' });
		const options = dialog.querySelectorAll('.language-option');
		expect(options).toHaveLength(68);
		expect(within(dialog).getByText('Recent')).toBeTruthy();
		expect(within(dialog).getByText('All languages')).toBeTruthy();
		for (const language of [
			'Arabic',
			'German',
			'Spanish',
			'French',
			'Japanese',
			'Korean',
			'Norwegian',
			'Welsh'
		]) {
			expect(within(dialog).getByRole('button', { name: language })).toBeTruthy();
		}
	});

	test('filters languages and restores focus to the trigger when the dialog closes', async () => {
		const { controller } = createTestWorkbench();
		await render(DocumentToolbar, { controller });
		const trigger = screen.getByRole('button', { name: 'Document language: English' });

		await fireEvent.click(trigger);
		const dialog = screen.getByRole('dialog', { name: 'Document language' });
		const search = within(dialog).getByPlaceholderText('Search languages');
		await waitFor(() => expect(document.activeElement).toBe(search));

		await fireEvent.input(search, { target: { value: 'norw' } });
		expect(within(dialog).getByRole('button', { name: 'Norwegian' })).toBeTruthy();
		expect(within(dialog).queryByRole('button', { name: 'Spanish' })).toBeNull();
		expect(within(dialog).queryByText('Recent')).toBeNull();
		expect(within(dialog).queryByText('All languages')).toBeNull();

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
		expect(document.activeElement).toBe(trigger);
	});

	test('moves used languages to the top of the recent section without duplicates', async () => {
		const { controller } = createTestWorkbench({ recentLanguages: ['fr', 'no'] });
		await render(DocumentToolbar, { controller });

		await fireEvent.click(screen.getByRole('button', { name: 'Document language: English' }));
		let dialog = screen.getByRole('dialog', { name: 'Document language' });
		let options = within(dialog)
			.getAllByRole('button')
			.filter((button) => button.classList.contains('language-option'));
		expect(options.slice(0, 3).map((option) => option.getAttribute('aria-label'))).toEqual([
			'English',
			'French',
			'Norwegian'
		]);

		await fireEvent.click(within(dialog).getByRole('button', { name: 'French' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Document language: French' }));
		dialog = screen.getByRole('dialog', { name: 'Document language' });
		options = within(dialog)
			.getAllByRole('button')
			.filter((button) => button.classList.contains('language-option'));
		expect(options.slice(0, 3).map((option) => option.getAttribute('aria-label'))).toEqual([
			'French',
			'English',
			'Norwegian'
		]);
		expect(options.filter((option) => option.getAttribute('aria-label') === 'French')).toHaveLength(
			1
		);
	});

	test('puts the way out of the workbench in Preferences, not the toolbar', async () => {
		// The toolbar holds commands that act on the document; this acts on nothing,
		// so it lives in the tab about the application instead. Anyone already in the
		// app has found the product; what they occasionally need is a URL to hand
		// to someone else.
		const { controller } = createTestWorkbench();
		await renderWorkspace(controller);

		await fireEvent.click(screen.getByRole('tab', { name: 'Preferences' }));
		const pane = screen.getByRole('tabpanel', { name: 'Preferences' });
		const link = await within(pane).findByRole('link', { name: 'About LyricLint' });
		expect(link.getAttribute('href')).toBe('/');
		expect(link.closest('.document-toolbar')).toBeNull();
	});

	test('offers the caret commands in the action bar, with the keystrokes that run them', async () => {
		const { controller } = createTestWorkbench({
			text: '[Verse]\nI heard something',
			selection: { anchor: 15, head: 10 }
		});
		await renderWorkspace(controller);
		const dispatchAtomic = vi.spyOn(controller.editor, 'dispatchAtomic');

		const bar = screen.getByRole('group', { name: 'Document actions' });
		// Level with the panel's tab strip and inside the editor column, not the
		// toolbar.
		expect(bar.closest('.editor-region')).toBeTruthy();
		expect(bar.closest('.document-toolbar')).toBeNull();

		// The control is a glyph, and the whole label is its accessible name, which
		// is what keeps the trade this shape makes off the screen reader: a tooltip
		// is a thing only a pointer can produce, an accessible name is not.
		const unknown = screen.getByRole('button', { name: 'Unknown lyric [?]' });
		expect(unknown.closest('.editor-actions')).toBe(bar);
		expect(unknown.getAttribute('aria-keyshortcuts')).toContain('U');
		expect(unknown.textContent?.trim()).toBe('[?]');

		// Nothing is spelled out at rest: the labels and the keystrokes were 243px
		// of the document's own top row for two commands.
		expect(bar.querySelectorAll('kbd')).toHaveLength(0);
		expect(bar.textContent).not.toContain('Section header');
		expect(screen.queryByRole('button', { name: 'Ask LyricLint' })).toBeNull();

		await fireEvent.click(unknown);
		expect(dispatchAtomic).toHaveBeenCalledExactlyOnceWith({
			baseRevision: 4,
			edits: [{ from: 10, to: 15, insert: '[?]' }],
			selectionAfter: { anchor: 13, head: 13 }
		});
	});

	test('registers the assistant draft bridge for the workspace lifetime', async () => {
		// Keep this test on the bridge seam: an unavailable service hides the pane,
		// but the workspace still registers editor access with the shared store.
		vi.stubEnv('PUBLIC_ASSISTANT_ANSWERS_URL', '');
		let bridge: AssistantDraftBridge | undefined;
		const unregister = vi.fn();
		const registerDraftBridge = vi.fn((next: AssistantDraftBridge) => {
			bridge = next;
			return unregister;
		});
		const bridgeOnly: Partial<AssistantState> = { registerDraftBridge };
		const { controller, calls } = createTestWorkbench({ text: '[Verse]\nA lyric', revision: 7 });

		const workspace = await renderWorkspace(controller, noHarper, bridgeOnly as AssistantState);
		await waitFor(() => expect(registerDraftBridge).toHaveBeenCalledOnce());

		expect(bridge?.draftId()).toBe('draft-1');
		expect(bridge?.readText()).toBe('[Verse]\nA lyric');
		expect(bridge?.revision()).toBe(7);
		expect(bridge?.apply({ baseRevision: 6, edits: [{ from: 0, to: 0, insert: 'stale' }] })).toBe(
			false
		);
		expect(calls.dispatched).toEqual([]);
		expect(
			bridge?.preview({ baseRevision: 7, edits: [{ from: 8, to: 15, insert: 'Preview' }] })
		).toBe(false);
		expect(
			bridge?.apply({ baseRevision: 7, edits: [{ from: 8, to: 15, insert: 'New lyric' }] })
		).toBe(true);
		expect(controller.snapshot.text).toBe('[Verse]\nNew lyric');
		expect(controller.snapshot.revision).toBe(8);

		const editorHandle = controller.editor;
		const dispatchAtomicOnlyHere = vi.fn();
		editorHandle.dispatchAtomicOnlyHere = dispatchAtomicOnlyHere;
		const localEdit = {
			baseRevision: 8,
			edits: [{ from: 8, to: 11, insert: 'One' }]
		};
		expect(
			bridge?.apply(localEdit, {
				applyTo: 'this_section_only',
				range: { from: 8, to: 17 }
			})
		).toBe(true);
		expect(dispatchAtomicOnlyHere).toHaveBeenCalledWith(localEdit, { from: 8, to: 17 });

		// A hovered proposal selects its span, which is what moves the wash,
		// and then scrolls it into view, against the handle the editor has
		// published rather than the one the workspace started with. The reveal
		// comes last so the selection's own nudge cannot replace it, and neither
		// call focuses: the caret is a location here, not a place to type.
		const order: string[] = [];
		const revealed: TextRange[] = [];
		editorHandle.revealRange = (range) => {
			order.push('reveal');
			revealed.push(range);
		};
		const setSelection = vi.spyOn(editorHandle, 'setSelection').mockImplementation(() => {
			order.push('selection');
		});
		const focus = vi.spyOn(editorHandle, 'focus');
		bridge?.reveal({ from: 8, to: 15 });
		expect(setSelection).toHaveBeenCalledWith({ anchor: 8, head: 15 });
		expect(revealed).toEqual([{ from: 8, to: 15 }]);
		expect(order).toEqual(['selection', 'reveal']);
		expect(focus).not.toHaveBeenCalled();
		// And a span the live document no longer has is refused rather than
		// raised out of a pointer entering a card.
		editorHandle.revealRange = () => {
			throw new RangeError('out of range');
		};
		expect(() => bridge?.reveal({ from: 400, to: 500 })).not.toThrow();

		await workspace.unmount();
		expect(unregister).toHaveBeenCalledOnce();
	});

	test('maps assistant link actions from header lines onto editor choices', async () => {
		vi.stubEnv('PUBLIC_ASSISTANT_ANSWERS_URL', '');
		let bridge: AssistantDraftBridge | undefined;
		const bridgeOnly: Partial<AssistantState> = {
			registerDraftBridge(next: AssistantDraftBridge) {
				bridge = next;
				return () => {};
			}
		};
		const text = '[Chorus]\nA\n[Chorus]\nB\n[Chorus]\nC\n[Verse]\nD';
		const { controller } = createTestWorkbench({ text });
		await renderWorkspace(controller, noHarper, bridgeOnly as AssistantState);
		await waitFor(() => expect(bridge).toBeDefined());

		const editor = controller.editor;
		let links = [{ lines: [1, 3, 5] }];
		editor.getSectionLinks = () => links;
		editor.getLinkDifferences = () => [
			{ index: 0, wordings: [] },
			{ index: 1, wordings: [] }
		];
		const headerOffsets = controller.snapshot.parsed.sections.map(
			(section) => section.header!.from
		);
		const applyChoice = vi.fn((choice: Parameters<NonNullable<typeof editor.linkSections>>[0]) => {
			if (choice.headers.length > 1) {
				links = [{ lines: [1, 3, 5] }];
				return;
			}
			const line = headerOffsets.indexOf(choice.headers[0]!) * 2 + 1;
			links = links
				.map((group) => ({ lines: group.lines.filter((candidate) => candidate !== line) }))
				.filter((group) => group.lines.length >= 2);
		});
		editor.linkSections = applyChoice;

		expect(bridge!.sectionLinks()).toEqual([{ lines: [1, 3, 5] }]);
		expect(bridge!.linkableSections([1, 3])).toBe(true);
		expect(bridge!.linkableSections([1, 7])).toBe(false);
		expect(bridge!.linkSections([1, 3, 5])).toBe(true);
		expect(applyChoice).toHaveBeenLastCalledWith({
			headers: headerOffsets.slice(0, 3),
			keepDifferent: [true, true]
		});
		expect(applyChoice.mock.calls.at(-1)![0]).not.toHaveProperty('replaceFrom');

		applyChoice.mockClear();
		expect(bridge!.unlinkSection(3)).toBe(true);
		expect(applyChoice.mock.calls.map(([choice]) => choice)).toEqual([
			{ headers: [headerOffsets[0]] },
			{ headers: [headerOffsets[1]] }
		]);
		expect(links).toEqual([]);

		editor.linkSections = undefined;
		expect(bridge!.linkSections([1, 3])).toBe(false);
		expect(bridge!.unlinkSection(1)).toBe(false);
	});

	// It is a small toolbar floating at the top-right of the document, not a band
	// across the column. Drawn full width the row becomes the object and is then
	// mostly empty gutter with two words at one end, so the width is measured
	// rather than trusted to a rule: `width: 100%` or a lost `justify-self`
	// restores the band silently. The corner is the other half of it: the tray
	// rests the same inset from the sheet's top and right edges, so it reads as a
	// tool placed on the document rather than as a shape adrift on it.
	test('sizes the action bar to its contents and floats it inset from the top-right corner', async () => {
		const { controller } = createTestWorkbench({ text: '[Verse]\nA lyric' });
		await renderWorkspace(controller);

		const bar = screen.getByRole('group', { name: 'Document actions' });
		const barBox = bar.getBoundingClientRect();
		const regionBox = bar.closest('.editor-region')!.getBoundingClientRect();
		const inset = parseFloat(getComputedStyle(bar).right);

		expect(barBox.width).toBeGreaterThan(0);
		expect(barBox.width).toBeLessThan(regionBox.width * 0.75);
		expect(inset).toBeGreaterThan(0);
		expect(regionBox.right - barBox.right).toBeCloseTo(inset, 0);
		expect(barBox.top - regionBox.top).toBeCloseTo(inset, 0);
		expect(barBox.left).toBeGreaterThan(regionBox.left);
	});

	// `Mod-F` opens a whole find-and-replace panel and nothing on screen said so,
	// the same folklore the section-header shortcut was, which is what this tray
	// exists to end. It is the one command here that writes nothing, so it is the
	// one drawn as a pictogram: the other two show the mark they put in the
	// document, and this has no mark to show.
	test('opens find and replace from the tray', async () => {
		const { controller } = createTestWorkbench({ text: '[Verse]\nA lyric' });
		await renderWorkspace(controller);
		const toggleSearch = vi.fn();
		controller.editor.toggleSearch = toggleSearch;

		const find = screen.getByRole('button', { name: 'Find and replace' });
		expect(find.closest('.editor-actions')).toBeTruthy();
		expect(find.querySelector('svg')).toBeTruthy();
		expect(find.textContent?.trim()).toBe('');
		expect(find.getAttribute('aria-keyshortcuts')).toMatch(/\+F$/u);

		await fireEvent.click(find);
		expect(toggleSearch).toHaveBeenCalledOnce();

		// The bar runs *under* the tray, so the glyph sitting over its way out has to
		// be one: it is a toggle, and the state is reported by the editor rather than
		// assumed from the press; `Escape` and the bar's own control close it too.
		expect(find.getAttribute('aria-pressed')).toBe('false');
		controller.noteSearchOpen(true);
		await waitFor(() =>
			expect(
				screen.getByRole('button', { name: 'Find and replace' }).getAttribute('aria-pressed')
			).toBe('true')
		);
	});

	// What a control is, and the keystroke that does the same thing, arriving
	// together at the one moment either is being asked for. The keyboard opens it
	// the same way the pointer does, because a control reached by Tab has had its
	// name asked for just as plainly as one under a pointer.
	//
	// It is one box for the whole workbench, rendered by `ControlTooltip` rather
	// than by the surface, which is why it is queried off the document and not off
	// the tray.
	test('names the action and its keystroke on hover and on keyboard focus', async () => {
		const { controller } = createTestWorkbench({ text: '[Verse]\nA lyric' });
		await renderWorkspace(controller);
		// An earlier test leaves the real pointer on Open, which names its chord
		// on hover. Park it on the lyrics, so the only box here is the one this
		// test raises.
		await userEvent.hover(screen.getByTestId('editor-region'));
		await waitFor(() => expect(document.querySelector('.control-tooltip')).toBeNull());

		const unknown = screen.getByRole('button', { name: 'Unknown lyric [?]' });

		await fireEvent.pointerEnter(unknown);
		const tooltip = document.querySelector('.control-tooltip')!;
		expect(tooltip.textContent).toContain('Unknown lyric [?]');
		expect(tooltip.textContent).toMatch(/U$/u);
		// The same two facts are already the button's own name and shortcut, so the
		// box is drawn for the pointer and hidden from anything that cannot produce
		// one, because otherwise a screen reader hears both twice.
		expect(tooltip.getAttribute('aria-hidden')).toBe('true');

		await fireEvent.pointerLeave(unknown);
		expect(document.querySelector('.control-tooltip')).toBeNull();

		unknown.focus();
		await userEvent.keyboard('{Shift>}{Tab}{/Shift}{Tab}');
		expect(document.activeElement).toBe(unknown);
		expect(document.querySelector('.control-tooltip')?.textContent).toContain('Unknown lyric');

		// One box at a time, for the whole application: hover moving to another
		// control replaces it rather than adding a second.
		await fireEvent.pointerEnter(screen.getByRole('button', { name: 'Find and replace' }));
		expect(document.querySelectorAll('.control-tooltip')).toHaveLength(1);
		expect(document.querySelector('.control-tooltip')?.textContent).toContain('Find and replace');
	});

	// A band that appeared on the first keystroke would shove the editor down at
	// the moment somebody started typing, and someone looking at an empty
	// document is exactly the reader who has never met `[?]`.
	test('draws the action bar over an empty document', async () => {
		const { controller } = createTestWorkbench();
		await renderWorkspace(controller);

		const bar = screen.getByRole('group', { name: 'Document actions' });
		// Three editing commands and the icon-only workspace toggle.
		expect(within(bar).getAllByRole('button')).toHaveLength(4);
	});

	test('keeps the Preferences exit quiet', async () => {
		// A quiet app control keeps navigation semantics without a permanent underline
		// and with a real hit area; the muted color lives in the stylesheet.
		const { controller } = createTestWorkbench();
		await renderWorkspace(controller);

		await fireEvent.click(screen.getByRole('tab', { name: 'Preferences' }));
		const pane = screen.getByRole('tabpanel', { name: 'Preferences' });
		const link = await within(pane).findByRole('link', { name: 'About LyricLint' });
		expect(link.classList.contains('about-link')).toBe(true);
		const styles = getComputedStyle(link);
		expect(styles.textDecorationLine).toBe('none');
		expect(parseFloat(styles.minHeight)).toBeGreaterThan(0);
	});

	test('opens the one shared audio picker from the tray note', async () => {
		const player = createMediaPlayer({
			feedback: createFeedbackState(),
			createAudio: () => new StubAudio().asMediaElement(),
			createObjectUrl: () => 'blob:test',
			revokeObjectUrl: () => {},
			loadYouTubeApi: createStubYouTubeApi().load,
			scheduleYouTubePoll: createStubPoll().schedule
		});
		const { controller } = createTestWorkbench({
			media: { repository: createInMemoryMediaRepository([]), player }
		});
		const { container } = await renderWorkspace(controller);

		// The tray keeps the audio control in place across source changes.
		const bar = screen.getByRole('group', { name: 'Document actions' });
		expect(within(bar).getAllByRole('button')).toHaveLength(5);
		const note = within(bar).getByRole('button', { name: 'Add audio source' });
		expect(note.querySelector('svg')).toBeTruthy();
		expect(note.textContent?.trim()).toBe('');
		expect(note.getAttribute('aria-haspopup')).toBe('dialog');

		await fireEvent.click(note);

		// The dialog's name follows its trigger's label: a surface announced as
		// something narrower than what was pressed reads as the wrong dialog.
		expect(screen.getByRole('dialog', { name: 'Add audio source' }).hasAttribute('open')).toBe(
			true
		);
		expect(container.querySelectorAll('dialog.media-dialog')).toHaveLength(1);
	});

	test('keeps the audio opener and focus in place after attaching and detaching', async () => {
		const player = createMediaPlayer({
			feedback: createFeedbackState(),
			createAudio: () => new StubAudio().asMediaElement(),
			createObjectUrl: () => 'blob:test',
			revokeObjectUrl: () => {},
			loadYouTubeApi: createStubYouTubeApi().load,
			scheduleYouTubePoll: createStubPoll().schedule
		});
		const { controller } = createTestWorkbench({
			media: { repository: createInMemoryMediaRepository([]), player }
		});
		await renderWorkspace(controller);
		await new Promise((resolve) => setTimeout(resolve, 0));
		const media = controller.media!;
		vi.spyOn(media, 'attach').mockImplementation(async () => {
			await media.attachFile(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
			return true;
		});

		const add = screen.getByRole('button', { name: 'Add audio source' });
		const emptyGlyph = add.querySelector('svg')?.innerHTML;
		await userEvent.click(add);
		await userEvent.click(await screen.findByRole('button', { name: 'Choose a file…' }));
		await waitFor(() => {
			expect(add.isConnected).toBe(true);
			expect(add.getAttribute('aria-label')).toBe('Change audio source');
			expect(add.querySelector('svg')?.innerHTML).not.toBe(emptyGlyph);
			expect(document.activeElement).toBe(add);
		});

		await userEvent.click(add);
		await userEvent.click(await screen.findByRole('button', { name: 'Detach track.mp3' }));
		await waitFor(() => {
			expect(add.isConnected).toBe(true);
			expect(add.getAttribute('aria-label')).toBe('Add audio source');
			expect(add.querySelector('svg')?.innerHTML).toBe(emptyGlyph);
			expect(document.activeElement).toBe(add);
		});
	});

	test('offers the audio entry exactly once per state', async () => {
		const player = createMediaPlayer({
			feedback: createFeedbackState(),
			createAudio: () => new StubAudio().asMediaElement(),
			createObjectUrl: () => 'blob:test',
			revokeObjectUrl: () => {},
			loadYouTubeApi: createStubYouTubeApi().load,
			scheduleYouTubePoll: createStubPoll().schedule
		});
		const repository = createInMemoryMediaRepository([]);
		const recovery = Promise.withResolvers<void>();
		const get = repository.get.bind(repository);
		repository.get = async (id) => {
			await recovery.promise;
			return get(id);
		};
		const { controller } = createTestWorkbench({ media: { repository, player } });
		await renderWorkspace(controller);
		expect(screen.queryByRole('button', { name: 'Add audio source' })).toBeNull();
		recovery.resolve();
		await screen.findByRole('button', { name: 'Add audio source' });

		// The tray holds the only way in; the Song tab names no second one.
		await fireEvent.click(screen.getByRole('tab', { name: 'Song' }));
		const songPane = screen.getByRole('tabpanel', { name: 'Song' });
		await within(songPane).findByRole('heading', { name: 'Song details' });
		expect(within(songPane).queryByRole('button', { name: /audio source/iu })).toBeNull();
		expect(
			within(screen.getByRole('group', { name: 'Document actions' })).getByRole('button', {
				name: 'Add audio source'
			})
		).toBeTruthy();

		// The same tray button stays in place after an attachment.
		await new Promise((resolve) => setTimeout(resolve, 0));
		await controller.media!.attachFile(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		await waitFor(() =>
			expect(screen.queryByRole('button', { name: 'Add audio source' })).toBeNull()
		);
		expect(
			within(screen.getByRole('group', { name: 'Document actions' })).getByRole('button', {
				name: 'Change audio source'
			})
		).toBeTruthy();
		expect(screen.getAllByRole('button', { name: 'Change audio source' })).toHaveLength(1);
	});

	// The strip's own control is the only way in, so it has to be findable: a
	// bordered command among the row's quiet glyphs and readouts, not another
	// muted word beside the track's name.
	test('draws the sync control as a command and starts a run from the top of the song', async () => {
		const audio = new StubAudio();
		const feedback = createFeedbackState();
		const player = createMediaPlayer({
			feedback,
			createAudio: () => audio.asMediaElement(),
			createObjectUrl: () => 'blob:test',
			revokeObjectUrl: () => {},
			loadYouTubeApi: createStubYouTubeApi().load,
			scheduleYouTubePoll: createStubPoll().schedule
		});
		const { controller } = createTestWorkbench({
			media: { repository: createInMemoryMediaRepository([]), player }
		});
		// The controller opens the initial draft's media on construction, and that
		// call detaches whatever was loaded before it looks for a record. Attaching
		// inside that window would be undone by it.
		await new Promise((resolve) => setTimeout(resolve, 0));
		await controller.media!.attachFile(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		audio.setDuration(200);
		await renderWorkspace(controller);

		const sync = await screen.findByRole('button', { name: 'Sync lyrics' });
		expect(sync.classList.contains('button')).toBe(true);
		expect(getComputedStyle(sync).borderStyle).toBe('solid');

		player.seek(90);
		await fireEvent.click(sync);

		// One pass over the lyric against one pass of the audio: the editor puts the
		// caret at the top, so the shell rewinds the song to match it.
		expect(player.currentTime).toBe(0);
		expect(player.playing).toBe(true);
		expect(screen.getByRole('button', { name: 'Stop syncing' })).toBeTruthy();

		await fireEvent.click(screen.getByRole('button', { name: 'Stop syncing' }));
		expect(player.playing).toBe(false);
	});

	test('ends sync mode when a draft replaces the editor', async () => {
		const audio = new StubAudio();
		const player = createMediaPlayer({
			feedback: createFeedbackState(),
			createAudio: () => audio.asMediaElement(),
			createObjectUrl: () => 'blob:test',
			revokeObjectUrl: () => {},
			loadYouTubeApi: createStubYouTubeApi().load,
			scheduleYouTubePoll: createStubPoll().schedule
		});
		const { controller } = createTestWorkbench({
			media: { repository: createInMemoryMediaRepository([]), player }
		});
		await new Promise((resolve) => setTimeout(resolve, 0));
		await controller.media!.attachFile(new File([''], 'first.mp3', { type: 'audio/mpeg' }));
		audio.setDuration(200);
		await renderWorkspace(controller);

		await fireEvent.click(await screen.findByRole('button', { name: 'Sync lyrics' }));
		expect(screen.getByRole('button', { name: 'Stop syncing' })).toBeTruthy();

		const firstDraft = controller.draftId;
		await fireEvent.click(screen.getByRole('button', { name: "New 'scribe" }));
		await waitFor(() => expect(controller.draftId).not.toBe(firstDraft));
		await waitFor(() => expect(player.attached).toBe(false));

		await controller.media!.attachFile(new File([''], 'second.mp3', { type: 'audio/mpeg' }));
		audio.setDuration(200);

		expect(await screen.findByRole('button', { name: 'Sync lyrics' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Stop syncing' })).toBeNull();
	});

	test.each([320, 390, 736])('keeps every toolbar command on screen at %ipx', async (width) => {
		await page.viewport(width, 844);
		try {
			expect(window.matchMedia('(pointer: fine)').matches).toBe(true);
			const { controller } = createTestWorkbench({ text: '[Verse]\nA line to review' });
			controller.setMusixmatchToolsEnabled(true);
			await renderWorkspace(controller);
			const toolbar = screen.getByRole('banner', { name: 'Document controls' });
			await screen.findByRole('button', { name: 'Copy Genius' });
			const controls = toolbar.querySelectorAll<HTMLElement>('button, .draft-title, summary');
			for (const control of controls) {
				if (!control.checkVisibility()) continue;
				const box = control.getBoundingClientRect();
				expect(box.left, control.outerHTML).toBeGreaterThanOrEqual(0);
				expect(box.right, control.outerHTML).toBeLessThanOrEqual(width);
				expect(box.bottom).toBeLessThanOrEqual(toolbar.getBoundingClientRect().bottom);
			}
			expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth);
		} finally {
			await page.viewport(800, 600);
		}
	});

	test.each([800, 1100, 1440])(
		'expands writing space and returns to the same panel at %ipx',
		async (width) => {
			await page.viewport(width, 844);
			try {
				const { controller } = createTestWorkbench({ text: '[Verse]\ni dont want this.' });
				await renderWorkspace(controller);
				await waitFor(() => expect(controller.visibleDiagnostics.length).toBeGreaterThan(0));
				const editor = screen.getByTestId('editor-region');
				const before = editor.getBoundingClientRect();
				const toolbar = screen.getByRole('banner', { name: 'Document controls' });
				const toolbarHeight = toolbar.getBoundingClientRect().height;
				const extent = (rect: DOMRect) => (width < 1088 ? rect.height : rect.width);
				function sampleTransition(): DOMRect {
					const transition = screen
						.getByTestId('workspace')
						.getAnimations()
						.find(
							(animation) =>
								animation instanceof CSSTransition &&
								animation.transitionProperty.startsWith('grid-template-')
						);
					expect(transition).toBeDefined();
					transition!.pause();
					transition!.currentTime = Number(transition!.effect!.getTiming().duration) / 2;
					const bounds = editor.getBoundingClientRect();
					expect(bounds.left).toBe(before.left);
					transition!.finish();
					return bounds;
				}
				const tray = within(editor.closest<HTMLElement>('.editor-region')!).getByRole('group', {
					name: 'Document actions'
				});
				const expand = within(tray).getByRole('button', { name: 'Expand editor' });
				expect(within(toolbar).queryByRole('button', { name: 'Expand editor' })).toBeNull();
				expect(expand.textContent?.trim()).toBe('');
				expect(expand).toBe(tray.lastElementChild);
				await fireEvent.pointerEnter(expand);
				expect(document.querySelector('.control-tooltip')?.textContent?.trim()).toBe(
					'Expand editor'
				);
				await fireEvent.click(expand);
				const expanding = sampleTransition();
				await waitFor(() => expect(screen.queryByRole('tab', { name: /Review/ })).toBeNull());
				expect(screen.getByTestId('editor-region')).toBe(editor);
				const panel = document.getElementById('document-panel')!;
				expect(panel.inert).toBe(true);
				await waitFor(() => expect(getComputedStyle(panel).visibility).toBe('hidden'));
				const after = editor.getBoundingClientRect();
				expect(after.left).toBe(before.left);
				expect(extent(expanding)).toBeGreaterThan(extent(before));
				expect(extent(expanding)).toBeLessThan(extent(after));
				expect(Math.abs(toolbar.getBoundingClientRect().height - toolbarHeight)).toBeLessThan(1);
				expect(width < 1088 ? after.height : after.width).toBeGreaterThan(
					width < 1088 ? before.height : before.width
				);
				const panelBounds = panel.getBoundingClientRect();
				expect(width < 1088 ? panelBounds.height : panelBounds.width).toBe(0);
				const restore = within(tray).getByRole('button', { name: /Show tools/ });
				expect(restore).toBe(expand);
				expect(restore.textContent?.trim()).toBe('');
				expect(restore.getAttribute('aria-expanded')).toBe('false');
				await fireEvent.click(restore);
				const contracting = sampleTransition();
				expect(extent(contracting)).toBeGreaterThan(extent(before));
				expect(extent(contracting)).toBeLessThan(extent(after));
				await waitFor(() =>
					expect(document.activeElement).toBe(screen.getByRole('tab', { name: /Review/ }))
				);
				expect(panel.inert).toBe(false);
				await waitFor(() => {
					const restored = editor.getBoundingClientRect();
					expect(restored.left).toBe(before.left);
					expect(Math.abs(restored.width - before.width)).toBeLessThan(1);
					expect(Math.abs(restored.height - before.height)).toBeLessThan(1);
				});
				expect(screen.getByTestId('editor-region')).toBe(editor);
			} finally {
				await page.viewport(800, 600);
			}
		}
	);

	test('desktop selection language belongs to writing and leaves permanent commands anchored', async () => {
		const { controller } = createTestWorkbench({
			text: 'Héllo 🌙\nOther words',
			selection: { anchor: 0, head: 0 }
		});
		await render(Workspace, {
			controller,
			editorComponent: MockEditorPane,
			harperProvider: { lint: async () => [], dispose: async () => {} }
		});
		const section = await screen.findByRole('button', { name: 'Section header' });
		expect(screen.queryByRole('button', { name: /^Selection language:/ })).toBeNull();
		const before = section.getBoundingClientRect().toJSON();
		controller.onSnapshot({ ...controller.snapshot, selection: { anchor: 0, head: 8 } });
		const selection = await screen.findByRole('button', {
			name: 'Selection language: English'
		});
		expect(selection.closest('.editor-actions')).toBeTruthy();
		expect(selection.closest('.document-toolbar')).toBeNull();
		expect(screen.getAllByRole('button', { name: /^Selection language:/ })).toHaveLength(1);
		expect(section.getBoundingClientRect().toJSON()).toEqual(before);
	});
});
