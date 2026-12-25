import { fireEvent, screen, waitFor } from '@testing-library/dom';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { createHarperDiagnosticProvider, createWorkerEngine } from '#lib/rules/harper.js';
import { createTestWorkbench } from '../test-utils.js';
import Workspace from './Workspace.svelte';
import MockEditorPane from './MockEditorPane.svelte';

const text = '[Verse]\nI has counted every streetlight';
afterEach(async () => {
	vi.useRealTimers();
	await cleanup();
});

for (const boundary of [
	'outer import',
	'inner initialization',
	'input before initialization settles'
] as const) {
	test(`resumes unchanged grammar after canceled navigation at ${boundary}`, async () => {
		const ready = Promise.withResolvers<void>();
		const started = Promise.withResolvers<void>();
		const construct = vi.fn(async () => {
			const [{ LocalLinter }, { binary }] = await Promise.all([
				import('harper.js'),
				import('harper.js/binary')
			]);
			return new LocalLinter({ binary });
		});
		const factory: typeof createHarperDiagnosticProvider = (_create, ownerSignal) =>
			createHarperDiagnosticProvider(
				async (signal) =>
					createWorkerEngine(signal, async (canceled) => {
						if (boundary !== 'outer import') {
							started.resolve();
							await ready.promise;
						}
						if (canceled()) return undefined;
						const engine = await construct();
						return () => engine;
					}),
				ownerSignal
			);
		const loadHarper = vi.fn(async () => {
			if (boundary === 'outer import') {
				started.resolve();
				await ready.promise;
			}
			return { createHarperDiagnosticProvider: factory };
		});
		const { controller } = createTestWorkbench({ text });
		controller.setLanguage('en');
		await render(Workspace, { controller, editorComponent: MockEditorPane, loadHarper });
		await started.promise;
		window.dispatchEvent(new Event('beforeunload'));
		if (boundary !== 'input before initialization settles') ready.resolve();
		await new Promise((resolve) => setTimeout(resolve, 400));
		// Completing the old import is not permission to start new resources.
		expect(construct).not.toHaveBeenCalled();
		expect(screen.queryByText('No issues found')).toBeNull();
		expect(controller.snapshot.diagnostics.some((d) => d.ruleId === 'grammar.harper')).toBe(false);
		const editor = await screen.findByRole('textbox', { name: 'Lyrics editor' });
		await fireEvent.pointerDown(editor);
		await fireEvent.select(editor);
		if (boundary === 'input before initialization settles') {
			await new Promise((resolve) => setTimeout(resolve, 350));
			ready.resolve();
		}
		await waitFor(
			() =>
				expect(controller.snapshot.diagnostics.some((d) => d.ruleId === 'grammar.harper')).toBe(
					true
				),
			{ timeout: 5000 }
		);
		expect(controller.snapshot.text).toBe(text);
		expect(screen.queryByText(/grammar checking is unavailable/i)).toBeNull();
	});
}

test('retains true empty coverage and the ready engine across a canceled departure', async () => {
	const { controller } = createTestWorkbench({ text: '[Verse]\nI have counted every streetlight' });
	controller.setLanguage('en');
	const native = await import('#lib/rules/engine.js');
	const detectorPublished = Promise.withResolvers<void>();
	const runRules = vi.fn<typeof native.runRules>((...args) => {
		const result = native.runRules(...args);
		if (runRules.mock.calls.length === 2) detectorPublished.resolve();
		return result;
	});
	const createEngine = vi.fn(createWorkerEngine);
	const provider = createHarperDiagnosticProvider(createEngine);
	const lint = vi.spyOn(provider, 'lint');
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	const view = await render(Workspace, {
		controller,
		editorComponent: MockEditorPane,
		harperProvider: provider,
		loadNativeRules: async () => ({ runRules })
	});
	// The 40-character fixture starts the detector at 150ms. Its completion
	// republishes native rules and invalidates any earlier grammar request.
	await vi.advanceTimersByTimeAsync(150);
	await detectorPublished.promise;
	await vi.advanceTimersByTimeAsync(250);
	vi.useRealTimers();
	await screen.findByText('No issues found', {}, { timeout: 15000 });
	expect(await lint.mock.results[0]?.value).toEqual([]);
	expect(lint).toHaveBeenCalledOnce();
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	window.dispatchEvent(new Event('beforeunload'));
	await fireEvent.keyDown(window, { key: 'Shift' });
	await vi.advanceTimersByTimeAsync(350);
	vi.useRealTimers();
	expect(screen.getByText('No issues found')).toBeTruthy();
	expect(lint).toHaveBeenCalledOnce();
	expect(createEngine).toHaveBeenCalledOnce();
	await fireEvent.input(screen.getByRole('textbox', { name: 'Lyrics editor' }), {
		target: { value: text }
	});
	await waitFor(() =>
		expect(controller.snapshot.diagnostics.some((d) => d.ruleId === 'grammar.harper')).toBe(true)
	);
	expect(lint).toHaveBeenCalledTimes(2);
	expect(createEngine).toHaveBeenCalledOnce();
	await view.unmount();
});

/** A workspace whose Harper import and engine are counted, with nothing real behind them. */
function countedHarper(createEngine: () => Promise<never>) {
	const engine = vi.fn(createEngine);
	const loadHarper = vi.fn(async () => ({
		createHarperDiagnosticProvider: (
			...[, ownerSignal]: Parameters<typeof createHarperDiagnosticProvider>
		) => createHarperDiagnosticProvider(engine, ownerSignal)
	}));
	return { engine, loadHarper };
}

test('starts loading the engine when a lint is scheduled, before its debounce ends', async () => {
	const native = await import('#lib/rules/engine.js');
	const { controller } = createTestWorkbench({ text: '[Verse]\nshort line' });
	controller.setLanguage('en');
	const { engine, loadHarper } = countedHarper(() => new Promise<never>(() => {}));
	// The debounce never ends here, so only the schedule itself can load anything.
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	await render(Workspace, {
		controller,
		editorComponent: MockEditorPane,
		loadHarper,
		loadNativeRules: async () => native
	});
	await vi.waitFor(() => expect(engine).toHaveBeenCalledOnce());
	expect(loadHarper).toHaveBeenCalledOnce();
});

test.each([
	['another language', 'fr', '[Couplet]\nDes mots en français', true],
	['an empty document', 'en', '', true],
	['grammar checking turned off', 'en', '[Verse]\nshort line', false]
])('never loads Harper for %s', async (_name, language, text, enabled) => {
	const { controller } = createTestWorkbench({ text });
	controller.setLanguage(language);
	if (!enabled) controller.setGrammarCheckEnabled(false);
	const { engine, loadHarper } = countedHarper(() => new Promise<never>(() => {}));
	await render(Workspace, { controller, editorComponent: MockEditorPane, loadHarper });
	await new Promise((resolve) => setTimeout(resolve, 600));
	expect(loadHarper).not.toHaveBeenCalled();
	expect(engine).not.toHaveBeenCalled();
});

test('a failed early load is reported once, by the lint that needed it', async () => {
	const error = vi.spyOn(console, 'error').mockImplementation(() => {});
	const unhandled = vi.fn((event: PromiseRejectionEvent) => event.preventDefault());
	window.addEventListener('unhandledrejection', unhandled);
	try {
		const { controller } = createTestWorkbench({ text: '[Verse]\nshort line' });
		controller.setLanguage('en');
		const { engine, loadHarper } = countedHarper(async () => {
			throw new Error('connection lost');
		});
		await render(Workspace, { controller, editorComponent: MockEditorPane, loadHarper });
		await waitFor(() =>
			expect(error).toHaveBeenCalledWith(
				'Harper grammar checking is unavailable.',
				expect.objectContaining({ message: 'connection lost' })
			)
		);
		expect(controller.snapshot.checksPending).toBeUndefined();
		expect(error).toHaveBeenCalledOnce();
		expect(engine).toHaveBeenCalledOnce();
		expect(unhandled).not.toHaveBeenCalled();
	} finally {
		window.removeEventListener('unhandledrejection', unhandled);
		error.mockRestore();
	}
});
