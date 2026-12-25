import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLyricEditor, type LyricEditorInstance } from './create-editor.js';

const chorus = '[Chorus]\nWe follow the moon\nStay beside me';
const genius = `${chorus}\n\n[Verse]\nWe follow the road\n\n${chorus}`;
const editors: LyricEditorInstance[] = [];
afterEach(() => {
	for (const editor of editors.splice(0)) {
		const host = editor.view.dom.parentElement;
		editor.destroy();
		host?.remove();
	}
});

/** Two linked choruses around a verse nothing is linked to. */
function mount() {
	const host = document.createElement('div');
	document.body.append(host);
	const editor = createLyricEditor(host, {
		initialText: genius,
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
	const { handle } = editor;
	handle.linkSections!({ headers: [0, genius.lastIndexOf('[Chorus]')] });
	const chase = (from: number) => ({
		baseRevision: handle.getSnapshot().revision,
		edits: [{ from, to: from + 'follow'.length, insert: 'chase' }]
	});
	const places = () => {
		const text = handle.getSnapshot().text;
		const first = text.indexOf('follow');
		const verse = text.indexOf('follow', first + 1);
		return { first, verse, second: text.lastIndexOf('follow') };
	};
	return { handle, chase, places };
}

// Rules: docs/subsystems/section-links.md (*A batch of fixes carries each one to its copies*).
describe('where a lone press of an edit would be written again', () => {
	it('names the copy in the other linked section, from either side', () => {
		const { handle, chase, places } = mount();
		const { first, second } = places();

		expect(handle.linkedCopies!(chase(first))).toEqual([{ ...chase(second).edits[0] }]);
		expect(handle.linkedCopies!(chase(second))).toEqual([{ ...chase(first).edits[0] }]);
	});

	it('plans the edit and writes nothing', () => {
		const { handle, chase, places } = mount();
		const before = handle.getSnapshot();
		const depth = handle.getUndoDepth!();

		handle.linkedCopies!(chase(places().first));
		expect(handle.getSnapshot().text).toBe(before.text);
		expect(handle.getSnapshot().revision).toBe(before.revision);
		expect(handle.getUndoDepth!()).toBe(depth);
	});

	it('names none for a line nothing is linked to, or an edit planned for older lyrics', () => {
		const { handle, chase, places } = mount();
		const { first, verse } = places();

		expect(handle.linkedCopies!(chase(verse))).toEqual([]);
		expect(handle.linkedCopies!({ ...chase(first), baseRevision: -1 })).toEqual([]);
	});

	it('follows a link made or taken off with no lyric changed', () => {
		const { handle, chase, places } = mount();
		const { first, second } = places();
		expect(handle.linkedCopies!(chase(first))).toHaveLength(1);

		handle.linkSections!({ headers: [0] });
		expect(handle.linkedCopies!(chase(first))).toEqual([]);

		handle.linkSections!({ headers: [0, genius.lastIndexOf('[Chorus]')] });
		expect(handle.linkedCopies!(chase(first))).toEqual([{ ...chase(second).edits[0] }]);
	});

	it('names none while the section is edited on its own', () => {
		const { handle, chase, places } = mount();
		expect(handle.typeOnlyHere!(0)).toBe(true);

		expect(handle.linkedCopies!(chase(places().first))).toEqual([]);
		// The other chorus is not in that mode, and still writes into this one.
		expect(handle.linkedCopies!(chase(places().second))).toHaveLength(1);
	});

	it('names none where a copy words the place its own way', () => {
		const { handle, chase, places } = mount();
		const text = handle.getSnapshot().text;
		const from = text.lastIndexOf('We follow the moon');
		const range = { from, to: from + 'We follow the moon'.length };
		handle.dispatchAtomicOnlyHere!(
			{
				baseRevision: handle.getSnapshot().revision,
				edits: [{ ...range, insert: 'We follow the tide' }]
			},
			range
		);

		expect(handle.linkedCopies!(chase(places().first))).toEqual([]);
	});

	it('reads the Musixmatch links the same way', () => {
		const { handle, chase, places } = mount();
		expect(handle.switchProfile!('musixmatch')).toEqual({ ok: true });
		const { first, verse, second } = places();

		expect(handle.linkedCopies!(chase(first))).toEqual([{ ...chase(second).edits[0] }]);
		expect(handle.linkedCopies!(chase(verse))).toEqual([]);
	});
});
