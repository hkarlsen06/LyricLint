import { conversionFixture } from '#lib/conversion/test-fixture.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { DraftRecord } from '#lib/core/types.js';
import { destroyEditors, mountWorkbench } from './test-editors.js';

afterEach(destroyEditors);

describe('roster toast and editor history', () => {
	it.each([
		{ mode: 'roster', rich: false },
		{ mode: 'header', rich: false },
		{ mode: 'roster', rich: true },
		{ mode: 'header', rich: true }
	])(
		'keeps source and roster atomic through $mode rename, undo and redo (rich=$rich)',
		({ mode, rich }) => {
			const text =
				'[Verse: Mira & <i>Noor</i>]\nMira carries the light\n<i>Noor answers</i>\n\n[Chorus: Mira & Noor]\nBoth hold the line';
			const initial: DraftRecord = {
				id: 'legacy',
				title: 'Legacy',
				text,
				language: 'en',
				performers: [],
				createdAt: '2026-11-05T00:00:00.000Z',
				updatedAt: '2026-11-05T00:00:00.000Z',
				ruleSetVersion: 'test'
			};
			const { editor, controller, refresh } = mountWorkbench(initial);
			const noor = controller.performers.find((record) => record.displayName === 'Noor')!;
			expect(noor).toBeDefined();
			refresh();
			if (rich) {
				expect(
					controller.applyConversionAction({ kind: 'setContentKind', contentKind: 'original' })
				).toBe(true);
				refresh();
			}
			const voices = editor.handle.getSnapshot().conversion?.model.voices.map((voice) => ({
				id: voice.id,
				performerIds: voice.performerIds
			}));
			if (mode === 'roster') controller.renamePerformer(noor.id, 'Nora');
			else {
				const from = text.indexOf('Noor');
				editor.view.dispatch({ selection: { anchor: from, head: from + 4 } });
				for (const [index, letter] of [...'Nora'].entries()) {
					editor.view.dispatch({
						changes: {
							from: from + index,
							to: index === 0 ? from + 4 : from + index,
							insert: letter
						},
						selection: { anchor: from + index + 1 },
						userEvent: 'input.type'
					});
					refresh();
				}
			}
			refresh();
			const renamed = text
				.replace('<i>Noor</i>', '<i>Nora</i>')
				.replace('Mira & Noor]', 'Mira & Nora]');
			expect(editor.handle.getSnapshot().text).toBe(renamed);
			controller.addPerformer('Independent');
			refresh();
			editor.handle.undo();
			refresh();
			expect(editor.handle.getSnapshot().text).toBe(text);
			expect(controller.performers.find((record) => record.id === noor.id)).toEqual(noor);
			expect(controller.performers.map((record) => record.displayName)).toContain('Independent');
			editor.handle.redo();
			refresh();
			expect(editor.handle.getSnapshot().text).toBe(renamed);
			expect(controller.performers.find((record) => record.id === noor.id)?.displayName).toBe(
				'Nora'
			);
			expect(controller.performers.find((record) => record.id === noor.id)?.aliases).toContain(
				'Noor'
			);
			expect(Boolean(editor.handle.getSnapshot().conversion)).toBe(rich);
			expect(
				editor.handle.getSnapshot().conversion?.model.voices.map((voice) => ({
					id: voice.id,
					performerIds: voice.performerIds
				}))
			).toEqual(voices);
			expect(controller.getExport()).toBe(
				'Mira carries the light\nNoor answers\n\nBoth hold the line'
			);
			expect(editor.handle.getSnapshot().text).toBe(renamed);
			expect(controller.performers.filter((record) => record.displayName === 'Nora')).toHaveLength(
				1
			);
		}
	);
	it.each(['undone', 'cleared'])(
		'cannot resurrect an orphaned performer after an assignment is %s',
		(operation) => {
			const initial: DraftRecord = {
				id: 'song',
				title: 'Song',
				text: 'Moon',
				conversion: conversionFixture('[Verse]\nMoon'),
				language: 'en',
				performers: [],
				createdAt: '2026-11-05T00:00:00.000Z',
				updatedAt: '2026-11-05T00:00:00.000Z',
				ruleSetVersion: 'test'
			};
			const { editor, controller, refresh } = mountWorkbench(initial);
			controller.addPerformer('Mira');
			const added = controller.feedback.toasts.at(-1)!.id;
			refresh();
			const before = editor.handle.getSnapshot();
			expect(
				editor.handle.dispatchConversionAction!(
					{
						kind: 'assignVoice',
						sectionId: before.conversion!.model.sections[0]!.id,
						range: { from: 0, to: 4 },
						performerIds: [controller.performers[0]!.id]
					},
					before.revision
				)
			).toEqual({ ok: true });
			if (operation === 'undone') editor.handle.undo();
			else {
				const assigned = editor.handle.getSnapshot();
				expect(
					editor.handle.dispatchConversionAction!({ kind: 'clearDocument' }, assigned.revision)
				).toEqual({ ok: true });
			}
			controller.feedback.runToastAction(added);
			refresh();
			expect(controller.performers).toEqual([]);
			const assertOwned = () => {
				const rosterIds = new Set(controller.performers.map((record) => record.id));
				for (const voice of editor.handle.getSnapshot().conversion!.model.voices)
					for (const id of voice.performerIds) expect(rosterIds.has(id)).toBe(true);
			};
			editor.handle.redo();
			assertOwned();
			expect(editor.handle.getSnapshot().conversion!.model.voices).toEqual([]);
			editor.handle.undo();
			refresh();
			expect(controller.performers[0]?.displayName).toBe('Mira');
			assertOwned();
			if (operation === 'cleared') {
				editor.handle.undo();
				assertOwned();
				expect(editor.handle.getSnapshot().conversion!.model.voices).toHaveLength(1);
			}
			editor.handle.redo();
			assertOwned();
		}
	);
});
