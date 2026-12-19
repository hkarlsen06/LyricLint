import { describe, expect, it } from 'vitest';
import { editingScopeLabel } from './scope.js';

const choruses = [1, 2, 3].map((ordinal) => ({ name: `Chorus ${ordinal}`, kind: 'chorus' }));

describe('the scope a phone states', () => {
	it('counts the linked sections by their own noun', () => {
		expect(
			editingScopeLabel({ members: choruses, reach: 2, local: false, keysDiffer: false })
		).toBe('Editing 3 choruses');
		expect(
			editingScopeLabel({
				members: [
					{ name: 'Refreng 1', kind: 'chorus' },
					{ name: 'Refreng 2', kind: 'chorus' }
				],
				reach: 1,
				local: false,
				keysDiffer: false
			})
		).toBe('Editing 2 choruses');
	});

	it('says how many of them the next key reaches when it is not all', () => {
		expect(
			editingScopeLabel({ members: choruses, reach: 1, local: false, keysDiffer: false })
		).toBe('Editing 2 of 3 choruses');
		expect(
			editingScopeLabel({ members: choruses, reach: 0, local: false, keysDiffer: false })
		).toBe('Editing 1 of 3 choruses');
	});

	it('calls mixed kinds sections', () => {
		expect(
			editingScopeLabel({
				members: [
					{ name: 'Intro', kind: 'intro' },
					{ name: 'Outro', kind: 'outro' }
				],
				reach: 1,
				local: false,
				keysDiffer: false
			})
		).toBe('Editing 2 sections');
	});

	it('names the mode while it is on, whatever the words share', () => {
		expect(editingScopeLabel({ members: choruses, reach: 0, local: true, keysDiffer: false })).toBe(
			'Editing this section only'
		);
	});

	it('says typing when deleting would land somewhere else', () => {
		expect(editingScopeLabel({ members: choruses, reach: 2, local: false, keysDiffer: true })).toBe(
			'Typing edits 3 choruses'
		);
	});
});
