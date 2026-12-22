import { describe, expect, test, vi } from 'vitest';
import { parseDocument } from '#lib/core/parser.js';
import { parseScribe, serializeScribe } from '#lib/scribe/format.js';
import { createTestWorkbench, performer } from '../test-utils.js';

function file(name: string, contents: string): File {
	return new File([contents], name);
}

describe('Workbench Scribe projects', () => {
	test('opens text files in their declared source profile and preserves exact literal syntax', async () => {
		const { controller, repository } = createTestWorkbench({ text: '[Verse]\nCurrent work' });
		const source = '[Literal]\r\nA [moon](123)';
		expect(await controller.importLyrics(file('Moon.txt', source), 'musixmatch')).toBe(true);
		expect(await repository.get('generated-1')).toMatchObject({
			title: 'Moon',
			text: '[Literal]\nA [moon](123)',
			originalText: source,
			conversion: { profile: 'musixmatch', model: { sections: [], wrappers: [] } }
		});
		expect(controller.profile).toBe('musixmatch');
		expect(await repository.get('draft-1')).toMatchObject({ text: '[Verse]\nCurrent work' });
	});

	test('refuses unsupported or oversized text files before changing drafts', async () => {
		const { controller, repository } = createTestWorkbench();
		const read = async () => {
			throw new Error('This file must not be read');
		};
		const huge = new File([], 'Huge.txt');
		Object.defineProperty(huge, 'size', { value: 4_000_001 });
		huge.text = read;
		expect(await controller.importLyrics(huge, 'genius')).toBe(false);
		expect(await controller.importLyrics(file('Song.json', '{}'), 'genius')).toBe(false);
		expect(controller.draftId).toBe('draft-1');
		expect(await repository.list()).toHaveLength(1);
	});

	test('exports the current editable project as .lls rather than only its lyrics', async () => {
		const exportLog: Array<{ text: string; filename: string }> = [];
		const alice = performer('alice', 'Alice', 0);
		const { controller, calls } = createTestWorkbench({
			text: '[Chorus: Alice]\nLine\n\n[Chorus: Alice]\nLine',
			performers: [alice],
			sectionLinks: [{ lines: [1, 4] }],
			exportLog
		});
		calls.lineAnchors = [{ line: 2, time: 4.25 }];
		controller.onLineAnchorsChanged();

		controller.setGeniusUrl('https://genius.com/Artist-song-lyrics');
		await controller.exportScribe();

		expect(exportLog).toHaveLength(1);
		expect(exportLog[0]?.filename).toBe('Test draft.lls');
		expect(parseScribe(exportLog[0]!.text)).toMatchObject({
			document: {
				title: 'Test draft',
				geniusUrl: 'https://genius.com/Artist-song-lyrics',
				language: 'en',
				lyrics: '[Chorus: Alice]\nLine\n\n[Chorus: Alice]\nLine'
			},
			performers: [alice],
			sectionLinks: [{ lines: [1, 4] }],
			lineAnchors: [{ line: 2, time: 4.25 }]
		});
	});

	test('imports a validated project as a new local draft and opens it', async () => {
		const { controller, repository } = createTestWorkbench({ text: '[Verse]\nCurrent work' });
		const source = serializeScribe({
			title: 'Imported song',
			geniusUrl: 'https://genius.com/Artist-imported-song-lyrics',
			language: 'no',
			lyrics: '[Refreng]\nImportert',
			selection: { anchor: 0, head: 10 },
			performers: [],
			sectionLinks: [],
			lineAnchors: [{ line: 2, time: 8 }],
			ignoredDiagnostics: []
		});

		expect(await controller.importScribe(file('Imported song.lls', source))).toBe(true);
		expect(controller.draftId).toBe('generated-1');
		expect(controller.title).toBe('Imported song');
		expect(controller.language).toBe('no');
		expect(controller.snapshot.text).toBe('[Refreng]\nImportert');
		expect(await repository.get('draft-1')).toMatchObject({ text: '[Verse]\nCurrent work' });
		expect(await repository.get('generated-1')).toMatchObject({
			title: 'Imported song',
			geniusUrl: 'https://genius.com/Artist-imported-song-lyrics',
			lineAnchors: [{ line: 2, time: 8 }]
		});
	});

	test('rejects renamed or malformed files before changing the active draft', async () => {
		const { controller, repository, feedback } = createTestWorkbench({
			text: '[Verse]\nKeep this'
		});
		const originalId = controller.draftId;

		expect(await controller.importScribe(file('not-a-scribe.json', '{}'))).toBe(false);
		expect(await controller.importScribe(file('broken.lls', '{'))).toBe(false);

		expect(controller.draftId).toBe(originalId);
		expect(controller.snapshot.text).toBe('[Verse]\nKeep this');
		expect(await repository.list()).toHaveLength(1);
		expect(feedback.toasts.at(-1)?.message).toBe('This file is not valid JSON.');
	});

	const importable = serializeScribe({
		title: 'Imported song',
		language: 'en',
		lyrics: '[Verse]\nImported',
		performers: [],
		sectionLinks: [],
		lineAnchors: [],
		ignoredDiagnostics: []
	});

	test('refuses before writing anything when the open draft cannot be saved', async () => {
		const { controller, repository, feedback } = createTestWorkbench({ text: '[Verse]\nSaved' });
		repository.save = () => Promise.reject(new Error('QuotaExceededError'));
		const edited = '[Verse]\nUnsaved words';
		controller.onSnapshot({
			...controller.snapshot,
			revision: 5,
			text: edited,
			parsed: parseDocument(edited)
		});

		expect(await controller.importScribe(file('Imported song.lls', importable))).toBe(false);

		expect(controller.draftId).toBe('draft-1');
		expect(controller.snapshot.text).toBe(edited);
		expect(await repository.list()).toHaveLength(1);
		const refusal = "The open 'scribe could not be saved, so nothing new was opened.";
		expect(feedback.announcement).toBe(refusal);
		expect(feedback.toasts.at(-1)?.message).toBe(refusal);
	});

	test('reports an import only when the imported draft actually opened', async () => {
		const { controller, repository, feedback } = createTestWorkbench({ text: '[Verse]\nSaved' });
		repository.setCurrent = () => Promise.reject(new Error('The database connection closed.'));

		expect(await controller.importScribe(file('Imported song.lls', importable))).toBe(false);

		expect(controller.draftId).toBe('draft-1');
		expect(feedback.announcement).not.toBe('Imported Imported song.');
		expect(feedback.toasts.at(-1)?.message).toBe("That 'scribe could not be opened.");
	});
});

describe('LRC files', () => {
	const source =
		'[ti:Paper Lanterns]\r\n[ar:Mira]\r\n[00:12.00]On the water\r\nUntimed\r\n[00:16.40]A light\r\n';

	test('open as a new draft with their times, title and untouched original, beside the open work', async () => {
		const { controller, repository } = createTestWorkbench({ text: '[Verse]\nCurrent work' });
		expect(await controller.importLyrics(file('download (3).LRC', source), 'genius')).toBe(true);
		const imported = await repository.get('generated-1');
		expect(imported).toMatchObject({
			title: 'Paper Lanterns',
			text: 'On the water\nUntimed\nA light',
			originalText: source
		});
		expect(imported?.conversion?.model.lines.map((line) => line.time)).toEqual([
			12,
			undefined,
			16.4
		]);
		expect(await repository.get('draft-1')).toMatchObject({ text: '[Verse]\nCurrent work' });
		expect(controller.feedback.announcement).toContain('2 of 3 lines have a time.');
		expect(controller.feedback.announcement).toContain('Left out: artist.');
	});

	test('say what they hold before they are opened, and refuse one with no lyrics', async () => {
		const { controller, repository } = createTestWorkbench();
		expect((await controller.describeTimedLyrics(file('a.lrc', source)))?.[0]).toMatch(
			/^2 of 3 lines have a time/u
		);
		expect(await controller.describeTimedLyrics(file('b.lrc', '[ti:Nothing]'))).toBeUndefined();
		expect(await controller.importLyrics(file('b.lrc', '[ti:Nothing]'), 'genius')).toBe(false);
		expect(controller.feedback.announcement).toBe('This file has no lyrics in it.');
		expect(await repository.list()).toHaveLength(1);
	});

	test('dropped on a draft with lyrics open beside it and never touch it', async () => {
		const { controller, repository, calls } = createTestWorkbench({ text: 'Current work' });
		const seatTimedLyrics = vi.fn(() => ({ unseated: 0 }));
		controller.editor.seatTimedLyrics = seatTimedLyrics;
		expect(await controller.dropTimedLyrics(file('Song.lrc', source))).toBe(true);
		expect(seatTimedLyrics).not.toHaveBeenCalled();
		expect(calls.dispatched).toEqual([]);
		expect(await repository.get('draft-1')).toMatchObject({ text: 'Current work' });
		expect(controller.title).toBe('Paper Lanterns');
		expect(controller.feedback.toasts.at(-1)?.message).toMatch(/^Opened as a new 'scribe/u);
	});

	test('dropped on an empty draft fill it instead of leaving it for a new one', async () => {
		const { controller } = createTestWorkbench({ text: '' });
		const seatTimedLyrics = vi.fn(() => ({ unseated: 0 }));
		controller.editor.seatTimedLyrics = seatTimedLyrics;
		expect(await controller.dropTimedLyrics(file('Song.lrc', source))).toBe(true);
		expect(controller.draftId).toBe('draft-1');
		expect(seatTimedLyrics).toHaveBeenCalledWith(
			{ from: 0, to: 0 },
			expect.objectContaining({
				text: 'On the water\nUntimed\nA light',
				anchors: [
					{ line: 1, time: 12 },
					{ line: 3, time: 16.4 }
				]
			})
		);
		expect(controller.feedback.toasts.at(-1)?.actionLabel).toBe('Undo');
		expect(controller.feedback.announcement).toContain('Add the song');
	});

	test('do not ask for a song that was dropped with them', async () => {
		for (const text of ['', 'Current work']) {
			const { controller } = createTestWorkbench({ text });
			controller.editor.seatTimedLyrics = () => ({ unseated: 0 });
			await controller.dropTimedLyrics(file('Song.lrc', source), true);
			expect(controller.feedback.toasts.at(-1)?.message).toContain('2 of 3 lines');
			expect(controller.feedback.toasts.at(-1)?.message).not.toContain('Add the song');
		}
	});
});
