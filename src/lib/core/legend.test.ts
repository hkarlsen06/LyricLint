import { describe, expect, it } from 'vitest';
import { parseLegend } from './legend.js';

describe('performer legends', () => {
	it('does not split an ambiguous ampersand performer name', () => {
		const raw = 'Echo & The Glass';
		const groups = parseLegend(raw, 7);

		expect(groups).toHaveLength(1);
		expect(groups[0]?.rawNameText).toBe(raw);
		expect(groups[0]?.ambiguousAmpersands[0]).toEqual({
			from: 12,
			to: 13,
			raw: '&'
		});
	});

	it('parses the documented chorus example exactly', () => {
		const header = '[Chorus: A, <i>B</i>, <b>A & B</b> & <i><b>C</b></i>]';
		const raw = header.slice('[Chorus: '.length, -1);
		const groups = parseLegend(raw, '[Chorus: '.length);

		expect(groups.map((group) => [group.styleSlot, group.rawNameText])).toEqual([
			[1, 'A'],
			[2, 'B'],
			[3, 'A & B'],
			[4, 'C']
		]);
		expect(groups[2]?.ambiguousAmpersands).toHaveLength(1);
		expect(groups[0]?.from).toBe('[Chorus: '.length);
	});
});
