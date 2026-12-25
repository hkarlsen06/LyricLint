import { redo, undo } from '@codemirror/commands';
import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseDocument } from '#lib/core/parser.js';
import type { Diagnostic } from '#lib/core/types.js';
import { performerRecords } from '#lib/rules/rule-test-utils.js';
import { resolveVoiceGroupRanges } from '#lib/ui/state/wiring.js';
import type { EditorDisplayContext } from './contracts.js';
import { createLyricEditor } from './create-editor.js';
import { editorRevisionField, setComposingEffect } from './extensions/editor-state.js';
import { lintDecorationField } from './extensions/lint-decorations.js';
import { markupDimField } from './extensions/markup-dim.js';
import { performerDecorationField } from './extensions/performer-decorations.js';
import { sectionGhostField } from './extensions/section-ghosts.js';

const text = '[Verse: Avery, <i>Blair</i>]\nA <i>song</i>\n\nChorus\nAnother line';
const cleanups: (() => void)[] = [];

function finding(from: number, to: number, message: string): Diagnostic {
	return {
		ruleId: 'test.rule',
		from,
		to,
		severity: 'warning',
		message,
		explanation: message,
		sourceIds: []
	};
}

function mount(initialText = text, given?: EditorDisplayContext) {
	const host = document.createElement('div');
	document.body.append(host);
	const parsed = parseDocument(initialText);
	const performers = performerRecords(['Avery', 'Blair']);
	const chorus = initialText.indexOf('Chorus');
	const context: EditorDisplayContext = given ?? {
		language: 'en',
		ruleSetVersion: 'context-test',
		parsed,
		performers,
		voiceGroups: resolveVoiceGroupRanges(parsed, performers),
		diagnostics: {
			revision: 0,
			items:
				chorus < 0
					? []
					: [
							{
								...finding(chorus, chorus + 'Chorus'.length, 'Use a section header.'),
								ruleId: 'section.header-prose'
							}
						]
		}
	};
	const callbacks = {
		onSnapshot: vi.fn(),
		onAssignRequest: vi.fn(),
		onSectionHeaderRequest: vi.fn(),
		onDiagnosticActivate: vi.fn<(diagnostic: Diagnostic) => void>(),
		onDiagnosticHover: vi.fn(),
		onDiagnosticReviewRequest: vi.fn(() => false),
		onAnnouncement: vi.fn()
	};
	const instance = createLyricEditor(host, { initialText, context, callbacks });
	cleanups.push(() => {
		instance.destroy();
		host.remove();
	});
	return { instance, context, callbacks };
}

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** Every carried mark in the state, in document order. */
function shown(state: EditorState) {
	const marks: { kind: string; from: number; to: number; look: string }[] = [];
	const sets = {
		lint: state.field(lintDecorationField).decorations,
		performer: state.field(performerDecorationField).decorations,
		dim: state.field(markupDimField),
		ghost: state.field(sectionGhostField)
	};
	for (const [kind, set] of Object.entries(sets)) {
		set.between(0, state.doc.length, (from, to, { spec }) => {
			marks.push({ kind, from, to, look: spec.class ?? spec.widget?.constructor.name ?? '' });
		});
	}
	state.field(performerDecorationField).gutterMarkers.between(0, state.doc.length, (from, to) => {
		marks.push({ kind: 'gutter', from, to, look: '' });
	});
	return marks;
}

/** What those marks came out as on screen, without the caret's own line. */
function drawn(view: EditorView) {
	return [
		...view.contentDOM.querySelectorAll(
			'.ll-diagnostic-range, .ll-diagnostic-badge, .ll-performer-highlight, .ll-syntax-dim, .ll-section-ghost'
		)
	].map(
		(element) => `${element.className}|${element.getAttribute('style')}|${element.textContent}`
	);
}

/** The context the shell would send: an exact parse, and findings of two shapes. */
function contextFor(state: EditorState, previous: EditorDisplayContext): EditorDisplayContext {
	const doc = state.doc.toString();
	const parsed = parseDocument(doc);
	const items = [...doc.matchAll(/o|\n\n|song|Chorus/gu)].map((match) =>
		finding(match.index, match.index + match[0].length, match[0])
	);
	return {
		...previous,
		parsed,
		voiceGroups: resolveVoiceGroupRanges(parsed, previous.performers),
		diagnostics: { revision: state.field(editorRevisionField), items }
	};
}

afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
});

describe('editor context updates', () => {
	it('keeps performer and syntax decoration when an ignored finding reveals a section helper', () => {
		const { instance, context } = mount();
		const previous = instance.view.state;
		expect(previous.field(sectionGhostField).size).toBe(0);
		instance.updateContext({ ...context, diagnostics: { revision: 0, items: [] } });
		const current = instance.view.state;

		expect(current.field(performerDecorationField)).toBe(previous.field(performerDecorationField));
		expect(current.field(markupDimField)).toBe(previous.field(markupDimField));
		expect(current.field(lintDecorationField).diagnostics).toEqual([]);
		expect(current.field(sectionGhostField).size).toBe(1);
		expect(current.doc.toString()).toBe(text);
	});

	it('updates performer colors without rebuilding syntax or diagnostic decoration', () => {
		const { instance, context } = mount();
		const previous = instance.view.state;
		instance.updateContext({
			...context,
			performers: context.performers.map((performer) => ({ ...performer, colorId: 'teal' }))
		});
		const current = instance.view.state;

		expect(current.field(performerDecorationField)).not.toBe(
			previous.field(performerDecorationField)
		);
		expect(current.field(markupDimField)).toBe(previous.field(markupDimField));
		expect(current.field(lintDecorationField)).toBe(previous.field(lintDecorationField));
	});

	it('carries settled marks through an edit and corrects them after a reversal', () => {
		const { instance, context } = mount();
		const original = shown(instance.view.state);
		instance.view.dispatch({ changes: { from: 0, insert: 'Intro\n\n' } });
		expect(shown(instance.view.state)).toEqual(
			original.map((mark) => ({ ...mark, from: mark.from + 7, to: mark.to + 7 }))
		);
		instance.view.dispatch({ changes: { from: 0, to: 7 } });

		// Reuse the exact same parse and performer payload: equal text does not
		// mean the carried display already reflects it.
		instance.updateContext({
			...context,
			diagnostics: { revision: 2, items: context.diagnostics!.items }
		});
		expect(shown(instance.view.state)).toEqual(original);
		expect(instance.view.state.doc.toString()).toBe(text);
	});

	it('takes carried marks down before they are painted when no refresh answers the edit', async () => {
		const { instance, context } = mount();
		instance.view.dispatch({ changes: { from: 8, to: 12 } });
		expect(shown(instance.view.state)).not.toEqual([]);
		await frame();
		expect(shown(instance.view.state)).toEqual([]);

		// The refresh that comes late still draws everything, once.
		const parsed = parseDocument(instance.view.state.doc.toString());
		instance.updateContext({
			...context,
			parsed,
			voiceGroups: resolveVoiceGroupRanges(parsed, context.performers),
			diagnostics: { revision: 1, items: [] }
		});
		const refreshed = shown(instance.view.state);
		expect(refreshed.length).toBeGreaterThan(0);
		await frame();
		expect(shown(instance.view.state)).toEqual(refreshed);
	});

	it('clears the marks when one edit writes in very many places', () => {
		const lines = 80;
		const { instance } = mount(`[Verse: Avery]\n${'A <i>song</i>\n'.repeat(lines)}`);
		const everyLine = (count: number) =>
			Array.from({ length: count }, (_, line) => ({
				from: instance.view.state.doc.line(line + 2).from,
				insert: 'x'
			}));
		instance.view.dispatch({ changes: everyLine(64) });
		expect(shown(instance.view.state)).not.toEqual([]);
		instance.view.dispatch({ changes: everyLine(65) });
		expect(shown(instance.view.state)).toEqual([]);
	});

	it('drops carried underlines when the refresh brings findings for an older text', () => {
		const { instance, context } = mount();
		instance.view.dispatch({ changes: { from: 0, to: 1 } });
		expect(instance.view.state.field(lintDecorationField).decorations.size).toBe(1);
		instance.updateContext({ ...context, diagnostics: { ...context.diagnostics!, revision: 0 } });
		expect(instance.view.state.field(lintDecorationField).decorations.size).toBe(0);
	});

	it('leaves a composition its marks until the refresh it is holding back', async () => {
		const { instance } = mount();
		const { view } = instance;
		view.dispatch({ effects: setComposingEffect.of(true) });
		view.dispatch({ changes: { from: text.length, insert: '´' } });
		const carried = shown(view.state);
		await frame();
		await frame();
		expect(shown(view.state)).toEqual(carried);
		expect(carried.length).toBeGreaterThan(0);
	});

	it('answers no press or rest on a mark between an edit and its refresh', async () => {
		const { instance, context, callbacks } = mount('Two flaws here\n\n[Verse]\nMore');
		const { view } = instance;
		const items = [finding(0, 3, 'first'), finding(4, 9, 'second')];
		instance.updateContext({ ...context, diagnostics: { revision: 0, items } });
		const badge = view.dom.querySelector<HTMLElement>('.ll-diagnostic-badge')!;
		const menu = view.dom.querySelector<HTMLElement>('.ll-diagnostic-cluster-menu')!;
		badge.click();
		expect(menu.hidden).toBe(false);
		const rest = { bubbles: true, buttons: 0 };
		callbacks.onDiagnosticReviewRequest.mockClear();
		view.dispatch({ changes: { from: 0, insert: 'x' } });

		expect(view.dom.querySelector('.ll-diagnostic-badge')).toBe(badge);
		menu.querySelector<HTMLElement>('.ll-diagnostic-cluster-item')!.click();
		badge.focus();
		badge.click();
		expect(menu.hidden).toBe(true);
		for (const underline of view.dom.querySelectorAll('.ll-diagnostic-range')) {
			underline.dispatchEvent(new MouseEvent('mousemove', rest));
			underline.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		}
		view.dom.querySelector<HTMLElement>('.ll-section-ghost-button')!.click();
		await new Promise((resolve) => setTimeout(resolve, 200));

		expect(callbacks.onDiagnosticActivate).not.toHaveBeenCalled();
		expect(callbacks.onDiagnosticHover).not.toHaveBeenCalled();
		expect(callbacks.onDiagnosticReviewRequest).not.toHaveBeenCalled();
		expect(callbacks.onSectionHeaderRequest).not.toHaveBeenCalled();
	});

	it('drops a rest on an underline that an edit interrupts', async () => {
		const { instance, context, callbacks } = mount('Two flaws here');
		const { view } = instance;
		const items = [finding(0, 3, 'first')];
		instance.updateContext({ ...context, diagnostics: { revision: 0, items } });
		view.dom
			.querySelector('.ll-diagnostic-range')!
			.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 0 }));
		view.dispatch({ changes: { from: 0, insert: 'x' } });
		await new Promise((resolve) => setTimeout(resolve, 200));
		expect(callbacks.onDiagnosticHover).not.toHaveBeenCalled();
	});

	it('closes an open count menu on an edit below it and answers from the new findings', () => {
		const { instance, context, callbacks } = mount('Two flaws here\nMore');
		const { view } = instance;
		const items = () => [finding(0, 3, 'first'), finding(4, 9, 'second')];
		instance.updateContext({ ...context, diagnostics: { revision: 0, items: items() } });
		view.dom.querySelector<HTMLElement>('.ll-diagnostic-badge')!.click();
		view.dispatch({ changes: { from: view.state.doc.length, insert: '!' } });
		const fresh = items();
		instance.updateContext({ ...context, diagnostics: { revision: 1, items: fresh } });

		expect(view.dom.querySelector<HTMLElement>('.ll-diagnostic-cluster-menu')!.hidden).toBe(true);
		view.dom.querySelector<HTMLElement>('.ll-diagnostic-badge')!.click();
		view.dom.querySelector<HTMLElement>('.ll-diagnostic-cluster-item')!.click();
		expect(callbacks.onDiagnosticActivate.mock.lastCall?.[0]).toBe(fresh[0]);
	});

	// The guarantee the carried marks rest on: whatever an edit did, the refresh
	// leaves exactly what a newly opened editor draws for the same text.
	it.each([1, 2, 3, 4])('matches a new editor after every edit (seed %i)', (seed) => {
		let value = seed;
		const random = (below: number) => {
			value = (value * 48271) % 2147483647;
			return value % below;
		};
		const { instance, context } = mount();
		const { view } = instance;
		const inserts = [
			'',
			'x',
			' ',
			'\n',
			'\n\n',
			'<i>oh</i>',
			'[Chorus: Blair]\nPasted\n',
			'<',
			']'
		];
		for (let step = 0; step < 60; step += 1) {
			const length = view.state.doc.length;
			const marks = shown(view.state);
			const kind = random(8);
			if (kind === 0) undo(view);
			else if (kind === 1) redo(view);
			else if (kind === 2 && length > 8) {
				// Several places at once, as Replace all and a linked mirror write.
				const third = Math.floor(length / 3);
				view.dispatch({
					changes: [0, 1, 2].map((part) => ({
						from: part * third,
						to: part * third + random(third),
						insert: inserts[random(inserts.length)]
					}))
				});
			} else {
				// Both edges and the inside of a real mark, or anywhere.
				const mark = marks[random(Math.max(1, marks.length))];
				const span =
					mark && kind < 6
						? [
								{ from: mark.from, to: mark.from },
								{ from: mark.to, to: mark.to },
								{ from: mark.from, to: mark.to },
								{ from: (mark.from + mark.to) >> 1, to: mark.to }
							][random(4)]!
						: { from: random(length + 1), to: length };
				view.dispatch({
					changes: {
						from: span.from,
						to: Math.min(span.to, span.from + 24),
						insert: inserts[random(inserts.length)]
					}
				});
			}
			const refreshed = contextFor(view.state, context);
			instance.updateContext(refreshed);
			const doc = view.state.doc.toString();
			const fresh = mount(doc, {
				...refreshed,
				diagnostics: { ...refreshed.diagnostics!, revision: 0 }
			});
			expect(shown(view.state), `step ${step}`).toEqual(shown(fresh.instance.view.state));
			expect(drawn(view), `step ${step}`).toEqual(drawn(fresh.instance.view));
			cleanups.pop()!();
		}
	});
});
