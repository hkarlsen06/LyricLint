import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { parseDocument } from '#lib/core/parser.js';
import type { EditorHandle, PerformerRecord } from '#lib/core/types.js';
import {
	assignUnknownVoice,
	assignVoiceGroup,
	normalizePerformerKey
} from '#lib/performers/index.js';
import { englishLanguagePack } from '#lib/languages/en.js';
import type { LyricEditorCallbacks, EditorDisplayContext } from './contracts.js';
import EditorPane from './EditorPane.svelte';

afterEach(() => {
	vi.useRealTimers();
});

function separateUndoEvent(): void {
	vi.setSystemTime(Date.now() + 600);
}

const performers: PerformerRecord[] = ['Avery', 'Blair', 'Casey'].map((displayName, order) => ({
	id: `performer-${order + 1}`,
	displayName,
	normalizedKey: normalizePerformerKey(displayName),
	aliases: [],
	colorId: `performer-${order + 1}`,
	order
}));

function callbacks(): LyricEditorCallbacks {
	return {
		onSnapshot: vi.fn(),
		onAssignRequest: vi.fn(),
		onSectionHeaderRequest: vi.fn(),
		onDiagnosticActivate: vi.fn(),
		onAnnouncement: vi.fn()
	};
}

async function mount(
	text: string,
	editorCallbacks: LyricEditorCallbacks = callbacks(),
	hostParse = false
): Promise<EditorHandle> {
	let handle: EditorHandle | undefined;
	const context: EditorDisplayContext = {
		language: englishLanguagePack.tag,
		performers,
		ruleSetVersion: 'audit-linked-legend',
		languagePack: englishLanguagePack
	};
	// The two-question flow reads the host's parse, as the shell supplies it.
	if (hostParse) context.parsed = parseDocument(text);
	await render(EditorPane, {
		props: {
			initialText: text,
			context,
			callbacks: editorCallbacks,
			onready: (ready: EditorHandle) => {
				handle = ready;
			}
		}
	});
	await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toBeVisible();
	await vi.waitFor(() => expect(handle).toBeDefined());
	if (!handle) throw new Error('CodeMirror did not publish its editor handle.');
	return handle;
}

/** The raw legend group that names the style slot wrapping `needle` in section `index`. */
function voiceOf(text: string, index: number, needle: string): string | undefined {
	const parsed = parseDocument(text);
	const section = parsed.sections.filter((candidate) => candidate.header)[index];
	if (!section?.header) return undefined;
	const at = text.indexOf(needle, section.header.to);
	for (const line of section.lines) {
		for (const span of line.styleSpans) {
			if ('unsupported' in span) continue;
			if (span.from <= at && at + needle.length <= span.to) {
				return section.header.legendGroups.find((group) => group.styleSlot === span.slot)?.raw;
			}
		}
	}
	return section.header.legendGroups.find((group) => group.styleSlot === 1)?.raw;
}

function headers(text: string): string[] {
	return text.split('\n').filter((line) => line.startsWith('['));
}

async function linkedSong(song: string): Promise<EditorHandle> {
	const handle = await mount(song);
	const first = song.indexOf('[Chorus');
	const second = song.indexOf('[Chorus', first + 1);
	handle.linkSections?.({ headers: [first, second] });
	expect(handle.getSectionLinks?.()).toHaveLength(1);
	separateUndoEvent();
	return handle;
}

// A linked peer receives a performer edit only whole: its legend matched the
// source's before the edit, every body edit lands in it, and the new legend
// does not hand its own unshared words to a different singer. Otherwise the
// peer is left exactly as it was, and the ordinary mirror stays out too.
describe('linked legend edges', () => {
	it('keeps a peer-only legend group when a shared assignment reaches that peer', async () => {
		const song = [
			'[Chorus]',
			'Hold on tight',
			'Never let go',
			'',
			'[Chorus 2: <b>Casey</b>]',
			'Hold on tight',
			'Never let go <b>(hey)</b>'
		].join('\n');
		const handle = await linkedSong(song);
		const text = handle.getSnapshot().text;
		const from = text.indexOf('Hold on tight');
		const result = assignVoiceGroup({
			revision: handle.getSnapshot().revision,
			text,
			document: parseDocument(text),
			selection: { anchor: from, head: from + 'Hold on tight'.length },
			performerIds: [performers[1]!.id],
			sectionPerformerIds: [performers[0]!.id],
			roster: performers
		});
		if (result.status !== 'applied') throw new Error(result.reason);
		handle.dispatchLinkedPerformer?.(result.edit, from);

		const after = handle.getSnapshot().text;
		// The peer's legend already differed from the source's (its own ad-lib
		// group), so it is left exactly as it was...
		expect(headers(after)).toEqual(['[Chorus: Blair & <i>Avery</i>]', '[Chorus 2: <b>Casey</b>]']);
		expect(after).toContain('Hold on tight\nNever let go <b>(hey)</b>');
		// ...while the source got the assignment.
		expect(voiceOf(after, 0, 'Hold on tight')).toContain('Blair');
	});

	/*
	 * The same wholesale copy would let the source allocate a style slot that
	 * the peer's legend already gives to someone else. Blair's new `<i>` is
	 * chosen from the source's free slots only; mirrored into the peer, it
	 * overwrites the peer's `<i>Casey</i>` group, so the peer's local ad-lib
	 * is silently re-attributed to Blair.
	 */
	it('does not re-attribute a peer ad-lib when the source reuses its style slot', async () => {
		const song = [
			'[Chorus: Avery]',
			'Hold on tight',
			'Never let go',
			'',
			'[Chorus 2: Avery, <i>Casey</i>]',
			'Hold on tight',
			'Never let go <i>(hey)</i>'
		].join('\n');
		const handle = await linkedSong(song);
		const text = handle.getSnapshot().text;
		const from = text.indexOf('tight');
		const result = assignVoiceGroup({
			revision: handle.getSnapshot().revision,
			text,
			document: parseDocument(text),
			selection: { anchor: from, head: from + 'tight'.length },
			performerIds: [performers[1]!.id],
			roster: performers
		});
		if (result.status !== 'applied') throw new Error(result.reason);
		handle.dispatchLinkedPerformer?.(result.edit, from);

		const after = handle.getSnapshot().text;
		// The peer's legend already differed (its own ad-lib group), so it is
		// left exactly as it was.
		expect(headers(after)).toEqual([
			'[Chorus: Avery & <i>Blair</i>]',
			'[Chorus 2: Avery, <i>Casey</i>]'
		]);
		expect(after).toContain('Hold on tight\nNever let go <i>(hey)</i>');
		expect(voiceOf(after, 0, 'tight')).toContain('Blair');
	});

	/*
	 * An unknown voice never edits the header (`assignUnknownVoice`); the
	 * mirror must not touch the peer's legend either, or a peer with its own
	 * named voice loses it just because the source edit named nothing.
	 */
	it('leaves a peer legend alone when the source edit does not touch its own header', async () => {
		const song = [
			'[Chorus]',
			'Hold on tight',
			'Never let go',
			'',
			'[Chorus 2: Casey]',
			'Hold on tight',
			'Never let go'
		].join('\n');
		const handle = await linkedSong(song);
		const text = handle.getSnapshot().text;
		const from = text.indexOf('Never let go');
		const result = assignUnknownVoice({
			revision: handle.getSnapshot().revision,
			text,
			document: parseDocument(text),
			selection: { anchor: from, head: from + 'Never let go'.length }
		});
		if (result.status !== 'applied') throw new Error(result.reason);
		handle.dispatchLinkedPerformer?.(result.edit, from);

		const after = handle.getSnapshot().text;
		expect(headers(after)).toEqual(['[Chorus]', '[Chorus 2: Casey]']);
	});

	/*
	 * An assignment that rebalances the section also wraps its untouched lines
	 * for the section performer. Those wrap edits target wording local to the
	 * source ("Never let go" has no match in the peer's "Never let go again"),
	 * so the peer is not carried whole and must be left exactly as it was.
	 */
	it('keeps the peer lyrics sung by the section performer attributed to them', async () => {
		const song = [
			'[Chorus]',
			'Hold on tight',
			'Never let go',
			'',
			'[Chorus 2]',
			'Hold on tight',
			'Never let go again'
		].join('\n');
		const handle = await linkedSong(song);
		const text = handle.getSnapshot().text;
		const from = text.indexOf('Hold on tight');
		const result = assignVoiceGroup({
			revision: handle.getSnapshot().revision,
			text,
			document: parseDocument(text),
			selection: { anchor: from, head: from + 'Hold on tight'.length },
			performerIds: [performers[1]!.id],
			sectionPerformerIds: [performers[0]!.id],
			roster: performers
		});
		if (result.status !== 'applied') throw new Error(result.reason);
		handle.dispatchLinkedPerformer?.(result.edit, from);

		const after = handle.getSnapshot().text;
		expect(voiceOf(after, 0, 'Hold on tight') ?? '').toContain('Blair');
		expect(voiceOf(after, 0, 'Never let go') ?? '').toContain('Avery');
		expect(headers(after)).toEqual(['[Chorus: Blair & <i>Avery</i>]', '[Chorus 2]']);
		expect(after).toContain('[Chorus 2]\nHold on tight\nNever let go again');
	});

	it('carries a compatible peer whole, and one undo restores both', async () => {
		const song = [
			'[Chorus: Avery]',
			'Hold on tight',
			'Never let go',
			'',
			'[Chorus: Avery]',
			'Hold on tight',
			'Never let go'
		].join('\n');
		const handle = await linkedSong(song);
		const text = handle.getSnapshot().text;
		const from = text.indexOf('tight');
		const result = assignVoiceGroup({
			revision: handle.getSnapshot().revision,
			text,
			document: parseDocument(text),
			selection: { anchor: from, head: from + 'tight'.length },
			performerIds: [performers[1]!.id],
			roster: performers
		});
		if (result.status !== 'applied') throw new Error(result.reason);
		handle.dispatchLinkedPerformer?.(result.edit, from);

		const after = handle.getSnapshot().text;
		const [firstHeader, secondHeader] = headers(after);
		expect(firstHeader).toBeDefined();
		expect(firstHeader).toBe(secondHeader);
		const [firstSection, secondSection] = after.split('\n\n');
		expect(firstSection).toBe(secondSection);

		handle.undo();
		expect(handle.getSnapshot().text).toBe(song);
	});
});

// The picker's scope line is asked of the expansion that will do the writing,
// so the sections it names before the press are the sections the press changes.
describe('linked performer scope', () => {
	const trio = [
		'[Chorus: Avery]',
		'Hold on tight',
		'Never let go',
		'',
		'[Chorus: Avery]',
		'Hold on tight',
		'Never let go',
		'',
		'[Outro: Avery]',
		'Hold on tight',
		'Never let go'
	].join('\n');

	async function linkedTrio(song = trio): Promise<EditorHandle> {
		const handle = await mount(song);
		const first = song.indexOf('[Chorus');
		const second = song.indexOf('[Chorus', first + 1);
		handle.linkSections?.({ headers: [first, second, song.indexOf('[Outro')] });
		expect(handle.getSectionLinks?.()).toHaveLength(1);
		separateUndoEvent();
		return handle;
	}

	/**
	 * The trio linked, with a host that builds the picker's edit as the shell
	 * does, so the card can be answered end to end.
	 */
	async function linkedCard(song = trio, hostParse = false): Promise<EditorHandle> {
		const mounted: EditorHandle[] = [];
		const editorCallbacks = callbacks();
		editorCallbacks.createPerformerEdit = ({ range, performerIds, sectionPerformerIds }) => {
			const snapshot = mounted[0]!.getSnapshot();
			const result = assignVoiceGroup({
				revision: snapshot.revision,
				text: snapshot.text,
				document: parseDocument(snapshot.text),
				selection: { anchor: range.from, head: range.to },
				performerIds: [...performerIds],
				sectionPerformerIds,
				roster: performers
			});
			return result.status === 'applied' ? result.edit : undefined;
		};
		const handle = await mount(song, editorCallbacks, hostParse);
		mounted.push(handle);
		const first = song.indexOf('[Chorus');
		handle.linkSections?.({
			headers: [first, song.indexOf('[Chorus', first + 1), song.indexOf('[Outro')]
		});
		separateUndoEvent();
		return handle;
	}

	function assign(handle: EditorHandle, needle: string, occurrence = 0) {
		const text = handle.getSnapshot().text;
		let from = -1;
		for (let index = 0; index <= occurrence; index += 1) from = text.indexOf(needle, from + 1);
		const result = assignVoiceGroup({
			revision: handle.getSnapshot().revision,
			text,
			document: parseDocument(text),
			selection: { anchor: from, head: from + needle.length },
			performerIds: [performers[1]!.id],
			roster: performers
		});
		if (result.status !== 'applied') throw new Error(result.reason);
		return { edit: result.edit, from };
	}

	it('has no scope for a section no link holds', async () => {
		const handle = await mount(trio);

		expect(handle.linkedPerformerScope?.(trio.indexOf('Hold on tight'))).toBeUndefined();
	});

	it('names every linked section, as the Linking panel names them', async () => {
		const handle = await linkedTrio();

		expect(handle.linkedPerformerScope?.(trio.indexOf('Hold on tight'))).toEqual({
			peers: ['Chorus 2', 'Outro'],
			sectionOnly: false
		});
		// Asked from the second chorus, the first is the peer.
		expect(handle.linkedPerformerScope?.(trio.lastIndexOf('[Chorus'))?.peers).toEqual([
			'Chorus 1',
			'Outro'
		]);
	});

	// The audit's case: the Outro changed and nothing on screen had named it.
	it('names every section an edit rewrites, and those are the ones it rewrites', async () => {
		const handle = await linkedTrio();
		const { edit, from } = assign(handle, 'tight');

		expect(handle.linkedPerformerScope?.(from, edit)?.reached).toEqual(['Chorus 2', 'Outro']);

		handle.dispatchLinkedPerformer?.(edit, from);
		expect(headers(handle.getSnapshot().text)).toEqual([
			'[Chorus: Avery & <i>Blair</i>]',
			'[Chorus: Avery & <i>Blair</i>]',
			'[Outro: Avery & <i>Blair</i>]'
		]);
	});

	it('leaves out a linked section the edit cannot be carried to whole', async () => {
		const handle = await linkedTrio(trio.replace('[Outro: Avery]', '[Outro: Avery, <b>Casey</b>]'));
		const { edit, from } = assign(handle, 'tight');

		expect(handle.linkedPerformerScope?.(from, edit)).toEqual({
			peers: ['Chorus 2', 'Outro'],
			reached: ['Chorus 2'],
			sectionOnly: false
		});
		handle.dispatchLinkedPerformer?.(edit, from);
		expect(headers(handle.getSnapshot().text)[2]).toBe('[Outro: Avery, <b>Casey</b>]');
	});

	// `Only this section`: the variation between repeats that linking would
	// otherwise write over. Nothing leaves the section, the changed words become
	// that copy's own, and one undo takes all of it back.
	it('keeps an edit in its own section and records its words as local', async () => {
		const handle = await linkedTrio();
		const { edit, from } = assign(handle, 'tight', 1);

		handle.dispatchLinkedPerformer?.(edit, from, { onlyHere: true });

		const after = handle.getSnapshot().text;
		expect(headers(after)).toEqual([
			'[Chorus: Avery]',
			'[Chorus: Avery & <i>Blair</i>]',
			'[Outro: Avery]'
		]);
		expect(after.split('\n\n')[0]).toBe(trio.split('\n\n')[0]);
		expect(after.split('\n\n')[2]).toBe(trio.split('\n\n')[2]);
		expect(after.split('\n\n')[1]).toContain('Hold on <i>tight</i>');
		// The link stands, with the rewritten words held out of it for that copy.
		const [link] = handle.getSectionLinks?.() ?? [];
		expect(link?.lines).toEqual([1, 5, 9]);
		expect(link?.detached).toEqual([
			{ headerLine: 5, line: 6, column: 8, endLine: 6, endColumn: 20 }
		]);

		handle.undo();
		expect(handle.getSnapshot().text).toBe(trio);
		expect(handle.getSectionLinks?.()[0]?.detached ?? []).toEqual([]);
	});

	it('still carries later shared typing between the copies that did not vary', async () => {
		const handle = await linkedTrio();
		const { edit, from } = assign(handle, 'tight', 1);
		handle.dispatchLinkedPerformer?.(edit, from, { onlyHere: true });
		separateUndoEvent();

		const text = handle.getSnapshot().text;
		const at = text.indexOf('Never let go') + 'Never let go'.length;
		handle.setSelection({ anchor: at, head: at });
		handle.focus();
		await userEvent.keyboard('!');

		expect(handle.getSnapshot().text.match(/Never let go!/gu)).toHaveLength(3);
	});

	// End to end through the card: the line names the sections before the press,
	// follows the answer, and the switch keeps the change here.
	it('states the scope in the picker and keeps the change here on request', async () => {
		const handle = await linkedCard();
		const from = trio.indexOf('tight');
		handle.setSelection({ anchor: from, head: from + 'tight'.length });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');

		const line = () => document.querySelector('.picker__scope-line')?.textContent?.trim();
		await vi.waitFor(() => expect(line()).toBe('Linked with Chorus 2 and Outro'));
		await userEvent.click(page.getByRole('button', { name: 'Blair', exact: true }));
		await vi.waitFor(() => expect(line()).toBe('Also changes Chorus 2 and Outro'));

		const onlyHere = page.getByRole('button', { name: 'Only this section', exact: true });
		await expect.element(onlyHere).toHaveAttribute('aria-pressed', 'false');
		await userEvent.click(onlyHere);
		await expect.element(onlyHere).toHaveAttribute('aria-pressed', 'true');
		expect(line()).toBe('Chorus 2 and Outro stay as they are');

		await userEvent.click(page.getByRole('button', { name: /Apply/u }));
		await vi.waitFor(() =>
			expect(headers(handle.getSnapshot().text)).toEqual([
				'[Chorus: Avery & <i>Blair</i>]',
				'[Chorus: Avery]',
				'[Outro: Avery]'
			])
		);
	});

	it('writes every section the line named when the switch is left off', async () => {
		const handle = await linkedCard();
		const from = trio.indexOf('tight');
		handle.setSelection({ anchor: from, head: from + 'tight'.length });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');
		await userEvent.click(page.getByRole('button', { name: 'Blair', exact: true }));
		await vi.waitFor(() =>
			expect(document.querySelector('.picker__scope-line')?.textContent?.trim()).toBe(
				'Also changes Chorus 2 and Outro'
			)
		);
		await userEvent.keyboard('{Enter}');

		await vi.waitFor(() =>
			expect(headers(handle.getSnapshot().text)).toEqual([
				'[Chorus: Avery & <i>Blair</i>]',
				'[Chorus: Avery & <i>Blair</i>]',
				'[Outro: Avery & <i>Blair</i>]'
			])
		);
		handle.undo();
		expect(handle.getSnapshot().text).toBe(trio);
	});

	// The switch belongs to the whole answer. Flipped at the first of the two
	// questions, it still holds when the second one applies.
	it('holds Only this section across the two questions', async () => {
		const bare = trio.replaceAll(': Avery]', ']');
		const handle = await linkedCard(bare, true);
		const from = bare.indexOf('Never let go');
		handle.setSelection({ anchor: from, head: from + 'Never let go'.length });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');
		await expect.element(page.getByText('Who sings this?')).toBeVisible();

		await userEvent.click(page.getByRole('button', { name: 'Blair', exact: true }));
		// The first question writes only through `Whole section`, so the line
		// describes that press.
		await vi.waitFor(() =>
			expect(document.querySelector('.picker__scope-line')?.textContent?.trim()).toBe(
				'Also changes Chorus 2 and Outro'
			)
		);
		await userEvent.click(page.getByRole('button', { name: 'Only this section', exact: true }));
		await userEvent.click(page.getByRole('button', { name: /Next/u }));

		await expect.element(page.getByText('Who sings the rest of Chorus 1?')).toBeVisible();
		await expect
			.element(page.getByRole('button', { name: 'Only this section', exact: true }))
			.toHaveAttribute('aria-pressed', 'true');
		await userEvent.click(page.getByRole('button', { name: 'Avery', exact: true }));
		await userEvent.click(page.getByRole('button', { name: /Apply/u }));

		await vi.waitFor(() =>
			expect(headers(handle.getSnapshot().text)).toEqual([
				'[Chorus: Avery & <i>Blair</i>]',
				'[Chorus]',
				'[Outro]'
			])
		);
	});

	it('draws no scope line over a section no link holds', async () => {
		const handle = await mount(trio);
		const from = trio.indexOf('tight');
		handle.setSelection({ anchor: from, head: from + 'tight'.length });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');

		await expect.element(page.getByRole('dialog', { name: 'Assign performers' })).toBeVisible();
		expect(document.querySelector('.picker__scope')).toBeNull();
	});
});
