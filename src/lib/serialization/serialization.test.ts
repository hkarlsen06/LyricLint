import { describe, expect, it } from 'vitest';
import { escapeLegendText, serializeLegend } from './genius-markup.js';

describe('Genius performer serialization', () => {
	it('serializes the documented four-group legend exactly', () => {
		expect(
			serializeLegend([
				{ styleSlot: 1, members: ['A'] },
				{ styleSlot: 2, members: ['B'] },
				{ styleSlot: 3, members: ['A', 'B'] },
				{ styleSlot: 4, members: ['C'] }
			])
		).toBe('A, <i>B</i>, <b>A & B</b>, <i><b>C</b></i>');
	});

	it('keeps the serial ampersand only while no group is a unison group', () => {
		expect(
			serializeLegend([
				{ styleSlot: 1, members: ['A', 'B'] },
				{ styleSlot: 2, members: ['C'] }
			])
		).toBe('A & B, <i>C</i>');
		expect(
			serializeLegend([
				{ styleSlot: 1, members: ['A'] },
				{ styleSlot: 2, members: ['B'] },
				{ styleSlot: 3, members: ['Echo & The Glass'] }
			])
		).toBe('A, <i>B</i> & <b>Echo &amp; The Glass</b>');
	});

	it('escapes performer text while keeping generated member separators semantic', () => {
		expect(escapeLegendText(`A <B> & "C's"`)).toBe('A &lt;B&gt; &amp; &quot;C&#39;s&quot;');
		expect(serializeLegend([{ styleSlot: 2, members: ['Echo & The Glass', 'A <B>'] }])).toBe(
			'<i>Echo &amp; The Glass & A &lt;B&gt;</i>'
		);
	});
});
