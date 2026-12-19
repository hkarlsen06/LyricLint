import { page, userEvent } from 'vitest/browser';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ComponentProps } from 'svelte';
// Layout assertions need the real tokens: control heights, padding, and the
// card's max width all come from the design system.
import '#lib/ui/styles/global.css';
import type { PerformerRecord } from '#lib/core/types.js';
import PerformerPicker from './PerformerPicker.svelte';

/** Long names, as in a real roster, so the row runs out of room. */
function crowdedRoster(): PerformerRecord[] {
	return ['Leif Tore', 'Lars Ulrik', 'Leif Terje', 'Unresolved'].map((displayName, order) => ({
		id: displayName.toLocaleLowerCase(),
		displayName,
		normalizedKey: displayName.toLocaleLowerCase(),
		aliases: [],
		colorId: `color-${order}`,
		order
	}));
}

describe('PerformerPicker layout', () => {
	beforeAll(async () => {
		// Wide enough to stay clear of the narrow-viewport rule that wraps the
		// row; the overflow only happens while everything shares one line.
		await page.viewport(900, 600);
	});

	afterAll(async () => {
		await page.viewport(414, 896);
	});

	it('keeps the action button inside the card when the roster fills the row', async () => {
		// Regression: the actions box shrank under its own button, so the widest
		// label ("Remove formatting") hung outside the card's rounded edge. The
		// roster is the part that gives way: it wraps.
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: ['leif tore'],
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {},
			onAddPerformer: vi.fn()
		});
		// Deselecting the last performer swaps in the removal label, the widest one.
		await userEvent.click(page.getByRole('button', { name: 'Leif Tore' }));
		await expect.element(page.getByRole('button', { name: /Remove formatting/u })).toBeVisible();

		const card = document.querySelector<HTMLElement>('.picker');
		const action = document.querySelector<HTMLElement>('.actions button');
		expect(card).not.toBeNull();
		expect(action).not.toBeNull();
		const cardBox = card!.getBoundingClientRect();
		const actionBox = action!.getBoundingClientRect();
		expect(actionBox.right).toBeLessThanOrEqual(cardBox.right);
		expect(actionBox.left).toBeGreaterThanOrEqual(cardBox.left);
		// The chips take the squeeze instead: the roster wraps onto another row,
		// and every chip stays inside the card rather than scrolling out of view.
		const chips = [...document.querySelectorAll<HTMLElement>('.roster .chip')];
		expect(
			new Set(chips.map((chip) => Math.round(chip.getBoundingClientRect().top))).size
		).toBeGreaterThan(1);
		for (const chip of chips) {
			const chipBox = chip.getBoundingClientRect();
			expect(chipBox.right).toBeLessThanOrEqual(cardBox.right);
			expect(chipBox.left).toBeGreaterThanOrEqual(cardBox.left);
		}
	});

	it('renders the apply action as the canonical contrast tier, not a local pill', async () => {
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: ['leif tore'],
			allowRemoval: false,
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		const action = document.querySelector<HTMLElement>('.actions button');
		expect(action).not.toBeNull();
		// The tier comes from the global classes, not a scoped re-derivation.
		expect(action!.classList.contains('button')).toBe(true);
		expect(action!.classList.contains('button--contrast')).toBe(true);

		// The recipe matches controls.css exactly. The drifted local copy
		// (hover mixed toward transparent, pill silhouette) is gone.
		const probe = document.createElement('button');
		probe.className = 'button button--contrast';
		document.body.append(probe);
		const probeStyle = getComputedStyle(probe);
		const actionStyle = getComputedStyle(action!);
		expect(actionStyle.backgroundColor).toBe(probeStyle.backgroundColor);
		expect(actionStyle.color).toBe(probeStyle.color);
		expect(actionStyle.borderTopColor).toBe(probeStyle.borderTopColor);
		expect(actionStyle.borderTopLeftRadius).toBe(probeStyle.borderTopLeftRadius);
		probe.remove();

		// Pill radii belong to the categorical chips alone.
		const chip = document.querySelector<HTMLElement>('.roster .chip');
		expect(actionStyle.borderTopLeftRadius).not.toBe(getComputedStyle(chip!).borderTopLeftRadius);
	});

	it('places Add voice below Apply instead of among the voice chips', async () => {
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: ['leif tore'],
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {},
			onAddPerformer: vi.fn()
		});

		expect(document.querySelector('.roster__track')).toBeNull();
		expect(document.querySelector('.add-slot')).toBeNull();

		const roster = document.querySelector<HTMLElement>('.roster');
		const actions = document.querySelector<HTMLElement>('.actions');
		const apply = document.querySelector<HTMLButtonElement>('.apply');
		const add = document.querySelector<HTMLButtonElement>('.add-voice');
		const plus = add?.querySelector<SVGElement>('svg');
		expect(roster).not.toBeNull();
		expect(actions).not.toBeNull();
		expect(apply).not.toBeNull();
		expect(add).not.toBeNull();
		expect(plus).not.toBeNull();
		await new Promise(requestAnimationFrame);

		expect(roster!.contains(add)).toBe(false);
		expect(actions!.contains(add)).toBe(true);
		expect(add!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			apply!.getBoundingClientRect().bottom
		);
		expect(plus!.getBoundingClientRect().width).toBeGreaterThan(12);
	});

	it('keeps a roster that fits on a single line', async () => {
		await render(PerformerPicker, {
			performers: crowdedRoster().slice(0, 2),
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {},
			onAddPerformer: vi.fn()
		});

		const roster = document.querySelector<HTMLElement>('.roster');
		expect(roster).not.toBeNull();
		await new Promise(requestAnimationFrame);
		// Two voices and the Together switch that follows them.
		const controls = [...roster!.querySelectorAll<HTMLElement>('[data-picker-chip]')];
		expect(controls).toHaveLength(3);
		expect(
			new Set(
				controls.map((control) => {
					const box = control.getBoundingClientRect();
					return Math.round(box.top + box.height / 2);
				})
			).size
		).toBe(1);
	});

	it('explains when clearing the main performer cannot remove any formatting', async () => {
		const onApply = vi.fn();
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: ['leif tore'],
			removalAvailable: false,
			onApply,
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		await userEvent.click(page.getByRole('button', { name: 'Leif Tore' }));

		const action = page.getByRole('button', { name: 'Already plain text' });
		await expect.element(action).toBeDisabled();
		await expect
			.element(page.getByText('The main performer has no inline formatting to remove.'))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: /Remove formatting/u }))
			.not.toBeInTheDocument();
		expect(onApply).not.toHaveBeenCalled();
	});

	it('keeps Apply gated until the performer selection actually changes', async () => {
		const onApply = vi.fn();
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: ['leif tore'],
			onApply,
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		const apply = page.getByRole('button', { name: /Apply/u });
		await expect.element(apply).toBeDisabled();

		// Enter on the initially selected chip follows the same guarded path as
		// the button, so keyboard use cannot submit an unchanged assignment.
		await userEvent.keyboard('{Enter}');
		expect(onApply).not.toHaveBeenCalled();

		await userEvent.click(page.getByRole('button', { name: 'Lars Ulrik' }));
		await expect.element(apply).toBeEnabled();

		// Returning to the original set makes the action inert again.
		await userEvent.click(page.getByRole('button', { name: 'Leif Tore' }));
		await expect.element(apply).toBeDisabled();
		expect(onApply).not.toHaveBeenCalled();
	});

	it('does not show a keyboard hint beneath the picker', async () => {
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		expect(page.getByText(/Alt\+P|Esc cancels|focus returns to editor/u).query()).toBeNull();
	});
});

describe('PerformerPicker dismissal', () => {
	/** Something to press that is unmistakably not part of the picker. */
	function outside(): HTMLButtonElement {
		const button = document.createElement('button');
		button.type = 'button';
		button.textContent = 'Elsewhere';
		button.dataset.outside = '';
		// Pinned to a corner so the picker cannot sit under the pointer instead.
		button.style.cssText = 'position: fixed; right: 0; bottom: 0; z-index: 100;';
		document.body.append(button);
		return button;
	}

	afterEach(() => {
		for (const node of document.querySelectorAll('[data-outside]')) {
			node.remove();
		}
	});

	it('cancels on a press outside, without pulling focus back to the editor', async () => {
		const onCancel = vi.fn();
		const returnFocus = vi.fn();
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			onApply: vi.fn(),
			onCancel,
			returnFocus
		});

		await userEvent.click(outside());

		expect(onCancel).toHaveBeenCalledTimes(1);
		// The press already chose where the user is working; returning focus here
		// would drag the caret out of it.
		expect(returnFocus).not.toHaveBeenCalled();
	});

	// The card that opens itself off a pointer selection has been asked for
	// nothing, so it leaves the caret where the user put it, and drops the `↵`
	// with it, because Enter then belongs to the document rather than to this
	// card. `EditorPane.svelte.test.ts` pins the same pair end to end.
	it('takes no focus and promises no Enter when it opened uninvited', async () => {
		const elsewhere = outside();
		elsewhere.focus();
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			takesFocus: false,
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: vi.fn()
		});

		expect(document.activeElement).toBe(elsewhere);
		expect(document.querySelector('.apply__key')).toBeNull();
	});

	it('takes the focus and offers Enter when the press asked for it', async () => {
		outside().focus();
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: vi.fn()
		});

		expect(document.activeElement).toBe(document.querySelector('[data-picker-chip]'));
		expect(document.querySelector('.apply__key')).not.toBeNull();
	});

	it('stays open while the pointer works inside the card', async () => {
		const onCancel = vi.fn();
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			onApply: vi.fn(),
			onCancel,
			returnFocus: vi.fn()
		});

		await userEvent.click(page.getByRole('button', { name: 'Leif Tore' }));

		expect(onCancel).not.toHaveBeenCalled();
	});
});

describe('PerformerPicker selection state', () => {
	beforeAll(async () => {
		await page.viewport(900, 600);
	});

	afterAll(async () => {
		await page.viewport(414, 896);
	});

	it('carries selection on the chip itself rather than on a glyph appended to it', async () => {
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: [],
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		const chip = () => document.querySelectorAll<HTMLElement>('[data-picker-chip]')[0];
		const restingWidth = chip().getBoundingClientRect().width;
		// Read as strings, never held as a `CSSStyleDeclaration`: that object is a
		// *live* view of the element, so a "before" kept across the press reports
		// the state after it and the comparison below passes against itself.
		const restingBackground = getComputedStyle(chip()).backgroundColor;
		const restingBorder = getComputedStyle(chip()).borderTopColor;
		// Nothing is drawn behind an unpicked chip, so the fill below is a real
		// presence-against-absence rather than one tone against another.
		expect(restingBackground).toBe('rgba(0, 0, 0, 0)');

		await userEvent.click(page.getByRole('button', { name: 'Leif Tore' }));

		expect(chip().getAttribute('aria-pressed')).toBe('true');
		// Two cues, both surviving a greyscale print: a fill arrives, and the
		// border leaves the neutral control token for the performer's own colour.
		expect(getComputedStyle(chip()).backgroundColor).not.toBe(restingBackground);
		expect(getComputedStyle(chip()).borderTopColor).not.toBe(restingBorder);

		// The check glyph is gone. It is the reason this test measures width at
		// all: appended after the name, it grew the chip on being pressed and
		// shifted every chip after it along a row the pointer is working through.
		expect(chip().querySelector('svg')).toBeNull();
		expect(Math.abs(chip().getBoundingClientRect().width - restingWidth)).toBeLessThan(0.5);
	});
});

/*
 * The chips lit on open say who sings the passage now. A press on another
 * performer used to add to them, so giving an ad-lib to the other singer wrote
 * a joint voice unless every lit chip was unpressed first. One press is the
 * answer; singing together is the deliberate gesture.
 */
describe('PerformerPicker one press, one singer', () => {
	function open(
		props: Partial<ComponentProps<typeof PerformerPicker>> = {}
	): ReturnType<typeof render<typeof PerformerPicker>> {
		return render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: ['leif tore'],
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {},
			...props
		});
	}
	const pressed = (): string[] =>
		[...document.querySelectorAll<HTMLElement>('[data-performer][aria-pressed="true"]')].map(
			(chip) => chip.dataset.performer ?? ''
		);
	const chip = (name: string) => page.getByRole('button', { name, exact: true });

	it('replaces the singer lit on open with the one pressed', async () => {
		const onApply = vi.fn();
		await open({ onApply });
		expect(pressed()).toEqual(['leif tore']);

		await userEvent.click(chip('Lars Ulrik'));
		expect(pressed()).toEqual(['lars ulrik']);

		await userEvent.click(page.getByRole('button', { name: /Apply/u }));
		expect(onApply).toHaveBeenCalledWith(['lars ulrik']);
	});

	it('replaces a joint voice lit on open with the one pressed', async () => {
		await open({ initialSelectedIds: ['leif tore', 'lars ulrik'] });

		await userEvent.click(chip('Leif Terje'));
		expect(pressed()).toEqual(['leif terje']);

		// A press on one of the lit pair keeps that one alone.
		await userEvent.click(chip('Leif Tore'));
		expect(pressed()).toEqual(['leif tore']);
	});

	it('takes the answer back to nobody when the one chosen performer is pressed', async () => {
		await open();

		await userEvent.click(chip('Leif Tore'));
		expect(pressed()).toEqual([]);
		await expect.element(page.getByRole('button', { name: /Remove formatting/u })).toBeVisible();
	});

	it('adds to the answer while Together is on, by pointer', async () => {
		const onApply = vi.fn();
		await open({ onApply });
		const together = page.getByRole('button', { name: 'Together' });
		await expect.element(together).toHaveAttribute('aria-pressed', 'false');

		await userEvent.click(together);
		await expect.element(together).toHaveAttribute('aria-pressed', 'true');
		await userEvent.click(chip('Lars Ulrik'));
		expect(pressed()).toEqual(['leif tore', 'lars ulrik']);

		// On, a press on a lit name takes that one out and leaves the rest.
		await userEvent.click(chip('Leif Tore'));
		expect(pressed()).toEqual(['lars ulrik']);
		await userEvent.click(chip('Leif Tore'));

		await userEvent.click(page.getByRole('button', { name: /Apply/u }));
		expect(onApply).toHaveBeenCalledWith(['lars ulrik', 'leif tore']);
	});

	it('turns Together on for a Shift press, so the switch shows what a press now does', async () => {
		await open();

		await userEvent.keyboard('{Shift>}');
		await userEvent.click(chip('Lars Ulrik'));
		await userEvent.keyboard('{/Shift}');

		expect(pressed()).toEqual(['leif tore', 'lars ulrik']);
		await expect
			.element(page.getByRole('button', { name: 'Together' }))
			.toHaveAttribute('aria-pressed', 'true');
	});

	it('answers the keyboard the same way: Space picks, Shift+Space joins', async () => {
		const onApply = vi.fn();
		await open({ onApply });

		// Focus opens on the first chip. One arrow reaches the second voice.
		await userEvent.keyboard('{ArrowRight}');
		await userEvent.keyboard(' ');
		expect(pressed()).toEqual(['lars ulrik']);

		await userEvent.keyboard('{ArrowRight}');
		await userEvent.keyboard('{Shift>} {/Shift}');
		expect(pressed()).toEqual(['lars ulrik', 'leif terje']);

		await userEvent.keyboard('{Enter}');
		expect(onApply).toHaveBeenCalledWith(['lars ulrik', 'leif terje']);
	});

	it('reaches the Together switch by arrow key and flips it with Space or Enter', async () => {
		const onApply = vi.fn();
		await open({ onApply });
		const together = page.getByRole('button', { name: 'Together' });

		// Four voices, then the switch.
		await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}');
		await expect.element(together).toHaveFocus();
		await userEvent.keyboard(' ');
		await expect.element(together).toHaveAttribute('aria-pressed', 'true');
		// Enter flips the switch it is on. It does not apply from here.
		await userEvent.keyboard('{Enter}');
		await expect.element(together).toHaveAttribute('aria-pressed', 'false');
		expect(onApply).not.toHaveBeenCalled();
	});

	it('makes a voice added from the name field the answer, and joins it with Together on', async () => {
		const roster = crowdedRoster().slice(0, 2);
		const added = (displayName: string, order: number): PerformerRecord => ({
			id: displayName.toLocaleLowerCase(),
			displayName,
			normalizedKey: displayName.toLocaleLowerCase(),
			aliases: [],
			colorId: `color-${order}`,
			order
		});
		const onAddPerformer = vi.fn();
		const view = await open({ performers: roster, onAddPerformer });

		await userEvent.click(page.getByRole('button', { name: 'Add voice' }));
		await userEvent.keyboard('Kito{Enter}');
		expect(onAddPerformer).toHaveBeenCalledWith('Kito');
		await view.rerender({ performers: [...roster, added('Kito', 2)] });
		await vi.waitFor(() => expect(pressed()).toEqual(['kito']));

		await userEvent.click(page.getByRole('button', { name: 'Together' }));
		await userEvent.click(page.getByRole('button', { name: 'Add voice' }));
		await userEvent.keyboard('Jun{Enter}');
		await view.rerender({ performers: [...roster, added('Kito', 2), added('Jun', 3)] });
		await vi.waitFor(() => expect(pressed()).toEqual(['kito', 'jun']));
	});

	it('draws no Together switch where there is nobody to join', async () => {
		await open({ performers: crowdedRoster().slice(0, 1), onAddPerformer: undefined });
		expect(page.getByRole('button', { name: 'Together' }).query()).toBeNull();
	});

	it('moves no chip when Together is switched on', async () => {
		await page.viewport(900, 600);
		await open();
		const left = (): number[] =>
			[...document.querySelectorAll<HTMLElement>('[data-picker-chip]')].map((control) =>
				Math.round(control.getBoundingClientRect().left)
			);
		const before = left();
		await userEvent.click(page.getByRole('button', { name: 'Together' }));
		expect(left()).toEqual(before);
		await page.viewport(414, 896);
	});
});

describe('PerformerPicker action width', () => {
	beforeAll(async () => {
		await page.viewport(900, 600);
	});

	afterAll(async () => {
		await page.viewport(414, 896);
	});

	/** The action's box for one set of labels, with the roster left untouched. */
	async function actionWidth(
		props: Partial<ComponentProps<typeof PerformerPicker>>
	): Promise<number> {
		const { unmount } = await render(PerformerPicker, {
			performers: crowdedRoster(),
			allowRemoval: false,
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {},
			...props
		});
		const action = document.querySelector<HTMLElement>('.actions button');
		expect(action).not.toBeNull();
		const width = action!.getBoundingClientRect().width;
		await unmount();
		return width;
	}

	it('holds one width across the three labels the two-voice flow rewrites', async () => {
		// Step one offers `Next`; step two offers `Skip` until somebody is picked
		// and `Apply` once one is. All three land in the same slot, at the end of
		// the row, so a width that follows the label drags the card's right edge
		// in and out while the reader is working along the roster, and moves the
		// target between deciding to press it and pressing it.
		const next = await actionWidth({ initialSelectedIds: ['leif tore'], applyLabel: 'Next' });
		const skip = await actionWidth({ initialSelectedIds: [], emptyApplyLabel: 'Skip' });
		const apply = await actionWidth({ initialSelectedIds: ['leif tore'], applyLabel: 'Apply' });

		expect(skip).toBeCloseTo(next, 1);
		expect(apply).toBeCloseTo(next, 1);

		// The floor has to be doing the work: if the widest of the three had grown
		// past it the three would still agree here while the min-width had
		// silently stopped mattering.
		const floor = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) * 5.25;
		expect(next).toBeCloseTo(floor, 0);
	});
});

describe('PerformerPicker step bar', () => {
	beforeAll(async () => {
		await page.viewport(900, 600);
	});

	afterAll(async () => {
		await page.viewport(414, 896);
	});

	it('heads the card with the question so its length never moves the roster', async () => {
		// The two questions are different lengths. Set beside the roster, the
		// prompt needed a width floor to keep the chips from sliding and made the
		// whole card wider; heading the card, it moves nothing.
		const widths: number[] = [];
		const bars: Array<{ bar: number; prompt: number }> = [];
		for (const [prompt, step] of [
			['Who sings this?', 1],
			['Who sings the rest?', 2]
		] as const) {
			const { unmount } = await render(PerformerPicker, {
				performers: crowdedRoster(),
				initialSelectedIds: [],
				prompt,
				step,
				stepCount: 2,
				onApply: vi.fn(),
				onCancel: vi.fn(),
				returnFocus: () => {}
			});
			const box = (selector: string) =>
				document.querySelector<HTMLElement>(selector)!.getBoundingClientRect().width;
			widths.push(box('.picker__prompt'));
			bars.push({ bar: box('.picker__steps'), prompt: box('.picker__prompt') });
			const promptBox = document.querySelector('.picker__prompt')!.getBoundingClientRect();
			const rosterBox = document.querySelector('.roster')!.getBoundingClientRect();
			expect(rosterBox.top).toBeGreaterThanOrEqual(promptBox.bottom);

			// The reached stops are the visual half; the sentence is the whole of
			// what a screen reader gets, since a run of empty spans says nothing.
			const stops = [...document.querySelectorAll('.picker__step')];
			expect(stops).toHaveLength(2);
			expect(stops.filter((s) => s.classList.contains('picker__step--done'))).toHaveLength(step);
			expect(document.querySelector('.picker__prompt .sr-only')?.textContent?.trim()).toBe(
				`Step ${step} of 2`
			);
			await unmount();
		}

		expect(widths[1]).toBeCloseTo(widths[0], 1);
		// The bar spans the card's head rather than the words, so both steps draw
		// the same bar in the same place and only the fill moves.
		for (const { bar, prompt } of bars) expect(bar).toBeCloseTo(prompt, 1);
	});

	it('draws no bar for a prompt that is not a step in a flow', async () => {
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: ['leif tore'],
			prompt: 'Section voice · formatting removed',
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		expect(document.querySelector('.picker__steps')).toBeNull();
		expect(document.querySelector('.picker__prompt .sr-only')).toBeNull();
	});

	it('drops the empty answer out of the contrast tier and puts it back on a real one', async () => {
		// `Skip` is a real answer but not the one the card is asking for, so it
		// must not be the loudest control on the surface, otherwise the card's
		// primary action advertises not answering the question.
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: [],
			allowRemoval: false,
			prompt: 'Who sings the rest?',
			step: 2,
			stepCount: 2,
			emptyApplyLabel: 'Skip',
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		const action = () => document.querySelector<HTMLButtonElement>('.actions button')!;
		expect(action().textContent).toContain('Skip');
		expect(action().classList.contains('button')).toBe(true);
		expect(action().classList.contains('button--contrast')).toBe(false);
		// Still a real control: quiet is not disabled.
		expect(action().disabled).toBe(false);

		await userEvent.click(page.getByRole('button', { name: 'Leif Tore' }));

		expect(action().textContent).toContain('Apply');
		expect(action().classList.contains('button--contrast')).toBe(true);
	});
});

describe('PerformerPicker section questions', () => {
	beforeAll(async () => {
		await page.viewport(900, 600);
	});

	afterAll(async () => {
		await page.viewport(414, 896);
	});

	it('gives the whole section to the chosen performers in one press', async () => {
		const onApply = vi.fn();
		const onApplyWhole = vi.fn();
		const returnFocus = vi.fn();
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: [],
			prompt: 'Who sings this?',
			step: 1,
			stepCount: 2,
			applyLabel: 'Next',
			returnFocusOnApply: false,
			sectionName: 'Verse 2',
			onApply,
			onApplyWhole,
			onCancel: vi.fn(),
			returnFocus
		});

		const whole = page.getByRole('button', { name: 'Whole section', exact: true });
		// Nobody chosen, nobody to give the section to: it does not press.
		await expect.element(whole).toBeDisabled();
		await userEvent.click(page.getByRole('button', { name: 'Lars Ulrik' }));
		await expect.element(whole).toBeEnabled();
		await userEvent.click(whole);

		expect(onApplyWhole).toHaveBeenCalledExactlyOnceWith(['lars ulrik']);
		expect(onApply).not.toHaveBeenCalled();
		// It closes the card, so the focus goes back, unlike the `Next` beside it.
		await vi.waitFor(() => expect(returnFocus).toHaveBeenCalledOnce());
	});

	it('draws Whole section only when the card can answer with it', async () => {
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		expect(document.querySelector('.whole-section')).toBeNull();
	});

	it('repeats the first answer under the second question', async () => {
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: [],
			allowRemoval: false,
			prompt: 'Who sings the rest of Verse 2?',
			step: 2,
			stepCount: 2,
			emptyApplyLabel: 'Skip',
			firstAnswer: {
				performerIds: ['leif tore', 'lars ulrik'],
				quote: 'A very long passage that was given to two singers at the first question'
			},
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		const answered = document.querySelector<HTMLElement>('.picker__answered')!;
		expect(answered.textContent?.replace(/\s+/gu, ' ').trim()).toBe(
			'Leif Tore & Lars Ulrik sing “A very long passage that was given to two singers at the first question”'
		);
		// The names always show whole; the quote is what gives way, on one line.
		const who = answered.querySelector<HTMLElement>('.picker__answered-who')!;
		expect(who.scrollWidth).toBeLessThanOrEqual(who.clientWidth);
		const card = document.querySelector<HTMLElement>('.picker')!.getBoundingClientRect();
		expect(answered.getBoundingClientRect().right).toBeLessThanOrEqual(card.right);
		expect(answered.getBoundingClientRect().height).toBeLessThan(
			2 * Number.parseFloat(getComputedStyle(answered).lineHeight)
		);
	});

	it('waits for a different answer where re-applying the lit one writes nothing', async () => {
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: ['leif tore'],
			allowRemoval: false,
			requireChange: true,
			prompt: 'Who sings Verse 2?',
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		const apply = page.getByRole('button', { name: /Apply/u });
		await expect.element(apply).toBeDisabled();
		await userEvent.click(page.getByRole('button', { name: 'Lars Ulrik' }));
		await expect.element(apply).toBeEnabled();
		// Nobody is not an answer here: there is no formatting to remove.
		await userEvent.click(page.getByRole('button', { name: 'Lars Ulrik' }));
		await expect.element(apply).toBeDisabled();
	});

	it('opens beside the lines it asks about, not on them', async () => {
		const selection = { left: 120, right: 260, top: 250, bottom: 270, width: 140, height: 20 };
		const section = { left: 60, right: 700, top: 180, bottom: 330, width: 640, height: 150 };
		await render(PerformerPicker, {
			props: {
				performers: crowdedRoster(),
				initialSelectedIds: [],
				allowRemoval: false,
				prompt: 'Who sings the rest of Verse 2?',
				anchor: selection,
				placement: 'below',
				clearOf: section,
				onApply: vi.fn(),
				onCancel: vi.fn(),
				returnFocus: () => {}
			}
		});

		await vi.waitFor(() => {
			const card = document.querySelector<HTMLElement>('.picker')!.getBoundingClientRect();
			expect(card.top).toBeGreaterThanOrEqual(section.bottom);
			// Still in the selection's column, so the pointer travels straight down.
			expect(card.left).toBeCloseTo(selection.left, 0);
		});
	});

	it('falls back to the selection where no side of the section has room', async () => {
		const selection = { left: 120, right: 260, top: 250, bottom: 270, width: 140, height: 20 };
		const section = { left: 60, right: 700, top: 20, bottom: 590, width: 640, height: 570 };
		await render(PerformerPicker, {
			props: {
				performers: crowdedRoster(),
				initialSelectedIds: [],
				allowRemoval: false,
				prompt: 'Who sings the rest of Verse 2?',
				anchor: selection,
				placement: 'below',
				clearOf: section,
				onApply: vi.fn(),
				onCancel: vi.fn(),
				returnFocus: () => {}
			}
		});

		await vi.waitFor(() => {
			const card = document.querySelector<HTMLElement>('.picker')!.getBoundingClientRect();
			expect(card.top).toBeGreaterThanOrEqual(selection.bottom);
			expect(card.top).toBeLessThan(selection.bottom + 12);
		});
	});
});

describe('PerformerPicker linked scope', () => {
	beforeAll(async () => {
		await page.viewport(900, 600);
	});

	afterAll(async () => {
		await page.viewport(414, 896);
	});

	const peers = ['Chorus 2', 'Outro'];
	const line = () => document.querySelector('.picker__scope-line')?.textContent?.trim();

	it('draws no scope row for a section that is not linked', async () => {
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		expect(document.querySelector('.picker__scope')).toBeNull();
		expect(page.getByRole('button', { name: 'Only this section' }).elements()).toHaveLength(0);
	});

	it('names the link at rest and every section the pressed answer changes', async () => {
		const reach = vi.fn((ids: string[]) => (ids.includes('lars ulrik') ? peers : ['Chorus 2']));
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: ['leif tore'],
			linked: { peers, sectionOnly: false, reach },
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		// Nothing to apply yet, so there is no change to describe.
		expect(line()).toBe('Linked with Chorus 2 and Outro');
		expect(reach).not.toHaveBeenCalled();
		// Announced as it changes, since it is the consequence of the press.
		expect(document.querySelector('.picker__scope-line')?.getAttribute('aria-live')).toBe('polite');

		await userEvent.click(page.getByRole('button', { name: 'Lars Ulrik' }));
		expect(line()).toBe('Also changes Chorus 2 and Outro');
		expect(reach).toHaveBeenLastCalledWith(['lars ulrik']);

		await userEvent.click(page.getByRole('button', { name: 'Leif Terje' }));
		expect(line()).toBe('Also changes Chorus 2, not Outro');
	});

	it('keeps the answer here with Only this section, and says what stays', async () => {
		const onApply = vi.fn();
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: ['leif tore'],
			linked: { peers, sectionOnly: false, reach: () => peers },
			onApply,
			onCancel: vi.fn(),
			returnFocus: () => {}
		});
		const onlyHere = page.getByRole('button', { name: 'Only this section', exact: true });
		await expect.element(onlyHere).toHaveAttribute('aria-pressed', 'false');
		expect(document.querySelector('.only-here')?.classList.contains('button--quiet')).toBe(true);

		await userEvent.click(page.getByRole('button', { name: 'Lars Ulrik' }));
		await userEvent.click(onlyHere);

		await expect.element(onlyHere).toHaveAttribute('aria-pressed', 'true');
		// Raised out of the quiet tier, so the state is not colour alone.
		expect(document.querySelector('.only-here')?.classList.contains('button--quiet')).toBe(false);
		expect(line()).toBe('Chorus 2 and Outro stay as they are');

		await userEvent.click(page.getByRole('button', { name: /Apply/u }));
		expect(onApply).toHaveBeenCalledExactlyOnceWith(['lars ulrik'], { onlyHere: true });
	});

	it('applies to the linked sections unless told otherwise', async () => {
		const onApply = vi.fn();
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: ['leif tore'],
			linked: { peers, sectionOnly: false, reach: () => peers },
			onApply,
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		await userEvent.click(page.getByRole('button', { name: 'Lars Ulrik' }));
		await userEvent.click(page.getByRole('button', { name: /Apply/u }));

		expect(onApply).toHaveBeenCalledExactlyOnceWith(['lars ulrik'], { onlyHere: false });
	});

	it('reaches the switch by Tab and by the section-only chord', async () => {
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: ['leif tore'],
			linked: { peers, sectionOnly: false, reach: () => peers },
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});
		const onlyHere = page.getByRole('button', { name: 'Only this section', exact: true });

		await userEvent.keyboard('{Control>}{Shift>}l{/Shift}{/Control}');
		await expect.element(onlyHere).toHaveAttribute('aria-pressed', 'true');
		await userEvent.keyboard('{Control>}{Shift>}l{/Shift}{/Control}');
		await expect.element(onlyHere).toHaveAttribute('aria-pressed', 'false');

		// Apply is disabled until the answer changes, so the switch follows the roster.
		await userEvent.keyboard('{Tab}');
		expect(document.activeElement).toBe(onlyHere.element());
		await userEvent.keyboard(' ');
		await expect.element(onlyHere).toHaveAttribute('aria-pressed', 'true');
	});

	it('carries the switch from an earlier step of the same card', async () => {
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: [],
			allowRemoval: false,
			linked: { peers, sectionOnly: false, reach: () => peers },
			initialOnlyHere: true,
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		await expect
			.element(page.getByRole('button', { name: 'Only this section', exact: true }))
			.toHaveAttribute('aria-pressed', 'true');
		expect(line()).toBe('Chorus 2 and Outro stay as they are');
	});

	it('offers no switch where the section is already edited on its own', async () => {
		const reach = vi.fn(() => peers);
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: ['leif tore'],
			linked: { peers, sectionOnly: true, reach },
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		await userEvent.click(page.getByRole('button', { name: 'Lars Ulrik' }));

		expect(line()).toBe('Editing this section only. Chorus 2 and Outro stay as they are.');
		expect(page.getByRole('button', { name: 'Only this section' }).elements()).toHaveLength(0);
		expect(reach).not.toHaveBeenCalled();
	});

	it('keeps the row inside the card and under the answer, however many sections', async () => {
		const many = ['Chorus 2', 'Chorus 3', 'Chorus 4', 'Post-Chorus 2', 'Bridge 2', 'Outro'];
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: ['leif tore'],
			linked: { peers: many, sectionOnly: false, reach: () => many },
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});
		await userEvent.click(page.getByRole('button', { name: 'Lars Ulrik' }));

		expect(line()).toBe(
			'Also changes Chorus 2, Chorus 3, Chorus 4, Post-Chorus 2, Bridge 2, and Outro'
		);
		const card = document.querySelector<HTMLElement>('.picker')!.getBoundingClientRect();
		const row = document.querySelector<HTMLElement>('.picker__scope')!.getBoundingClientRect();
		const roster = document.querySelector<HTMLElement>('.roster')!.getBoundingClientRect();
		const button = document.querySelector<HTMLElement>('.only-here')!.getBoundingClientRect();
		expect(row.left).toBeGreaterThanOrEqual(card.left);
		expect(row.right).toBeLessThanOrEqual(card.right);
		expect(button.right).toBeLessThanOrEqual(card.right);
		expect(row.top).toBeGreaterThanOrEqual(roster.bottom);
		// Every name is on screen: the line wraps, it is never cut.
		const text = document.querySelector<HTMLElement>('.picker__scope-line')!;
		expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth);
	});
});

describe('PerformerPicker unknown voices', () => {
	it('makes Add voice the named-voice CTA and keeps Unknown voice secondary', async () => {
		await render(PerformerPicker, {
			performers: crowdedRoster().slice(0, 2),
			initialSelectedIds: [],
			allowRemoval: false,
			canAddUnknown: true,
			onAssignUnknown: vi.fn(),
			onAddPerformer: vi.fn(),
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		const add = document.querySelector<HTMLButtonElement>('.add-voice');
		const unknown = document.querySelector<HTMLButtonElement>('.unknown-voice--new');
		expect(add?.textContent?.trim()).toBe('Add voice');
		expect(add?.classList.contains('button')).toBe(true);
		expect(add?.classList.contains('button--contrast')).toBe(true);
		expect(unknown?.classList.contains('button--contrast')).toBe(false);
		expect(unknown?.classList.contains('button--quiet')).toBe(true);
		expect(unknown?.classList.contains('button')).toBe(true);
		expect(unknown?.classList.contains('chip')).toBe(false);
		const ordinary = document.createElement('button');
		ordinary.className = 'button';
		document.body.append(ordinary);
		expect(getComputedStyle(unknown!).borderTopLeftRadius).toBe(
			getComputedStyle(ordinary).borderTopLeftRadius
		);
		ordinary.remove();

		// Once a named voice is selected, Apply becomes the sole contrast action;
		// Add voice remains a filled default button above the quiet fallback.
		await userEvent.click(page.getByRole('button', { name: 'Leif Tore' }));
		expect(add?.classList.contains('button--contrast')).toBe(false);
		expect(document.querySelector('.actions button')?.classList.contains('button--contrast')).toBe(
			true
		);
	});

	it('draws an act-on-press chip per unknown slot, styled and named without color', async () => {
		const onAssignUnknown = vi.fn();
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: [],
			allowRemoval: false,
			unknownSlots: [2, 3, 4],
			canAddUnknown: false,
			onAssignUnknown,
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		const italic = page.getByRole('button', { name: 'Use unknown italic voice' });
		const bold = page.getByRole('button', { name: 'Use unknown bold voice' });
		const boldItalic = page.getByRole('button', { name: 'Use unknown bold italic voice' });
		await expect.element(italic).toBeVisible();
		await expect.element(bold).toBeVisible();
		await expect.element(boldItalic).toBeVisible();

		// The slot's own styling is the visual cue that tells the three apart.
		const labels = document.querySelectorAll<HTMLElement>('.unknown-voice [aria-hidden="true"]');
		expect(labels).toHaveLength(3);
		expect(getComputedStyle(labels[0]!).fontStyle).toBe('italic');
		expect(getComputedStyle(labels[1]!).fontWeight).not.toBe(
			getComputedStyle(labels[0]!).fontWeight
		);
		expect(getComputedStyle(labels[2]!).fontStyle).toBe('italic');

		// No identity, no dot: the dot is a performer color's carrier.
		expect(document.querySelectorAll('.unknown-voice .chip__dot')).toHaveLength(0);
		for (const action of document.querySelectorAll<HTMLButtonElement>('.unknown-voice')) {
			expect(action.classList.contains('button')).toBe(true);
			expect(action.classList.contains('chip')).toBe(false);
			expect(action.hasAttribute('data-picker-chip')).toBe(true);
		}

		// One press is the whole answer, carrying the slot it joins.
		await userEvent.click(bold);
		expect(onAssignUnknown).toHaveBeenCalledWith(3);
	});

	it('offers a new unknown voice only while a slot is free, and mints without a slot', async () => {
		const onAssignUnknown = vi.fn();
		const view = await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: [],
			allowRemoval: false,
			unknownSlots: [2],
			canAddUnknown: true,
			onAssignUnknown,
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		const mint = page.getByRole('button', { name: 'Use new unknown voice' });
		// Short on screen, whole in the accessible name.
		expect(
			document.querySelector('.unknown-voice--new [aria-hidden="true"]:not(svg)')?.textContent
		).toBe('Unknown');
		await userEvent.click(mint);
		expect(onAssignUnknown).toHaveBeenCalledWith(undefined);

		// The shared flex alignment centers the icon without a positional nudge.
		const plus = document.querySelector<SVGElement>('.unknown-voice--new svg');
		expect(plus).not.toBeNull();
		const icon = plus!.getBoundingClientRect();
		const chip = plus!.closest('button')!.getBoundingClientRect();
		expect(Math.abs(icon.top + icon.height / 2 - (chip.top + chip.height / 2))).toBeLessThan(1);

		await view.rerender({ canAddUnknown: false });
		expect(document.querySelector('.unknown-voice--new')).toBeNull();
		// The existing unknown chip stays: it is derived from the document, not
		// from the free-slot question.
		await expect
			.element(page.getByRole('button', { name: 'Use unknown italic voice' }))
			.toBeVisible();
	});

	it('draws no unknown chips without a handler to receive the press', async () => {
		await render(PerformerPicker, {
			performers: crowdedRoster(),
			initialSelectedIds: [],
			allowRemoval: false,
			unknownSlots: [2, 3],
			canAddUnknown: true,
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => {}
		});

		expect(document.querySelector('.unknown-voice')).toBeNull();
	});
});
