import { history, redo, undo } from '@codemirror/commands';
import { ChangeSet, EditorState, Text, type Transaction } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { alignPassages, type PassageMember } from '#lib/core/link-passages.js';
import type { TextEdit, TextRange } from '#lib/core/types.js';
import {
	applyOnlyHereAnnotation,
	linkHolesField,
	sectionLinkCompositionField,
	sectionLinkField,
	sectionLinkHistory,
	sectionLinkMirror,
	sectionPassageField,
	setSectionLinkEffect,
	typeOnlyHereField
} from './extensions/section-links.js';
import {
	applyPassageTransfer,
	detachPassageRange,
	mapPassageState,
	passageTargets,
	type PassageState
} from '#lib/core/passage-targets.js';

function fixture(bodies: string[]) {
	let text = '';
	const parts = bodies.map((body, index) => {
		const header = text.length;
		text += `[Part ${index + 1}]\n`;
		const from = text.length;
		text += `${body}\n\n`;
		return { header, from, text: body };
	});
	return {
		text,
		headers: parts.map((part) => part.header),
		links: { passages: alignPassages(parts), detached: [] } as PassageState
	};
}

type Fixture = ReturnType<typeof fixture>;

function apply(state: Fixture, edits: TextEdit[], transfer?: PassageMember[]): Fixture {
	const sorted = [...edits].sort((a, b) => a.from - b.from || a.to - b.to);
	const changes = ChangeSet.of(sorted, state.text.length);
	const text = changes.apply(Text.of(state.text.split('\n'))).toString();
	let links = mapPassageState(state.links, changes, sorted, state.text, text);
	if (transfer) links = applyPassageTransfer(links, changes, transfer);
	for (const passage of links.passages) {
		expect(new Set(passage.members.map((member) => text.slice(member.from, member.to))).size).toBe(
			1
		);
		expect(new Set(passage.members.map((member) => member.header)).size).toBe(
			passage.members.length
		);
	}
	return { text, headers: state.headers.map((header) => changes.mapPos(header, 1)), links };
}

function edit(
	state: Fixture,
	index: number,
	before: string,
	insert: string,
	insertion = false
): Fixture {
	const header = state.headers[index]!;
	const found = state.text.indexOf(before, header);
	expect(found).toBeGreaterThanOrEqual(header);
	const from = found + (insertion ? before.length : 0);
	const to = insertion ? from : from + before.length;
	const targets = passageTargets(state.links, state.text, header, { from, to });
	return apply(
		state,
		[
			{ from, to, insert },
			...targets.map((target) => ({ from: target.from, to: target.to, insert }))
		],
		targets.length > 0 ? [{ header, from, to }, ...targets] : undefined
	);
}

/**
 * Press keys one at a time, as the mirror plans them. The first key replaces `range`; each
 * later key lands at the caret the previous one left, which is the run the editor tracks.
 */
function type(state: Fixture, index: number, range: TextRange, keys: string) {
	let { from, to } = range;
	for (const key of keys) {
		const header = state.headers[index]!;
		const targets = passageTargets(state.links, state.text, header, { from, to }, key);
		const offset = from - header + key.length;
		state = apply(
			state,
			[
				{ from, to, insert: key },
				...targets.map((target) => ({ from: target.from, to: target.to, insert: key }))
			],
			targets.length > 0 ? [{ header, from, to }, ...targets] : undefined
		);
		from = to = state.headers[index]! + offset;
		state.links = { ...state.links, run: from };
	}
	return { state, caret: from };
}

/** The caret left and came back: no run remains, only the text and its passages. */
function caretMoved(state: Fixture): Fixture {
	return { ...state, links: { passages: state.links.passages, detached: state.links.detached } };
}

/** Backspace from `caret`, as the mirror plans it. The caret keeps the run. */
function backspace(state: Fixture, index: number, caret: number, presses = 1) {
	for (let press = 0; press < presses; press++) {
		const header = state.headers[index]!;
		const typed = { from: caret - 1, to: caret };
		const targets = passageTargets(state.links, state.text, header, typed);
		const offset = typed.from - header;
		state = apply(
			state,
			[{ ...typed, insert: '' }, ...targets.map((target) => ({ ...target, insert: '' }))],
			targets.length > 0 ? [{ header, ...typed }, ...targets] : undefined
		);
		caret = state.headers[index]! + offset;
		state.links = { ...state.links, run: caret };
	}
	return { state, caret };
}

/** Words typed into one copy with `Edit this section only` on: local text and its exclusion. */
function typedOnlyHere(state: Fixture, index: number, at: number, words: string): Fixture {
	const typed = apply(state, [{ from: at, to: at, insert: words }]);
	typed.links = detachPassageRange(typed.links, {
		header: typed.headers[index]!,
		from: at,
		to: at + words.length
	});
	return typed;
}

/** The text of every explicit local range, in document order. */
function localWords(state: Fixture): string[] {
	return state.links.detached.map((member) => state.text.slice(member.from, member.to));
}

const AFTERGLOW = 'Carry me home through the afterglow';

/** Three linked choruses; only the third trails one line with its own ad-lib. */
function choruses(): Fixture {
	const shared = `First line\n${AFTERGLOW}\nLast line`;
	return fixture([shared, shared, `First line\n${AFTERGLOW} (Oh-oh)\nLast line`]);
}

/** Three identical linked choruses; the third then gains an ad-lib typed only there. */
function chorusesWithLocalAdLib(words = ' (Oh-oh)', atLineStart = false): Fixture {
	const shared = `First line\n${AFTERGLOW}\nLast line`;
	const linked = fixture([shared, shared, shared]);
	const line = linked.text.indexOf(AFTERGLOW, linked.headers[2]);
	return typedOnlyHere(linked, 2, atLineStart ? line : line + AFTERGLOW.length, words);
}

const OWN_LINE = 'Yeah, Oh oh oh';

/**
 * Linked choruses ending `Oh oh oh`. The first opens that line with a word of its own, and
 * the third then trails it with words typed only there, which leaves the others a stored
 * empty position at their own line ends.
 */
function chorusesWithOwnOpening(copies = 3): Fixture {
	const shared = 'la la la\nOh oh oh';
	const linked = fixture([`la la la\n${OWN_LINE}`, ...Array<string>(copies - 1).fill(shared)]);
	const end = linked.text.indexOf('Oh oh oh', linked.headers[2]) + 'Oh oh oh'.length;
	return typedOnlyHere(linked, 2, end, ' (Hey)');
}

function body(state: Fixture, index: number): string {
	const from = state.text.indexOf('\n', state.headers[index]) + 1;
	return state.text.slice(from, state.headers[index + 1] ?? state.text.length).trimEnd();
}

describe('stored passage edits', () => {
	it('keeps appending to a shared word linked before a local comma and ad-lib', () => {
		let state = fixture([
			'drikker vin i et badekar',
			'vin i et badekar, ri-ri',
			'drikker vin i et badekar'
		]);
		state = edit(state, 0, 'badekar', 's', true);
		expect(body(state, 0)).toBe('drikker vin i et badekars');
		expect(body(state, 1)).toBe('vin i et badekars, ri-ri');
		state = edit(state, 1, 'badekars', 'et', true);
		expect(body(state, 0)).toBe('drikker vin i et badekarset');
		expect(body(state, 2)).toBe('drikker vin i et badekarset');
	});

	it('gives a whole typed rewrite to every copy that received its first key', () => {
		let state = choruses();
		const from = state.text.indexOf(AFTERGLOW);
		({ state } = type(state, 0, { from, to: from + AFTERGLOW.length }, 'Take me back'));
		expect(body(state, 0)).toBe('First line\nTake me back\nLast line');
		expect(body(state, 1)).toBe('First line\nTake me back\nLast line');
		// The space after `Take` leaves the caret between the rewritten words and a line
		// break only the first two copies share. The run stays with the words.
		expect(body(state, 2)).toBe('First line\nTake me back (Oh-oh)\nLast line');
	});

	it('resumes the rewrite in every copy from a caret placed after its trailing space', () => {
		const linked = choruses();
		const from = linked.text.indexOf(AFTERGLOW);
		const begun = type(linked, 0, { from, to: from + AFTERGLOW.length }, 'Take ');
		const at = { from: begun.caret, to: begun.caret };
		const { state } = type(caretMoved(begun.state), 0, at, 'me back');
		expect(body(state, 1)).toBe('First line\nTake me back\nLast line');
		expect(body(state, 2)).toBe('First line\nTake me back (Oh-oh)\nLast line');
	});

	it('keeps a run with its own copies where neither neighbour reaches all of the other’s', () => {
		const shared = `First line\n${AFTERGLOW}\nLast line`;
		let state = fixture([
			shared,
			shared,
			`First line\n${AFTERGLOW} (Oh-oh)\nLast line`,
			'First line\nCarry me far through the afterglow\nLast line'
		]);
		const from = state.text.indexOf(AFTERGLOW);
		({ state } = type(state, 0, { from, to: from + AFTERGLOW.length }, 'Take me back'));
		expect(body(state, 1)).toBe('First line\nTake me back\nLast line');
		expect(body(state, 2)).toBe('First line\nTake me back (Oh-oh)\nLast line');
		// The fourth copy words the line differently, so the rewrite never reached it.
		// It still shares the line break, and must not collect the rest of the run.
		expect(body(state, 3)).toBe('First line\nCarry me far through the afterglow\nLast line');
	});

	it('puts a line typed after a line end below a recipient’s own trailing words', () => {
		let state = choruses();
		const at = state.text.indexOf(AFTERGLOW) + AFTERGLOW.length;
		({ state } = type(state, 0, { from: at, to: at }, '\nBrand new line'));
		const added = `First line\n${AFTERGLOW}\nBrand new line\nLast line`;
		expect(body(state, 0)).toBe(added);
		expect(body(state, 1)).toBe(added);
		expect(body(state, 2)).toBe(`First line\n${AFTERGLOW} (Oh-oh)\nBrand new line\nLast line`);
	});

	it('fills the blank line a typed break left, from a caret placed on it later', () => {
		const linked = choruses();
		const lineEnd = linked.text.indexOf(AFTERGLOW) + AFTERGLOW.length;
		const broken = type(linked, 0, { from: lineEnd, to: lineEnd }, '\n');
		const at = { from: broken.caret, to: broken.caret };
		const { state } = type(caretMoved(broken.state), 0, at, 'Brand new line');
		expect(body(state, 2)).toBe(`First line\n${AFTERGLOW} (Oh-oh)\nBrand new line\nLast line`);
	});

	it('takes the typed line break back out of every copy it reached', () => {
		let state = choruses();
		const before = state.text;
		const at = state.text.indexOf(AFTERGLOW) + AFTERGLOW.length;
		({ state } = type(state, 0, { from: at, to: at }, '\n'));
		// Backspace removes the one character before the caret: the new break.
		const typed = { from: at, to: at + 1 };
		const targets = passageTargets(state.links, state.text, state.headers[0]!, typed);
		expect(targets).toHaveLength(2);
		state = apply(
			state,
			[{ ...typed, insert: '' }, ...targets.map((target) => ({ ...target, insert: '' }))],
			[{ header: state.headers[0]!, ...typed }, ...targets]
		);
		expect(state.text).toBe(before);
	});

	it('keeps a line break before words the source sings on its next line', () => {
		let state = fixture(['afterglow\nOh-oh yeah', 'afterglow Oh-oh\nyeah']);
		const at = state.text.indexOf('afterglow') + 'afterglow'.length;
		({ state } = type(state, 0, { from: at, to: at }, '\n'));
		expect(body(state, 0)).toBe('afterglow\n\nOh-oh yeah');
		expect(body(state, 1)).toBe('afterglow\n Oh-oh\nyeah');
	});

	it('fills a blank line from a newly placed caret in the copies that share the break below it', () => {
		let state = choruses();
		const at = state.text.indexOf('Last line');
		({ state } = type(state, 0, { from: at, to: at }, '\n'));
		// Moving the caret up onto the blank line ends the run: ownership is read
		// from the text again, and the break below the caret reached all three.
		({ state } = type(caretMoved(state), 0, { from: at, to: at }, 'New'));
		expect(body(state, 0)).toBe(`First line\n${AFTERGLOW}\nNew\nLast line`);
		expect(body(state, 2)).toBe(`First line\n${AFTERGLOW} (Oh-oh)\nNew\nLast line`);
	});

	it('assigns an insertion after a supplementary Unicode letter to its word, not the local punctuation', () => {
		let state = fixture(['hold 𐐀, stay', 'hold 𐐀, stay', 'hold 𐐀! stay']);
		state = edit(state, 0, '𐐀', 's', true);
		expect(body(state, 2)).toBe('hold 𐐀s! stay');
	});

	it('keeps repeated corrections linked without re-aligning the changed words', () => {
		let state = fixture(['i et badekar', 'i et badekar', 'i et badekar, ri-ri']);
		state = edit(state, 0, 'badekar', 'badeker');
		state = edit(state, 1, 'badeker', 'badekar');
		expect(body(state, 0)).toBe('i et badekar');
		expect(body(state, 2)).toBe('i et badekar, ri-ri');
	});

	it('retains empty shared positions after deleting a whole shared passage', () => {
		let state = fixture(['badekar', 'badekar']);
		state = edit(state, 0, 'badekar', '');
		expect(body(state, 0)).toBe('');
		expect(body(state, 1)).toBe('');
		const at = state.text.indexOf('\n') + 1;
		const targets = passageTargets(state.links, state.text, state.headers[0]!, {
			from: at,
			to: at
		});
		expect(targets).toHaveLength(1);
		state = apply(state, [
			{ from: at, to: at, insert: 'badekar' },
			...targets.map((target) => ({ ...target, insert: 'badekar' }))
		]);
		expect(body(state, 0)).toBe('badekar');
		expect(body(state, 1)).toBe('badekar');
	});

	it('detaches one occurrence while retaining untouched peers and shared text on both sides', () => {
		let state = fixture([
			'hold me close tonight',
			'hold me close tonight',
			'hold me close tonight'
		]);
		const from = state.text.indexOf('close');
		state.links = detachPassageRange(state.links, {
			header: state.headers[0]!,
			from,
			to: from + 5
		});
		state = apply(state, [{ from, to: from + 5, insert: 'tight' }]);
		state = edit(state, 1, 'close', 'near');
		expect(body(state, 0)).toBe('hold me tight tonight');
		expect(body(state, 2)).toBe('hold me near tonight');
		state = edit(state, 0, 'tonight', 'forever');
		expect(body(state, 2)).toBe('hold me near forever');
	});

	it('carries a replacement across membership boundaries only to peers sharing its whole range', () => {
		let state = fixture([
			'same opening\nchorus words\nsame ending',
			'same opening\nchorus words\nsame ending',
			'same opening\nother words\nsame ending'
		]);
		state = edit(state, 0, 'opening\nchorus', 'start\nrefrain');
		expect(body(state, 1)).toBe('same start\nrefrain words\nsame ending');
		expect(body(state, 2)).toBe('same opening\nother words\nsame ending');
		state = edit(state, 1, 'refrain', 'chorus');
		expect(body(state, 0)).toBe('same start\nchorus words\nsame ending');
	});

	it('retains one unambiguous insertion owner after deleting across membership boundaries', () => {
		let state = fixture([
			'same opening\nchorus words\nsame ending',
			'same opening\nchorus words\nsame ending',
			'same opening\nother words\nsame ending'
		]);
		state = edit(state, 0, 'opening\nchorus', '');
		state = edit(state, 1, 'same ', 'restored phrase', true);
		expect(body(state, 0)).toBe('same restored phrase words\nsame ending');
		expect(body(state, 2)).toBe('same opening\nother words\nsame ending');
	});

	it('keeps membership addresses current after unrelated edits before linked sections', () => {
		let state = fixture(['hold me close', 'hold me close']);
		state = apply(state, [{ from: 0, to: 0, insert: '[Intro]\nOther lyrics\n\n' }]);
		state = edit(state, 1, 'close', 'tight');
		expect(body(state, 0)).toBe('hold me tight');
	});

	it('does not translate across a peer’s intervening local wording', () => {
		const state = fixture(['hold me close tonight', 'hold me very close tonight']);
		const from = state.text.indexOf('me close');
		expect(
			passageTargets(state.links, state.text, state.headers[0]!, {
				from,
				to: from + 'me close'.length
			})
		).toEqual([]);
	});

	it('maps arbitrary local changes without stale equality, preserving the other peers', () => {
		let state = fixture([
			'hold me close tonight',
			'hold me close tonight',
			'hold me close tonight'
		]);
		const from = state.text.indexOf('close');
		state = apply(state, [{ from, to: from + 5, insert: 'far away' }]);
		state = edit(state, 1, 'close', 'near');
		expect(body(state, 0)).toBe('hold me far away tonight');
		expect(body(state, 2)).toBe('hold me near tonight');
		state = edit(state, 0, 'hold', 'keep');
		expect(body(state, 1)).toBe('keep me near tonight');
	});

	it('treats an explicit empty local boundary inside a replacement as a barrier to propagation', () => {
		const state = fixture(['hold me close', 'hold me close', 'hold me close']);
		const boundary = state.text.indexOf('close');
		state.links = detachPassageRange(state.links, {
			header: state.headers[0]!,
			from: boundary,
			to: boundary
		});
		const from = state.text.indexOf('me close');
		expect(
			passageTargets(state.links, state.text, state.headers[0]!, {
				from,
				to: from + 'me close'.length
			})
		).toEqual([]);
		expect(
			passageTargets(state.links, state.text, state.headers[0]!, { from: boundary, to: boundary })
		).toEqual([]);
	});

	it('does not insert into a peer’s explicit local boundary when only two copies remain', () => {
		const state = fixture(['hold me close', 'hold me close']);
		const boundary = state.text.indexOf('close');
		state.links = detachPassageRange(state.links, {
			header: state.headers[0]!,
			from: boundary,
			to: boundary
		});
		const peerPoint = state.text.indexOf('close', state.headers[1]);
		expect(
			passageTargets(state.links, state.text, state.headers[1]!, { from: peerPoint, to: peerPoint })
		).toEqual([]);
	});

	it('keeps a local boundary authoritative when deleting the shared character immediately before it', () => {
		let state = fixture(['hold me close', 'hold me close', 'hold me close']);
		const boundary = state.text.indexOf('close');
		state.links = detachPassageRange(state.links, {
			header: state.headers[0]!,
			from: boundary,
			to: boundary
		});
		const range = { from: boundary - 1, to: boundary };
		const targets = passageTargets(state.links, state.text, state.headers[0]!, range);
		expect(targets).toHaveLength(2);
		state = apply(
			state,
			[{ ...range, insert: '' }, ...targets.map((target) => ({ ...target, insert: '' }))],
			[{ header: state.headers[0]!, ...range }, ...targets]
		);
		expect(body(state, 0)).toBe('hold meclose');
		expect(body(state, 1)).toBe('hold meclose');
		expect(
			passageTargets(state.links, state.text, state.headers[0]!, {
				from: boundary - 1,
				to: boundary - 1
			})
		).toEqual([]);
		const peerPoint = state.text.indexOf('close', state.headers[1]);
		const peers = passageTargets(state.links, state.text, state.headers[1]!, {
			from: peerPoint,
			to: peerPoint
		});
		expect(peers.map((peer) => peer.header)).toEqual([state.headers[2]]);
	});

	it('carries a typed rewrite past the edge of an ad-lib typed only in one copy', () => {
		let state = chorusesWithLocalAdLib();
		const from = state.text.indexOf(AFTERGLOW);
		({ state } = type(state, 0, { from, to: from + AFTERGLOW.length }, 'Take me back'));
		expect(body(state, 0)).toBe('First line\nTake me back\nLast line');
		expect(body(state, 1)).toBe('First line\nTake me back\nLast line');
		// The first key replaces words all three share. The rest arrive where the
		// third copy's local words begin, and land before them.
		expect(body(state, 2)).toBe('First line\nTake me back (Oh-oh)\nLast line');
		// The local range took none of the run: it still holds the ad-lib alone.
		expect(localWords(state)).toEqual([' (Oh-oh)']);
	});

	it('keeps the ad-lib copy through Backspace to its edge and the key typed after', () => {
		let state = chorusesWithLocalAdLib();
		const from = state.text.indexOf(AFTERGLOW);
		let caret: number;
		({ state, caret } = type(state, 0, { from, to: from + AFTERGLOW.length }, 'Ta'));
		({ state, caret } = backspace(state, 0, caret));
		expect(body(state, 2)).toBe('First line\nT (Oh-oh)\nLast line');
		({ state, caret } = backspace(state, 0, caret));
		// Every copy has given up the whole rewrite, and the position stays theirs.
		expect(body(state, 0)).toBe('First line\n\nLast line');
		expect(body(state, 2)).toBe('First line\n (Oh-oh)\nLast line');
		({ state } = type(state, 0, { from: caret, to: caret }, 'Stay'));
		expect(body(state, 1)).toBe('First line\nStay\nLast line');
		expect(body(state, 2)).toBe('First line\nStay (Oh-oh)\nLast line');
		expect(localWords(state)).toEqual([' (Oh-oh)']);
	});

	it('refills the emptied position beside the ad-lib from a caret placed there later', () => {
		let state = chorusesWithLocalAdLib();
		const from = state.text.indexOf(AFTERGLOW);
		let caret: number;
		({ state, caret } = type(state, 0, { from, to: from + AFTERGLOW.length }, 'T'));
		({ state, caret } = backspace(state, 0, caret));
		({ state } = type(caretMoved(state), 0, { from: caret, to: caret }, 'Stay'));
		expect(body(state, 2)).toBe('First line\nStay (Oh-oh)\nLast line');
	});

	it('gives the ad-lib copy none of a run that starts as an insertion at its edge', () => {
		let state = chorusesWithLocalAdLib();
		const before = body(state, 2);
		const at = state.text.indexOf(AFTERGLOW) + AFTERGLOW.length;
		({ state } = type(state, 0, { from: at, to: at }, ' tonight'));
		// The other copies hold a position of their own where the ad-lib stands,
		// and that position owns the run from its first key.
		expect(body(state, 0)).toBe(`First line\n${AFTERGLOW} tonight\nLast line`);
		expect(body(state, 1)).toBe(body(state, 0));
		expect(body(state, 2)).toBe(before);
	});

	it('carries a rewrite, Backspace and the next key past local words that open the line', () => {
		let state = chorusesWithLocalAdLib('(Hey) ', true);
		const from = state.text.indexOf(AFTERGLOW);
		let caret: number;
		({ state, caret } = type(state, 0, { from, to: from + 'Carry'.length }, 'Ta'));
		expect(body(state, 2)).toBe('First line\n(Hey) Ta me home through the afterglow\nLast line');
		({ state, caret } = backspace(state, 0, caret, 2));
		expect(body(state, 2)).toBe('First line\n(Hey)  me home through the afterglow\nLast line');
		({ state } = type(state, 0, { from: caret, to: caret }, 'Hold'));
		expect(body(state, 0)).toBe('First line\nHold me home through the afterglow\nLast line');
		// The retyped word lands after the local words, where the shared ones begin.
		expect(body(state, 2)).toBe('First line\n(Hey) Hold me home through the afterglow\nLast line');
		expect(localWords(state)).toEqual(['(Hey) ']);
	});

	it('puts the line break of a run below the ad-lib and the next line below that', () => {
		let state = chorusesWithLocalAdLib();
		const from = state.text.indexOf(AFTERGLOW);
		({ state } = type(state, 0, { from, to: from + AFTERGLOW.length }, 'Take\nNew line'));
		expect(body(state, 0)).toBe('First line\nTake\nNew line\nLast line');
		expect(body(state, 2)).toBe('First line\nTake (Oh-oh)\nNew line\nLast line');
		expect(localWords(state)).toEqual([' (Oh-oh)']);
	});

	it('keeps the ad-lib’s edges local to its copy for a newly placed caret, and open to a run', () => {
		let state = chorusesWithLocalAdLib();
		const from = state.text.indexOf(AFTERGLOW);
		({ state } = type(state, 0, { from, to: from + AFTERGLOW.length }, 'Take'));
		state = caretMoved(state);
		const header = state.headers[2]!;
		const edge = state.text.indexOf(' (Oh-oh)', header);
		const end = edge + ' (Oh-oh)'.length;
		const peers = (run: number | undefined, at: number) =>
			passageTargets({ ...state.links, run }, state.text, header, { from: at, to: at }).map(
				(peer) => peer.header
			);
		for (const at of [edge, edge + 3, end]) expect(peers(undefined, at)).toEqual([]);
		// A run that reached the edge by writing the shared words goes on writing them.
		expect(peers(edge, edge)).toEqual([state.headers[0], state.headers[1]]);
		// It never reaches into the ad-lib, and no shared words end where the ad-lib ends.
		for (const at of [edge + 3, end]) expect(peers(at, at)).toEqual([]);
		// Typed from a newly placed caret, a letter joins the local words instead.
		state = apply(state, [{ from: edge, to: edge, insert: 'n' }]);
		expect(body(state, 0)).toBe('First line\nTake\nLast line');
		expect(body(state, 2)).toBe('First line\nTaken (Oh-oh)\nLast line');
		expect(localWords(state)).toEqual(['n (Oh-oh)']);
	});

	it('carries a rewrite typed in the ad-lib copy to the other copies, key by key', () => {
		let state = chorusesWithLocalAdLib();
		const word = state.text.indexOf('afterglow', state.headers[2]);
		let at = { from: word, to: word + 'afterglow'.length };
		let typed = '';
		for (const key of 'dawn') {
			const pressed = type(state, 2, at, key);
			state = pressed.state;
			at = { from: pressed.caret, to: pressed.caret };
			typed += key;
			// The first key replaces shared words. The rest arrive where this copy's
			// own ad-lib begins, and still belong to the words the run is writing.
			const line = `First line\nCarry me home through the ${typed}`;
			expect(body(state, 0), typed).toBe(`${line}\nLast line`);
			expect(body(state, 1), typed).toBe(`${line}\nLast line`);
			expect(body(state, 2), typed).toBe(`${line} (Oh-oh)\nLast line`);
			expect(localWords(state), typed).toEqual([' (Oh-oh)']);
		}
	});

	it('retypes in every copy a word Backspace removed from the ad-lib copy', () => {
		let state = chorusesWithLocalAdLib();
		let caret = state.text.indexOf('afterglow', state.headers[2]) + 'afterglow'.length;
		for (let press = 1; press <= 'afterglow'.length; press++) {
			({ state, caret } = backspace(state, 2, caret));
			const left = `First line\nCarry me home through the ${'afterglow'.slice(0, -press)}`;
			expect(body(state, 0), `Backspace ${press}`).toBe(`${left}\nLast line`);
			expect(body(state, 2), `Backspace ${press}`).toBe(`${left} (Oh-oh)\nLast line`);
		}
		let at = { from: caret, to: caret };
		let typed = '';
		for (const key of 'dawn') {
			const pressed = type(state, 2, at, key);
			state = pressed.state;
			at = { from: pressed.caret, to: pressed.caret };
			typed += key;
			const line = `First line\nCarry me home through the ${typed}`;
			expect(body(state, 0), typed).toBe(`${line}\nLast line`);
			expect(body(state, 1), typed).toBe(`${line}\nLast line`);
			expect(body(state, 2), typed).toBe(`${line} (Oh-oh)\nLast line`);
			expect(localWords(state), typed).toEqual([' (Oh-oh)']);
		}
	});

	it('refills from the ad-lib copy a position emptied at the ad-lib’s edge, caret placed later', () => {
		let state = chorusesWithLocalAdLib();
		let caret = state.text.indexOf('afterglow', state.headers[2]) + 'afterglow'.length;
		({ state, caret } = backspace(state, 2, caret, 2));
		expect(body(state, 0)).toBe('First line\nCarry me home through the aftergl\nLast line');
		({ state } = type(caretMoved(state), 2, { from: caret, to: caret }, 'ow'));
		expect(body(state, 0)).toBe(`First line\n${AFTERGLOW}\nLast line`);
		expect(body(state, 1)).toBe(body(state, 0));
		expect(body(state, 2)).toBe(`First line\n${AFTERGLOW} (Oh-oh)\nLast line`);
		expect(localWords(state)).toEqual([' (Oh-oh)']);
	});

	it('takes back and retypes the word after local words that open the line, from their copy', () => {
		let state = chorusesWithLocalAdLib('(Hey) ', true);
		const word = state.text.indexOf('Carry', state.headers[2]);
		let caret: number;
		({ state, caret } = type(state, 2, { from: word, to: word + 'Carry'.length }, 'Ta'));
		expect(body(state, 0)).toBe('First line\nTa me home through the afterglow\nLast line');
		({ state, caret } = backspace(state, 2, caret, 2));
		expect(body(state, 1)).toBe('First line\n me home through the afterglow\nLast line');
		expect(body(state, 2)).toBe('First line\n(Hey)  me home through the afterglow\nLast line');
		// The caret stands where the local words end, on the position all three emptied.
		({ state } = type(state, 2, { from: caret, to: caret }, 'Hold'));
		expect(body(state, 0)).toBe('First line\nHold me home through the afterglow\nLast line');
		expect(body(state, 1)).toBe(body(state, 0));
		expect(body(state, 2)).toBe('First line\n(Hey) Hold me home through the afterglow\nLast line');
		expect(localWords(state)).toEqual(['(Hey) ']);
	});

	it('keeps a run on an explicit local insertion point in the copy that holds it', () => {
		let state = chorusesWithLocalAdLib();
		// The ad-lib is deleted again where it was typed. Its insertion point stays local.
		const adLib = state.text.indexOf(' (Oh-oh)');
		state = apply(state, [{ from: adLib, to: adLib + ' (Oh-oh)'.length, insert: '' }]);
		expect(localWords(state)).toEqual(['']);
		const word = state.text.indexOf('afterglow', state.headers[2]);
		const begun = type(state, 2, { from: word, to: word + 'afterglow'.length }, 'd');
		// The first key replaced words all three share. A point has no outer edge
		// to land beside, so the next key belongs to the copy that holds it.
		expect(body(begun.state, 0)).toBe('First line\nCarry me home through the d\nLast line');
		const next = { from: begun.caret, to: begun.caret };
		expect(
			passageTargets(begun.state.links, begun.state.text, begun.state.headers[2]!, next)
		).toEqual([]);
	});

	it('still refuses a newly placed caret at the edge of another copy’s ad-lib', () => {
		const linked = chorusesWithLocalAdLib();
		const from = linked.text.indexOf(AFTERGLOW);
		const begun = type(linked, 0, { from, to: from + AFTERGLOW.length }, 'Take ');
		const at = { from: begun.caret, to: begun.caret };
		const moved = caretMoved(begun.state);
		expect(
			passageTargets(moved.links, moved.text, moved.headers[0]!, at).map((peer) => peer.header)
		).toEqual([moved.headers[1]]);
	});

	it('keeps an explicit local insertion point closed to a run from another copy', () => {
		let state = chorusesWithLocalAdLib();
		// The ad-lib is deleted again where it was typed. Its insertion point stays local.
		const adLib = state.text.indexOf(' (Oh-oh)');
		state = apply(state, [{ from: adLib, to: adLib + ' (Oh-oh)'.length, insert: '' }]);
		expect(localWords(state)).toEqual(['']);
		const from = state.text.indexOf(AFTERGLOW);
		const begun = type(state, 0, { from, to: from + AFTERGLOW.length }, 'T');
		// A point has no words to land beside, and storage cannot pair an emptied
		// position with it, so the documented precedence stands: the run stops here.
		const next = { from: begun.caret, to: begun.caret };
		expect(
			passageTargets(begun.state.links, begun.state.text, begun.state.headers[0]!, next).map(
				(peer) => peer.header
			)
		).toEqual([begun.state.headers[1]]);
		expect(localWords(begun.state)).toEqual(['']);
	});

	it('keeps every key of a rewrite in the one copy whose own words its first key replaced', () => {
		let state = chorusesWithOwnOpening();
		const line = state.text.indexOf(OWN_LINE);
		let at = { from: line, to: line + OWN_LINE.length };
		// The selection holds a word only this copy has, so the first key stays here.
		expect(passageTargets(state.links, state.text, state.headers[0]!, at)).toEqual([]);
		let typed = '';
		for (const key of 'New line') {
			const pressed = type(state, 0, at, key);
			state = pressed.state;
			at = { from: pressed.caret, to: pressed.caret };
			typed += key;
			// The selection ended on the position the first two copies stored. The
			// rewrite took it, so no later key follows it into the second copy.
			expect(body(state, 0), typed).toBe(`la la la\n${typed}`.trimEnd());
			expect(body(state, 1), typed).toBe('la la la\nOh oh oh');
			expect(body(state, 2), typed).toBe('la la la\nOh oh oh (Hey)');
		}
	});

	it('keeps a line retyped after its deletion in the copy that deleted it', () => {
		let state = chorusesWithOwnOpening();
		const line = state.text.indexOf(OWN_LINE);
		state = apply(state, [{ from: line, to: line + OWN_LINE.length, insert: '' }]);
		({ state } = type(state, 0, { from: line, to: line }, 'New line'));
		expect(body(state, 0)).toBe('la la la\nNew line');
		expect(body(state, 1)).toBe('la la la\nOh oh oh');
		expect(body(state, 2)).toBe('la la la\nOh oh oh (Hey)');
	});

	it('leaves the other copies paired where one copy rewrote its line alone', () => {
		let state = chorusesWithOwnOpening(4);
		const line = state.text.indexOf(OWN_LINE);
		({ state } = type(state, 0, { from: line, to: line + OWN_LINE.length }, 'New line'));
		// The second and fourth copies still hold the position the first gave up.
		const end = state.text.indexOf('Oh oh oh', state.headers[1]) + 'Oh oh oh'.length;
		({ state } = type(caretMoved(state), 1, { from: end, to: end }, ' yeah'));
		expect(body(state, 0)).toBe('la la la\nNew line');
		expect(body(state, 1)).toBe('la la la\nOh oh oh yeah');
		expect(body(state, 2)).toBe('la la la\nOh oh oh (Hey)');
		expect(body(state, 3)).toBe('la la la\nOh oh oh yeah');
	});

	it('still gives the retype to every copy a Backspace at a stored empty position reached', () => {
		let state = chorusesWithOwnOpening();
		let caret = state.text.indexOf(OWN_LINE) + OWN_LINE.length;
		({ state, caret } = backspace(state, 0, caret, 2));
		expect(body(state, 0)).toBe('la la la\nYeah, Oh oh');
		expect(body(state, 2)).toBe('la la la\nOh oh  (Hey)');
		// The mirrored Backspace replaced the stored position with one all three hold.
		({ state } = type(state, 0, { from: caret, to: caret }, 'ah'));
		expect(body(state, 0)).toBe('la la la\nYeah, Oh oh ah');
		expect(body(state, 1)).toBe('la la la\nOh oh ah');
		expect(body(state, 2)).toBe('la la la\nOh oh ah (Hey)');
	});

	it('does not reconnect an explicitly detached occurrence when its words happen to agree again', () => {
		let state = fixture(['hold me close', 'hold me close', 'hold me close']);
		const from = state.text.indexOf('close');
		state.links = detachPassageRange(state.links, {
			header: state.headers[0]!,
			from,
			to: from + 5
		});
		state = edit(state, 1, 'close', 'tight');
		state = edit(state, 1, 'tight', 'close');
		state = edit(state, 0, 'close', 'near');
		expect(body(state, 1)).toBe('hold me close');
		expect(body(state, 2)).toBe('hold me close');
	});
});

/**
 * Linked choruses on the editor's own passage field, mirror and history, without a view.
 * Every key is an undo step of its own, as when the writer pauses between keys.
 */
function linkedChoruses(lines: string[]) {
	const text = lines.map((line, index) => `[Chorus ${index + 1}]\n${line}`).join('\n\n');
	let state = EditorState.create({
		doc: text,
		extensions: [
			history({ newGroupDelay: 0 }),
			sectionLinkCompositionField,
			sectionLinkField,
			linkHolesField,
			sectionPassageField,
			typeOnlyHereField,
			sectionLinkHistory,
			sectionLinkMirror()
		]
	});
	const target = {
		get state() {
			return state;
		},
		dispatch(transaction: Transaction) {
			state = transaction.state;
		}
	};
	const headers = lines.map((_line, index) => text.indexOf(`[Chorus ${index + 1}]`));
	target.dispatch(state.update({ effects: setSectionLinkEffect.of({ headers }) }));
	return {
		text: () => state.doc.toString(),
		/** Each chorus's lyric line. */
		lines: () =>
			state.doc
				.toString()
				.split('\n\n')
				.map((section) => section.slice(section.indexOf('\n') + 1)),
		run: () => state.field(sectionPassageField).run,
		select(anchor: number, head = anchor) {
			target.dispatch(state.update({ selection: { anchor, head } }));
		},
		/** One transaction per key, replacing the selection like the keyboard does. */
		type(keys: string) {
			for (const key of keys) {
				const { from, to } = state.selection.main;
				target.dispatch(
					state.update({
						changes: { from, to, insert: key },
						selection: { anchor: from + key.length },
						userEvent: 'input.type'
					})
				);
			}
		},
		/** Backspace over the selection. */
		erase() {
			const { from, to } = state.selection.main;
			target.dispatch(
				state.update({ changes: { from, to }, selection: { anchor: from }, userEvent: 'delete' })
			);
		},
		/** Words added to one copy alone, as `Edit this section only` records them. */
		typeOnlyHere(at: number, words: string) {
			target.dispatch(
				state.update({
					changes: { from: at, insert: words },
					annotations: applyOnlyHereAnnotation.of({ from: at, to: at }),
					userEvent: 'input.type'
				})
			);
		},
		undo: () => undo(target),
		redo: () => redo(target)
	};
}

describe('the typing run across undo and redo', () => {
	it('retypes in every copy once undo has taken back the first key of a run', () => {
		const editor = linkedChoruses(['Oh Take me back', 'Yeah Take me back']);
		editor.select(editor.text().indexOf('Take'));
		editor.type('x');
		expect(editor.lines()).toEqual(['Oh xTake me back', 'Yeah xTake me back']);
		editor.undo();
		expect(editor.lines()).toEqual(['Oh Take me back', 'Yeah Take me back']);
		// No run stood here before `x`, so none stands here now: the next key reads
		// the words beside the caret, as `x` did.
		expect(editor.run()).toBeUndefined();
		editor.type('y');
		expect(editor.lines()).toEqual(['Oh yTake me back', 'Yeah yTake me back']);
		editor.type('z');
		expect(editor.lines()).toEqual(['Oh yzTake me back', 'Yeah yzTake me back']);
	});

	it('keeps a retyped key in the one copy whose own words the run began over', () => {
		const editor = linkedChoruses(['Oh Take me back', 'Yeah Take me back']);
		const own = editor.text().indexOf('Oh ');
		editor.select(own, own + 'Oh '.length);
		editor.type('Ah x');
		expect(editor.lines()).toEqual(['Ah xTake me back', 'Yeah Take me back']);
		editor.undo();
		expect(editor.lines()).toEqual(['Ah Take me back', 'Yeah Take me back']);
		// The caret stands before a shared word, in the run `Ah ` left there.
		editor.type('y');
		expect(editor.lines()).toEqual(['Ah yTake me back', 'Yeah Take me back']);
	});

	it('carries a retyped key past another copy’s ad-lib like the key undo took back', () => {
		const editor = linkedChoruses(['Take me back', 'Take me back', 'Take me back']);
		editor.typeOnlyHere(editor.text().length, ' (Oh-oh)');
		expect(editor.lines()).toEqual(['Take me back', 'Take me back', 'Take me back (Oh-oh)']);
		const line = editor.text().indexOf('Take me back');
		editor.select(line, line + 'Take me back'.length);
		editor.type('Go x');
		expect(editor.lines()).toEqual(['Go x', 'Go x', 'Go x (Oh-oh)']);
		editor.undo();
		expect(editor.lines()).toEqual(['Go ', 'Go ', 'Go  (Oh-oh)']);
		editor.type('y');
		expect(editor.lines()).toEqual(['Go y', 'Go y', 'Go y (Oh-oh)']);
		editor.type('z');
		expect(editor.lines()).toEqual(['Go yz', 'Go yz', 'Go yz (Oh-oh)']);
	});

	it('continues the run in every copy after undo and redo of its last key', () => {
		const editor = linkedChoruses(['Take me back', 'Take me back', 'Take me back']);
		editor.typeOnlyHere(editor.text().length, ' (Oh-oh)');
		const line = editor.text().indexOf('Take me back');
		editor.select(line, line + 'Take me back'.length);
		editor.type('Go ');
		editor.undo();
		expect(editor.lines()).toEqual(['Go', 'Go', 'Go (Oh-oh)']);
		editor.redo();
		expect(editor.lines()).toEqual(['Go ', 'Go ', 'Go  (Oh-oh)']);
		editor.type('on');
		expect(editor.lines()).toEqual(['Go on', 'Go on', 'Go on (Oh-oh)']);
	});
});

describe('a line typed where a blank line ended a copy’s body', () => {
	it('keeps a line retyped among a copy’s own trailing lines out of the other copies', () => {
		const editor = linkedChoruses([
			'To the start\nla la la',
			'To the start\nla la la\nOne more time\nOwn last line'
		]);
		const before = editor.text();
		const line = before.indexOf('One more time');
		editor.select(line, line + 'One more time'.length);
		editor.erase();
		// The emptied line ends the second chorus's body above lines only it holds.
		editor.type('x');
		expect(editor.text()).toBe(before.replace('One more time', 'x'));
		editor.type('yz');
		expect(editor.text()).toBe(before.replace('One more time', 'xyz'));
	});

	it('still extends every copy with a line typed below the last one', () => {
		const editor = linkedChoruses(['To the start\nla la la', 'To the start\nla la la']);
		editor.select(editor.text().length);
		editor.type('\nNew');
		expect(editor.text()).toBe(
			'[Chorus 1]\nTo the start\nla la la\nNew\n\n[Chorus 2]\nTo the start\nla la la\nNew'
		);
	});
});
