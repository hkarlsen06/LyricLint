import {
	importDocument,
	renderProfile,
	resolveDecision,
	type ConversionDocument
} from '#lib/conversion/index.js';
import type { SectionType } from '#lib/conversion/section-types.js';
import { createConversionEnvelope } from '#lib/persistence/conversion.js';
import { profilePolicyVersions } from '#lib/profiles/versions.js';
import { fireEvent, waitFor, within } from '@testing-library/dom';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorHandle } from '#lib/core/types.js';
import EditorPane from '#lib/editor/EditorPane.svelte';
import { createTestWorkbench } from '#lib/ui/test-utils.js';
import LinkingPanel from './LinkingPanel.svelte';
import StanzaLinkReviewHost from './StanzaLinkReviewHost.svelte';

const CHORUS = 'Hold on tight\nCarry me home';
const VARIED = 'Hold on tight\nCarry me home again';
const VERSE = 'Radio is playing\nHands are warm';
/** Chorus, verse, a chorus sung a little differently, the same verse, the chorus. */
const SONG = [CHORUS, VERSE, VARIED, VERSE, CHORUS].join('\n\n');
const SAME = [CHORUS, VERSE, CHORUS, VERSE, CHORUS].join('\n\n');

/** A Musixmatch draft with the `nth` stanza opening with each line tagged, as Song tags them. */
function draft(text: string, tags: readonly [string, number, SectionType][] = []) {
	const imported = importDocument({ text, profile: 'musixmatch', language: 'en' });
	if (!imported.ok) throw new Error(imported.refusal.message);
	let document: ConversionDocument = imported.value;
	for (const [line, nth, type] of tags) {
		const projection = renderProfile(document, 'musixmatch');
		if (!projection.ok) throw new Error(projection.refusal.message);
		let at = -1;
		for (let index = 0; index <= nth; index++) at = projection.value.text.indexOf(line, at + 1);
		const next = resolveDecision(document, projection.value, { kind: 'insertSection', at, type });
		if (!next.ok) throw new Error(next.refusal.message);
		document = next.value.document;
	}
	return document;
}
const choruses = (text = SONG) =>
	draft(text, [
		['Hold on tight', 0, 'Chorus'],
		['Hold on tight', 1, 'Chorus'],
		['Hold on tight', 2, 'Chorus']
	]);

/** The editor, the Linking panel and the review host, sharing one controller. */
async function setup(document: ConversionDocument) {
	const conversion = createConversionEnvelope(document, 'musixmatch', profilePolicyVersions);
	const workbench = createTestWorkbench({
		conversion,
		revision: 0,
		selection: { anchor: 0, head: 0 }
	});
	let handle: EditorHandle | undefined;
	await render(EditorPane, {
		props: {
			initialText: conversion.projectionText,
			initialConversion: conversion,
			context: { language: 'en', performers: [], ruleSetVersion: 'stanza-link-test' },
			callbacks: {
				onSnapshot: (snapshot) => workbench.controller.onSnapshot(snapshot),
				onSectionLinksChanged: () => workbench.controller.onSectionLinksChanged(),
				onAssignRequest: vi.fn(),
				onSectionHeaderRequest: vi.fn(),
				onDiagnosticActivate: vi.fn(),
				onAnnouncement: vi.fn()
			},
			onready(ready) {
				handle = ready;
				workbench.controller.setEditorHandle(ready);
			}
		}
	});
	await waitFor(() => expect(handle).toBeDefined());
	await waitFor(() => expect(workbench.controller.profile).toBe('musixmatch'));
	const view = await render(LinkingPanel, { controller: workbench.controller });
	const host = await render(StanzaLinkReviewHost, { controller: workbench.controller });
	const links = () => workbench.controller.snapshot.conversion!.model.links;
	const review = () => {
		const dialog = host.container.querySelector('dialog');
		if (!dialog) throw new Error('The link review is not open.');
		return within(dialog);
	};
	return {
		...workbench,
		handle: handle!,
		view,
		panel: within(view.container),
		host: host.container,
		links,
		review
	};
}

afterEach(async () => {
	await cleanup();
	await page.viewport(1280, 720);
});

describe('Linking in a Musixmatch draft', () => {
	it('says where stanzas are tagged and takes the writer there, in one vocabulary', async () => {
		const { panel, controller } = await setup(draft('Moon rises\n\nStars fall'));
		expect(
			panel.getByText(
				'No stanza has a tag yet. A section is a stanza with a tag, and a link joins sections that repeat.'
			)
		).toBeTruthy();
		expect(panel.queryByText(/section boundaries/iu)).toBeNull();
		expect(panel.queryByText(/Song details/iu)).toBeNull();
		await fireEvent.click(panel.getByRole('button', { name: 'Tag sections in Song' }));
		expect(controller.activeTab).toBe('song');
	});

	it('finds repeats that have no tag, and tags one in a press', async () => {
		const { panel, controller, handle } = await setup(
			draft(SONG, [['Hold on tight', 0, 'Chorus']])
		);
		const untagged = within(panel.getByRole('region', { name: 'Repeats without a tag' }));
		const rows = untagged.getAllByRole('listitem').map((row) => row.textContent?.trim());
		expect(rows[0]).toMatch(/^Line 7\s+is similar to\s+Chorus/u);
		expect(rows[1]).toMatch(/^Line 13\s+repeats\s+Chorus/u);
		expect(rows[2]).toBe('Lines 4 and 10 repeat each other');
		const text = handle.getSnapshot().text;
		await fireEvent.click(
			untagged.getByRole('button', { name: 'Tag the stanza on line 13 as Chorus' })
		);
		await waitFor(() => expect(controller.snapshot.conversion!.model.sections).toHaveLength(2));
		expect(handle.getSnapshot().text).toBe(text);
		expect(controller.feedback.announcement).toBe('Line 13 tagged Chorus. It can be linked now.');
		// Tagged, the two are a set that can be linked.
		const available = within(panel.getByRole('region', { name: 'Available to link' }));
		expect(available.getByText('Chorus 1')).toBeTruthy();
		expect(available.getByText('Chorus 2')).toBeTruthy();
		expect(available.getByText('2 choruses, identical')).toBeTruthy();
	});

	it('proposes tagged repeats as one set, by kind and ordinal, with what differs', async () => {
		const { panel, view, handle } = await setup(choruses());
		const set = within(panel.getByRole('list', { name: 'Sections to link' }));
		expect(set.getAllByRole('listitem').map((item) => item.textContent?.trim())).toEqual([
			'Chorus 1 Line 1',
			'Chorus 2 Line 7',
			'Chorus 3 Line 13'
		]);
		expect(panel.getByText('3 choruses, 1 line differs')).toBeTruthy();
		expect(panel.getByRole('button', { name: 'Review and link Chorus 1, 2 & 3' })).toBeTruthy();
		// The old list of unchecked boxes, per-section disclosures and raw
		// fragments is gone; the review shows the lines instead.
		expect(view.container.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
		expect(view.container.querySelectorAll('details')).toHaveLength(0);
		expect(panel.queryByText(/· section/u)).toBeNull();
		expect(panel.queryByText('Connected lyrics')).toBeNull();
		await fireEvent.click(panel.getByRole('button', { name: 'Show Chorus 2, line 7' }));
		const { selection, text } = handle.getSnapshot();
		expect(text.slice(selection.anchor, selection.head)).toBe('Hold on tight');
		expect(text.slice(0, selection.anchor).split('\n')).toHaveLength(7);
	});

	it('reviews the differing line, changes it and links in one undoable press', async () => {
		const { panel, handle, controller, links, review, host } = await setup(choruses());
		const original = handle.getSnapshot().text;
		const ids = controller.snapshot.conversion!.model.sections.map((section) => section.id);
		await fireEvent.click(panel.getByRole('button', { name: 'Review and link Chorus 1, 2 & 3' }));
		await waitFor(() => expect(host.querySelector('dialog')).not.toBeNull());
		expect(review().getAllByRole('checkbox')).toHaveLength(3);
		expect(review().getByText('1 line differs, none changing.')).toBeTruthy();
		await fireEvent.click(
			review().getByRole('button', { name: 'Use Chorus 1 & 3 wording for line 2' })
		);
		expect(handle.getSnapshot().text).toBe(original);
		await fireEvent.click(review().getByRole('button', { name: 'Change 1 line and link' }));
		await waitFor(() => expect(host.querySelector('dialog')).toBeNull());
		expect(handle.getSnapshot().text).toBe(SAME);
		expect(links()).toHaveLength(1);
		expect(links()[0]!.sectionIds).toEqual(ids);
		expect(controller.feedback.announcement).toBe('Linked 3 choruses. Changed 1 line.');
		expect(controller.feedback.toasts.at(-1)).toMatchObject({
			message: 'Linked 3 choruses. Changed 1 line.',
			actionLabel: 'Undo'
		});
		// The change stays readable in Linking after its toast has gone.
		const receipt = within(panel.getByRole('group', { name: 'Last link change' }));
		expect(receipt.getByRole('button', { name: 'Show changed line 8' })).toBeTruthy();
		expect(panel.getByText('Linked: 3 choruses, all match')).toBeTruthy();
		await fireEvent.click(receipt.getByRole('button', { name: 'Undo' }));
		await waitFor(() => expect(links()).toHaveLength(0));
		expect(handle.getSnapshot().text).toBe(original);
	});

	it('links identical sections in one press and mirrors a later edit to every member only', async () => {
		const { panel, handle, controller, links } = await setup(choruses(SAME));
		expect(panel.getByText('3 choruses, identical')).toBeTruthy();
		await fireEvent.click(panel.getByRole('button', { name: 'Link Chorus 1, 2 & 3' }));
		await waitFor(() => expect(links()).toHaveLength(1));
		expect(controller.feedback.announcement).toBe('Linked 3 choruses. No lyrics changed.');
		expect(handle.getSnapshot().text).toBe(SAME);
		const before = handle.getSnapshot();
		const at = before.text.indexOf('tight');
		handle.dispatchAtomic({
			baseRevision: before.revision,
			edits: [{ from: at, to: at + 5, insert: 'close' }]
		});
		await waitFor(() => expect(handle.getSnapshot().text).toBe(SAME.replaceAll('tight', 'close')));
		// The untagged verse under a linked chorus belongs to no section.
		const verse = handle.getSnapshot();
		const radio = verse.text.indexOf('Radio');
		handle.dispatchAtomic({
			baseRevision: verse.revision,
			edits: [{ from: radio, to: radio + 5, insert: 'Stereo' }]
		});
		expect(handle.getSnapshot().text.match(/Stereo/gu)).toHaveLength(1);
		expect(handle.getSnapshot().text.match(/Radio/gu)).toHaveLength(1);
	});

	it('manages a link from its row: unlink one, add it back, take it all apart', async () => {
		const { panel, controller, links, review, host, handle } = await setup(choruses(SAME));
		const ids = controller.snapshot.conversion!.model.sections.map((section) => section.id);
		await fireEvent.click(panel.getByRole('button', { name: 'Link Chorus 1, 2 & 3' }));
		await waitFor(() => expect(links()).toHaveLength(1));
		await fireEvent.click(panel.getByRole('button', { name: 'Manage Chorus 1, 2 & 3' }));
		await waitFor(() => expect(host.querySelector('dialog')).not.toBeNull());
		// Opened for the whole set, the review offers no single section's mode.
		expect(review().queryByRole('switch')).toBeNull();
		await fireEvent.click(review().getByRole('checkbox', { name: /Chorus 3/u }));
		await fireEvent.click(review().getByRole('button', { name: 'Unlink Chorus 3' }));
		await waitFor(() => expect(links()[0]?.sectionIds).toEqual(ids.slice(0, 2)));
		expect(controller.feedback.announcement).toBe('Unlinked Chorus 3. Lyrics stayed as written.');
		await fireEvent.click(panel.getByRole('button', { name: 'Add Chorus 3' }));
		await waitFor(() => expect(host.querySelector('dialog')).not.toBeNull());
		await fireEvent.click(review().getByRole('button', { name: 'Add Chorus 3' }));
		await waitFor(() => expect(links()[0]?.sectionIds).toEqual(ids));
		await fireEvent.click(panel.getByRole('button', { name: 'Manage Chorus 1, 2 & 3' }));
		await waitFor(() => expect(host.querySelector('dialog')).not.toBeNull());
		await fireEvent.click(review().getByRole('button', { name: 'Unlink all' }));
		await waitFor(() => expect(links()).toHaveLength(0));
		expect(handle.getSnapshot().text).toBe(SAME);
		expect(panel.getByRole('button', { name: 'Link Chorus 1, 2 & 3' })).toBeTruthy();
	});

	it('offers the section’s own mode when its review is opened from the section', async () => {
		const { panel, controller, links, review, host } = await setup(choruses(SAME));
		const ids = controller.snapshot.conversion!.model.sections.map((section) => section.id);
		await fireEvent.click(panel.getByRole('button', { name: 'Link Chorus 1, 2 & 3' }));
		await waitFor(() => expect(links()).toHaveLength(1));
		controller.openSectionLinking(ids[1]!);
		await waitFor(() => expect(host.querySelector('dialog')).not.toBeNull());
		const mode = review().getByRole('switch', { name: 'Edit Chorus 2 only' });
		expect(mode.getAttribute('aria-checked')).toBe('false');
		await fireEvent.click(mode);
		await waitFor(() => expect(controller.isConversionSectionLocal(ids[1]!)).toBe(true));
		await waitFor(() =>
			expect(
				review().getByRole('switch', { name: 'Edit Chorus 2 only' }).getAttribute('aria-checked')
			).toBe('true')
		);
	});

	it('drops a pending answer when the lyrics change under the review', async () => {
		const { panel, handle, links, review, host } = await setup(choruses());
		await fireEvent.click(panel.getByRole('button', { name: 'Review and link Chorus 1, 2 & 3' }));
		await waitFor(() => expect(host.querySelector('dialog')).not.toBeNull());
		await fireEvent.click(
			review().getByRole('button', { name: 'Use Chorus 1 & 3 wording for line 2' })
		);
		const snapshot = handle.getSnapshot();
		const at = snapshot.text.indexOf('Radio');
		handle.dispatchAtomic({
			baseRevision: snapshot.revision,
			edits: [{ from: at, to: at + 5, insert: 'Stereo' }]
		});
		const changed = handle.getSnapshot().text;
		// An answer to lyrics that are gone leaves with the review that held it.
		await waitFor(() => expect(host.querySelector('dialog')).toBeNull());
		expect(handle.getSnapshot().text).toBe(changed);
		expect(links()).toHaveLength(0);
	});

	it('refuses a section that is no longer there, visibly', async () => {
		const { controller, host } = await setup(choruses());
		controller.openSectionLinking('section:gone');
		expect(controller.linkReview).toBeUndefined();
		expect(host.querySelector('dialog')).toBeNull();
		expect(controller.feedback.announcement).toBe(
			'That section has changed. Choose it again in Linking.'
		);
		expect(controller.feedback.toasts.at(-1)?.message).toBe(
			'That section has changed. Choose it again in Linking.'
		);
	});

	it('wraps long lyric lines and names inside a phone-width panel', async () => {
		await page.viewport(390, 844);
		const long = `${'Moonlight'.repeat(30)}\nCarry me home`;
		const { view, panel } = await setup(
			draft([long, VERSE, long, 'Somewhere else entirely'].join('\n\n'), [
				['Moonlight', 0, 'PreChorus']
			])
		);
		expect(
			panel.getByRole('button', { name: /^Tag the stanza on line 7 as Pre-Chorus$/u })
		).toBeTruthy();
		expect(view.container.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
	});
});
