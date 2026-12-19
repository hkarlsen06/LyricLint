import { describe, expect, it } from 'vitest';
import { linkScopeLine } from './link-scope.js';

const peers = ['Chorus 2', 'Outro'];

describe('linkScopeLine', () => {
	it('names the link before there is an answer to describe', () => {
		expect(linkScopeLine({ peers, sectionOnly: false }, false)).toBe(
			'Linked with Chorus 2 and Outro'
		);
	});

	// The audit's case: the Outro changed and nothing on screen had named it.
	it('names every section the answer also changes', () => {
		expect(
			linkScopeLine({ peers, reached: ['Chorus 2', 'Outro'], sectionOnly: false }, false)
		).toBe('Also changes Chorus 2 and Outro');
	});

	it('names the linked sections the answer leaves alone beside the ones it changes', () => {
		expect(linkScopeLine({ peers, reached: ['Chorus 2'], sectionOnly: false }, false)).toBe(
			'Also changes Chorus 2, not Outro'
		);
		expect(
			linkScopeLine(
				{ peers: ['Intro', ...peers], reached: ['Chorus 2'], sectionOnly: false },
				false
			)
		).toBe('Also changes Chorus 2, not Intro or Outro');
	});

	it('says so when the answer reaches no linked section', () => {
		expect(linkScopeLine({ peers, reached: [], sectionOnly: false }, false)).toBe(
			'Changes nothing in Chorus 2 or Outro'
		);
	});

	it('says what stays when the change is kept in this section', () => {
		expect(linkScopeLine({ peers, reached: ['Chorus 2', 'Outro'], sectionOnly: false }, true)).toBe(
			'Chorus 2 and Outro stay as they are'
		);
		expect(linkScopeLine({ peers: ['Chorus 2'], sectionOnly: false }, true)).toBe(
			'Chorus 2 stays as it is'
		);
	});

	it('gives the section mode the last word', () => {
		expect(linkScopeLine({ peers, reached: [], sectionOnly: true }, false)).toBe(
			'Editing this section only. Chorus 2 and Outro stay as they are.'
		);
	});

	it('lists three sections with their commas', () => {
		expect(
			linkScopeLine(
				{ peers: ['Chorus 2', 'Chorus 3', 'Outro'], reached: undefined, sectionOnly: false },
				false
			)
		).toBe('Linked with Chorus 2, Chorus 3, and Outro');
	});
});
