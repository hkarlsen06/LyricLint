import { describe, expect, it } from 'vitest';
import {
	clipboardHtml,
	lineStartOffsets,
	metadataFromClipboardHtml
} from './clipboard-metadata.js';
import type { ClipboardMetadata } from './clipboard-metadata.js';

const fragment = '[Chorus]\nHold on "tight" & <breathe>\n\n[Chorus]\nHold on "tight" & <breathe>';

/** The versioned wire shape `clipboardHtml` writes, built by hand where a test needs an odd size. */
interface WirePayload extends ClipboardMetadata {
	v: number;
}

const metadata: ClipboardMetadata = {
	lines: 5,
	anchors: [
		{ line: 1, time: 12.53 },
		{ line: 4, time: 41.9 }
	],
	links: [{ lines: [0, 3], holes: [{ line: 1, column: 8, endLine: 1, endColumn: 15 }] }]
};

describe('the clipboard flavor', () => {
	it('round-trips the payload through the HTML flavor', () => {
		expect(metadataFromClipboardHtml(clipboardHtml(fragment, metadata))).toEqual(metadata);
	});

	it('round-trips passage subsets, explicit local exclusions, and deleted shared text', () => {
		const carried: ClipboardMetadata = {
			...metadata,
			links: [
				{
					lines: [0, 3],
					passages: [
						{
							members: [
								{ headerLine: 0, line: 1, column: 0, endLine: 1, endColumn: 4 },
								{ headerLine: 3, line: 4, column: 0, endLine: 4, endColumn: 4 }
							]
						},
						{
							members: [
								{ headerLine: 0, line: 1, column: 4, endLine: 1, endColumn: 4 },
								{ headerLine: 3, line: 4, column: 4, endLine: 4, endColumn: 4 }
							]
						}
					],
					detached: [{ headerLine: 0, line: 1, column: 5, endLine: 1, endColumn: 7 }]
				}
			]
		};
		expect(metadataFromClipboardHtml(clipboardHtml(fragment, carried))).toEqual(carried);
	});

	it('keeps the lyrics and timings when a passage payload is corrupt, with all connections suspended', () => {
		const raw = { v: 1, ...metadata, links: [{ lines: [0, 3], passages: null }] };
		const html = `<div data-lyriclint="${JSON.stringify(raw).replaceAll('"', '&quot;')}"></div>`;
		expect(metadataFromClipboardHtml(html)).toEqual({
			...metadata,
			links: [{ lines: [0, 3], passages: [] }]
		});
	});

	it('escapes the lyrics on the way in, so markup in a song is text and not elements', () => {
		const html = clipboardHtml(fragment, metadata);
		expect(html).not.toContain('<breathe>');
		expect(html).toContain('&lt;breathe&gt;');
	});

	it('survives the wrappers a clipboard puts around a stored fragment', () => {
		const wrapped = `<html><body><!--StartFragment-->${clipboardHtml(fragment, metadata)}<!--EndFragment--></body></html>`;
		expect(metadataFromClipboardHtml(wrapped)).toEqual(metadata);
	});

	it('reads no metadata out of anybody else’s HTML', () => {
		expect(metadataFromClipboardHtml('')).toBeUndefined();
		expect(metadataFromClipboardHtml('<b>Hold on tight</b>')).toBeUndefined();
		expect(
			metadataFromClipboardHtml('<div data-lyriclint="not json"><pre>x</pre></div>')
		).toBeUndefined();
	});

	it('refuses a payload from a version it does not speak', () => {
		const html = clipboardHtml(fragment, metadata).replace('&quot;v&quot;:1', '&quot;v&quot;:2');
		expect(metadataFromClipboardHtml(html)).toBeUndefined();
	});

	it('drops what it cannot read and keeps the rest', () => {
		const payload = {
			v: 1,
			lines: 3,
			anchors: [
				{ line: 0, time: 5 },
				{ line: 7, time: 9 }, // outside the fragment
				{ line: 0, time: 11 }, // a second claim on a claimed line
				{ line: 1, time: -2 } // before the song started
			],
			links: [
				{ lines: [0, 2], holes: [{ line: 1, column: 4, endLine: 1, endColumn: 2 }] }, // hole runs backwards
				{ lines: [0] } // fewer than two members is not a link
			]
		};
		const html = `<div data-lyriclint="${JSON.stringify(payload).replaceAll('"', '&quot;')}"></div>`;
		expect(metadataFromClipboardHtml(html)).toEqual({
			lines: 3,
			anchors: [{ line: 0, time: 5 }],
			links: [{ lines: [0, 2] }]
		});
	});

	// Nothing asked for this parse: every paste into the editor arrives here with
	// whatever the clipboard is holding, so the work is bounded before it starts
	// rather than by what turns out to be readable. The same payload under the cap
	// reads fine, which is what makes this a size refusal and not a shape one.
	it('refuses a payload too large to have been ours, and reads the small one', () => {
		const oversized = {
			v: 1,
			lines: 200_000,
			anchors: Array.from({ length: 60_000 }, (_, index) => ({ line: index, time: index })),
			links: []
		};
		const html = (payload: WirePayload) =>
			`<div data-lyriclint="${JSON.stringify(payload).replaceAll('"', '&quot;')}"></div>`;
		expect(JSON.stringify(oversized).length).toBeGreaterThan(1_000_000);
		expect(metadataFromClipboardHtml(html(oversized))).toBeUndefined();

		const small = { ...oversized, lines: 2, anchors: [{ line: 0, time: 1 }] };
		expect(metadataFromClipboardHtml(html(small))).toEqual({
			lines: 2,
			anchors: [{ line: 0, time: 1 }],
			links: []
		});
	});

	it('reads a payload with nothing in it as no metadata at all', () => {
		const html = clipboardHtml('one line', { lines: 1, anchors: [], links: [] });
		expect(metadataFromClipboardHtml(html)).toBeUndefined();
	});

	it('carries a remote source and round-trips it', () => {
		const withMedia = {
			...metadata,
			media: { kind: 'youtube' as const, id: 'dQw4w9WgXcQ', name: 'Artist — Title' }
		};
		expect(metadataFromClipboardHtml(clipboardHtml(fragment, withMedia))).toEqual(withMedia);
	});

	it('drops a source it cannot read, and a name that is not one, keeping the rest', () => {
		const payload = {
			v: 1,
			lines: 1,
			anchors: [{ line: 0, time: 5 }],
			links: [],
			media: { kind: 'soundcloud', id: 'x' }
		};
		const html = `<div data-lyriclint="${JSON.stringify(payload).replaceAll('"', '&quot;')}"></div>`;
		expect(metadataFromClipboardHtml(html)).toEqual({
			lines: 1,
			anchors: [{ line: 0, time: 5 }],
			links: []
		});

		const blankName = {
			...payload,
			media: { kind: 'spotify', id: '6rqhFgbbKwnb9MLmUQDhG6', name: '   ' }
		};
		const blankHtml = `<div data-lyriclint="${JSON.stringify(blankName).replaceAll('"', '&quot;')}"></div>`;
		expect(metadataFromClipboardHtml(blankHtml)?.media).toEqual({
			kind: 'spotify',
			id: '6rqhFgbbKwnb9MLmUQDhG6'
		});
	});

	it('reads a payload that is only a source as metadata', () => {
		const html = clipboardHtml('one line', {
			lines: 1,
			anchors: [],
			links: [],
			media: { kind: 'apple', id: '1091453645' }
		});
		expect(metadataFromClipboardHtml(html)).toEqual({
			lines: 1,
			anchors: [],
			links: [],
			media: { kind: 'apple', id: '1091453645' }
		});
	});

	it('carries the legend voices of a styled passage, alone or beside timings', () => {
		const voices = [{ slot: 2 as const, raw: '<i>Blair</i>', name: 'Blair' }];
		const only: ClipboardMetadata = { lines: 1, anchors: [], links: [], voices };
		expect(metadataFromClipboardHtml(clipboardHtml(' (<i>Hey</i>)', only))).toEqual(only);

		const linewise: ClipboardMetadata = { ...only, linewise: true };
		expect(metadataFromClipboardHtml(clipboardHtml('Line (<i>Hey</i>)', linewise))).toEqual(
			linewise
		);

		const timed: ClipboardMetadata = { ...metadata, voices };
		expect(metadataFromClipboardHtml(clipboardHtml(fragment, timed))).toEqual(timed);
	});

	it('reads a voice only when it is one legend group of the style it claims', () => {
		// The payload as it sits on a clipboard, whoever wrote it there.
		const read = (voices: readonly unknown[], lines = 1, linewise = false) => {
			const payload = { v: 1, lines, anchors: [{ line: 0, time: 1 }], links: [], voices, linewise };
			const attribute = JSON.stringify(payload).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
			return metadataFromClipboardHtml(`<div data-lyriclint="${attribute}"></div>`);
		};
		const bold = { slot: 3, raw: '<b>Casey & Dana</b>', name: 'Casey & Dana' };

		expect(read([bold])?.voices).toEqual([bold]);
		for (const forged of [
			// The plain voice never travels.
			{ slot: 1, raw: 'Avery', name: 'Avery' },
			// Not the style it claims, or not the name it claims.
			{ slot: 2, raw: '<b>Casey</b>', name: 'Casey' },
			{ slot: 3, raw: '<b>Casey</b>', name: 'Dana' },
			// More than one group, or more than a group.
			{ slot: 2, raw: '<i>Blair</i>, <b>Casey</b>', name: 'Blair' },
			{ slot: 2, raw: '<i>Blair</i>]\n[Chorus', name: 'Blair' },
			{ slot: 2, raw: '<i></i>', name: '' },
			{ slot: 2, raw: `<i>${'a'.repeat(400)}</i>`, name: 'a'.repeat(400) },
			'<i>Blair</i>'
		]) {
			expect(read([forged])?.voices).toBeUndefined();
		}
		// One group for each style, and a payload of nothing but unreadable
		// voices is no metadata at all.
		expect(
			read([bold, { ...bold, name: 'Casey & Dana' }, { slot: 2, raw: '<i>B</i>', name: 'B' }])
				?.voices
		).toEqual([bold, { slot: 2, raw: '<i>B</i>', name: 'B' }]);
		const unreadable = JSON.stringify({
			v: 1,
			lines: 1,
			anchors: [],
			links: [],
			voices: [{ slot: 1, raw: 'Avery', name: 'Avery' }]
		}).replaceAll('"', '&quot;');
		expect(metadataFromClipboardHtml(`<div data-lyriclint="${unreadable}"></div>`)).toBeUndefined();
		// A line copy is one line.
		expect(read([bold], 1, true)?.linewise).toBe(true);
		expect(read([bold], 2, true)?.linewise).toBeUndefined();
	});

	it('counts line starts the way the document splits lines', () => {
		expect(lineStartOffsets('a\nbc\n\nd')).toEqual([0, 2, 5, 6]);
		expect(lineStartOffsets('ends with break\n')).toEqual([0, 16]);
		expect(lineStartOffsets('')).toEqual([0]);
	});
});
