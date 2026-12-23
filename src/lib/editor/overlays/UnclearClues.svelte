<script lang="ts">
	// Rules: docs/subsystems/unclear-clues.md. Read it before changing this file, and update it with any behavior change.
	import { onMount, tick } from 'svelte';
	import PlayIcon from 'phosphor-svelte/lib/PlayIcon';
	import { dismissOnOutside } from '#lib/interaction/dismiss.js';
	import {
		countSyllables,
		missingSyllables,
		readGap,
		solveGap,
		type RhymePartner,
		type SungWord
	} from '#lib/clues/gap-clues.js';
	import { loadLexicon } from '#lib/clues/load-lexicon.js';
	import { syllableCount, type Lexicon } from '#lib/clues/sounds.js';
	import type { TextRange, UnclearClueMarks } from '#lib/core/types.js';
	import { unclearMarker } from '#lib/core/unclear-lyrics.js';
	import type { ScreenRect } from '../contracts.js';
	import { anchoredPosition } from './anchored-position.js';

	interface Props {
		text: string;
		gap: TextRange;
		profile?: 'genius' | 'musixmatch';
		anchor?: ScreenRect;
		/** Offered while audio is attached and something says where the line starts. */
		play?: { label: string; run: () => void };
		/** The song has been read; the card opens clear of the word the rhyme is on. */
		onRead: (partner: TextRange) => void;
		/** Draw the rhyme and the word being tried in the lyrics themselves. */
		onMark: (marks: UnclearClueMarks | undefined) => void;
		onUse: (word: string, line: number) => void;
		onCancel: () => void;
		returnFocus: () => void;
	}

	let { text, gap, profile, anchor, play, onRead, onMark, onUse, onCancel, returnFocus }: Props =
		$props();

	/** Four columns of four: more is a page to search, not a set of clues. */
	const shown = 16;
	const rows = 4;

	let lexicon = $state.raw<Lexicon>();
	let failed = $state(false);
	let card = $state<HTMLElement>();
	let field = $state<HTMLInputElement>();
	const line = $derived(text.slice(0, gap.from).split('\n').length);

	/** -1 is no rhyme at all, which is also where an unlikely one starts. */
	let partnerIndex = $state(-1);
	/** `undefined` follows the song; anything else is the reader's own answer. */
	let chosenLength = $state<number | 'any'>();
	let heard = $state('');
	let trying = $state<string>();

	const reading = $derived(lexicon && readGap(text, gap, profile, lexicon));
	const partner = $derived(reading?.partners[partnerIndex]);
	const missing = $derived(reading && missingSyllables(reading, partner));
	const length = $derived(chosenLength ?? (missing === undefined ? 'any' : Math.min(missing, 4)));
	const answers = $derived(
		lexicon && reading
			? solveGap(lexicon, {
					rhyme: partner?.end.text,
					syllables: length === 'any' ? undefined : length,
					heard,
					previous: reading.before.at(-1)?.text
				})
			: []
	);
	const list = $derived(answers.slice(0, shown));
	const activeIndex = $derived(list.findIndex((answer) => written(answer.word) === trying));

	/** The word as this line would write it. */
	function written(word: string): string {
		return reading?.opens ? word.charAt(0).toLocaleUpperCase() + word.slice(1) : word;
	}

	const tryingSyllables = $derived(
		trying && lexicon
			? trying.split(' ').reduce((sum, word) => sum + syllableCount(lexicon!.say(word)), 0)
			: 0
	);
	/** Beats the gap still leaves open once the tried word is in it. */
	const openBeats = $derived(Math.max(0, (missing ?? 0) - tryingSyllables));

	function mark(): void {
		onMark({
			gap,
			...(partner && { rhyme: { from: partner.end.from, to: partner.end.to } }),
			...(trying && { trying })
		});
	}

	function attempt(word: string | undefined): void {
		trying = word;
		mark();
	}

	/** A changed clue is a new list, so the word tried from the old one comes out. */
	function ask(change: () => void): void {
		change();
		attempt(undefined);
	}

	async function leave(act: () => void): Promise<void> {
		const restoreFocus = returnFocus;
		act();
		await tick();
		restoreFocus();
	}

	function use(): void {
		const word = trying;
		if (word) void leave(() => onUse(word, line));
	}

	function step(by: 1 | -1): void {
		if (list.length === 0) return;
		const next = activeIndex === -1 ? (by === 1 ? 0 : list.length - 1) : activeIndex + by;
		attempt(written(list[(next + list.length) % list.length]!.word));
	}

	/** The field, or the card around it where that would raise a phone's keyboard. */
	function takeFocus(): void {
		(matchMedia('(pointer: coarse)').matches ? card : field)?.focus({ preventScroll: true });
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape') void leave(onCancel);
		else if (event.key === 'Enter' && event.ctrlKey && event.altKey) play?.run();
		else if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
		else if (event.key === 'ArrowDown') step(1);
		else if (event.key === 'ArrowUp') step(-1);
		else if (event.key === 'Enter' && (event.target === field || event.target === card)) use();
		else {
			// A letter typed anywhere in the card is a sound. The browser writes it where
			// the focus is once this returns.
			if ([...event.key].length === 1 && event.key !== ' ') field?.focus();
			return;
		}
		event.preventDefault();
		event.stopPropagation();
	}

	let left = false;

	function read(): void {
		failed = false;
		loadLexicon().then(
			(loaded) => {
				if (left) return;
				lexicon = loaded;
				const likely = reading?.partners[0];
				if (likely?.likely) {
					partnerIndex = 0;
					onRead({ from: likely.end.from, to: likely.end.to });
				}
				mark();
			},
			() => (failed = true)
		);
	}

	onMount(() => {
		takeFocus();
		mark();
		read();
		return () => {
			left = true;
			onMark(undefined);
		};
	});

	/** What changed, for a reader who cannot see the list narrow. */
	const spoken = $derived.by(() => {
		if (trying) return `Trying ${trying}`;
		if (!reading || (!partner && !heard.trim())) return '';
		if (list.length === 0) return 'No common word fits';
		return list.length === 1 ? '1 word fits' : `${list.length} words fit`;
	});

	const beatsOf = (count: number) => Array.from({ length: count }, (_, beat) => beat);
	const lengths = [1, 2, 3, 4] as const;
	const summary = $derived.by(() => {
		if (!reading) return '';
		const own = countSyllables(reading.before) + countSyllables(reading.after);
		return partner && !partner.broken
			? `Line ${partner.line} has ${countSyllables(partner.words)} syllables. Line ${reading.line} has ${own} without the gap.`
			: `Line ${reading.line} has ${own} syllables without the gap.`;
	});
</script>

{#snippet sung(word: SungWord, rhymes: boolean)}
	<span class="word" class:rhymes>
		<span>{word.text}</span>
		<span class="beats">
			{#each beatsOf(word.syllables) as beat (beat)}<i></i>{/each}
		</span>
	</span>
{/snippet}

{#snippet partnerLine(line: RhymePartner)}
	<div class="line">
		<span class="number">{line.line}</span>
		<span class="words">
			{#each line.words as word (word.from)}{@render sung(word, word === line.end)}{/each}
		</span>
	</div>
{/snippet}

<div
	bind:this={card}
	class="clues"
	class:anchored={anchor}
	style={anchor ? anchoredPosition(anchor) : undefined}
	role="dialog"
	tabindex="-1"
	aria-labelledby="ll-clues-title"
	onkeydown={handleKeydown}
	{@attach dismissOnOutside(onCancel)}
>
	<p id="ll-clues-title" class="title">
		Clues for line {line}
	</p>

	{#if failed}
		<p class="note failure" role="alert">
			The word list did not load.
			<button
				type="button"
				class="button"
				onclick={() => {
					// The press takes this button away, and the focus with it.
					takeFocus();
					read();
				}}
			>
				Try again
			</button>
		</p>
	{:else if reading}
		<!-- The two lines as they are sung: a dot for each syllable, a ring for each one missing. -->
		<div class="scansion" aria-hidden="true">
			{#if partner && partner.line < reading.line}{@render partnerLine(partner)}{/if}
			<div class="line">
				<span class="number">{reading.line}</span>
				<span class="words">
					{#each reading.before as word (word.from)}{@render sung(word, false)}{/each}
					<span class="word gap" class:rhymes={!!trying && !!partner}>
						<span>{trying ?? unclearMarker}</span>
						<span class="beats">
							{#each beatsOf(tryingSyllables) as beat (beat)}<i class="landed"></i>{/each}
							{#each beatsOf(openBeats) as beat (beat)}<i class="open"></i>{/each}
						</span>
					</span>
					{#each reading.after as word (word.from)}{@render sung(word, false)}{/each}
				</span>
			</div>
			{#if partner && partner.line > reading.line}{@render partnerLine(partner)}{/if}
		</div>
		<p class="sr-only">{summary}</p>

		{#if reading.echo}
			{@const echo = reading.echo}
			<p class="echo">
				<span>Line {echo.line} is the same line with</span>
				<button
					type="button"
					class="button"
					aria-pressed={trying === written(echo.words)}
					onclick={() => attempt(written(echo.words))}
				>
					{echo.words}
				</button>
			</p>
		{/if}
	{/if}

	<div class="questions">
		<span class="label" id="ll-clues-rhyme">Rhymes with</span>
		{#if reading && reading.partners.length > 0}
			<div class="segmented" role="group" aria-labelledby="ll-clues-rhyme">
				{#each reading.partners as option, index (option.line)}
					<button
						type="button"
						class={['button', index !== partnerIndex && 'button--quiet']}
						aria-pressed={index === partnerIndex}
						title={`Line ${option.line}`}
						onclick={() => ask(() => (partnerIndex = index))}
					>
						<span class="rhyme-word">{option.end.text}</span>
					</button>
				{/each}
				<button
					type="button"
					class={['button', partner && 'button--quiet']}
					aria-pressed={!partner}
					onclick={() => ask(() => (partnerIndex = -1))}
				>
					Any
				</button>
			</div>
		{:else}
			<span class="none">
				{#if reading}
					{reading.after.length > 0 ? 'Not at the end of its line' : 'No line nearby'}
				{/if}
			</span>
		{/if}

		<span class="label" id="ll-clues-length">Syllables</span>
		<div class="segmented" role="group" aria-labelledby="ll-clues-length">
			{#each lengths as count (count)}
				<button
					type="button"
					class={['button', length !== count && 'button--quiet']}
					aria-pressed={length === count}
					aria-label={count === 4 ? '4 or more' : undefined}
					onclick={() => ask(() => (chosenLength = count))}
				>
					{count === 4 ? '4+' : count}
				</button>
			{/each}
			<button
				type="button"
				class={['button', length !== 'any' && 'button--quiet']}
				aria-pressed={length === 'any'}
				onclick={() => ask(() => (chosenLength = 'any'))}
			>
				Any
			</button>
		</div>

		<label class="label" for="ll-clues-heard">You heard</label>
		<input
			bind:this={field}
			id="ll-clues-heard"
			type="text"
			role="combobox"
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			aria-expanded="true"
			aria-controls="ll-clues-list"
			aria-activedescendant={activeIndex === -1 ? undefined : `ll-clue-${activeIndex}`}
			placeholder="Any sound, like s or nd"
			bind:value={() => heard, (value) => ask(() => (heard = value))}
		/>
	</div>

	<div class="answers" style:--rows={rows}>
		{#if list.length > 0}
			<ul id="ll-clues-list" role="listbox" aria-label="Words that fit">
				{#each list as answer, index (answer.word)}
					<!-- The field owns the keys; a word answers the pointer. -->
					<!-- svelte-ignore a11y_click_events_have_key_events -->
					<li
						id={`ll-clue-${index}`}
						role="option"
						aria-selected={index === activeIndex}
						title={partner && answer.rhyme < 3 ? 'Near rhyme' : undefined}
						onpointerdown={(event) => {
							if (event.pointerType === 'mouse') event.preventDefault();
						}}
						onclick={() => attempt(written(answer.word))}
						ondblclick={use}
					>
						{#if partner && answer.rhyme < 3}<span class="near" aria-hidden="true">~</span><span
								class="sr-only"
							>
								Near rhyme:
							</span>{/if}{answer.word}
					</li>
				{/each}
			</ul>
		{:else}
			<p id="ll-clues-list" class="note">
				{#if !reading}
					{failed ? '' : 'Reading the lyrics…'}
				{:else if partner || heard.trim()}
					No common word fits. Try another length or sound.
				{:else}
					Type a sound you caught, and the words that have it come up here.
				{/if}
			</p>
		{/if}
	</div>

	<div class="actions">
		{#if play}
			<button type="button" class="button button--quiet" onclick={play.run}>
				<PlayIcon size="0.875em" weight="fill" aria-hidden="true" />Play {play.label}
			</button>
		{/if}
		<span class="spacer"></span>
		<button type="button" class="button button--quiet" onclick={() => leave(onCancel)}>
			Cancel
		</button>
		<button type="button" class="button button--contrast" disabled={!trying} onclick={use}>
			Use word
		</button>
	</div>
	<p class="sr-only" aria-live="polite">{spoken}</p>
</div>

<style>
	.clues {
		--ll-card-width: min(28rem, calc(100vw - 1rem));

		z-index: calc(var(--layer-picker) + 1);
		display: grid;
		width: var(--ll-card-width);
		padding: var(--space-3) var(--space-3) 0;
		border-radius: var(--radius-overlay);
		gap: var(--space-2-5);
		background: var(--color-overlay);
		color: var(--color-text);
		box-shadow: var(--shadow-overlay);
		font-family: var(--font-ui);
		font-size: var(--font-size-sm);
		line-height: var(--line-height-ui);
	}

	.clues:focus-visible {
		outline: none;
	}

	.anchored {
		max-height: var(--ll-anchor-space, none);
		overflow-y: auto;
		position: fixed;
	}

	p {
		margin: 0;
	}

	.title {
		font-weight: var(--font-weight-semibold);
	}

	.scansion {
		display: grid;
		gap: var(--space-2);
		font-family: var(--font-lyrics);
		font-size: var(--font-size-md);
		font-size-adjust: var(--font-lyrics-size-adjust);
		line-height: var(--line-height-tight);
	}

	.line {
		display: grid;
		grid-template-columns: 1.75rem minmax(0, 1fr);
		align-items: baseline;
	}

	.number {
		color: var(--color-text-muted);
		font-family: var(--font-mono);
		font-size: var(--font-size-2xs);
	}

	.words {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1-5) 0.55ch;
	}

	.word {
		display: inline-grid;
		gap: var(--space-1);
		justify-items: center;
	}

	.rhymes > span:first-child {
		font-weight: var(--font-weight-semibold);
		text-decoration: underline;
		text-decoration-color: var(--color-accent);
		text-decoration-thickness: calc(2 * var(--border-width));
		text-underline-offset: 0.2em;
	}

	.gap > span:first-child {
		padding-inline: var(--space-1);
		border-radius: var(--radius-xs);
		background: var(--color-fill);
	}

	.beats {
		display: flex;
		min-height: 0.375rem;
		gap: 0.1875rem;
	}

	.beats i {
		width: 0.375rem;
		height: 0.375rem;
		border-radius: var(--radius-round);
		background: var(--color-text-muted);
	}

	.beats .landed {
		background: var(--color-accent);
	}

	.beats .open {
		background: transparent;
		box-shadow: inset 0 0 0 calc(1.5 * var(--border-width)) var(--color-accent);
	}

	.echo,
	.failure {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		align-items: center;
	}

	.echo .button,
	.rhyme-word {
		font-family: var(--font-lyrics);
	}

	.questions {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: var(--space-2) var(--space-3);
		align-items: center;
	}

	.label,
	.none,
	.note {
		color: var(--color-text-muted);
	}

	.segmented {
		min-width: 0;
		justify-self: start;
	}

	.segmented > .button {
		min-width: 2.25rem;
	}

	.rhyme-word {
		overflow: hidden;
		max-width: 5.5rem;
		text-overflow: ellipsis;
	}

	input {
		width: 100%;
	}

	/* The room is the full list's, so the card stands still as it narrows. */
	.answers {
		min-height: calc(var(--rows) * var(--control-height-sm));
	}

	ul {
		display: grid;
		margin: 0;
		padding: 0;
		grid-auto-columns: minmax(0, 1fr);
		grid-auto-flow: column;
		grid-template-rows: repeat(var(--rows), var(--control-height-sm));
		grid-template-columns: repeat(4, minmax(0, 1fr));
		list-style: none;
	}

	li {
		display: flex;
		overflow: hidden;
		padding-inline: var(--space-2);
		border-radius: var(--radius-control);
		align-items: center;
		cursor: pointer;
		font-family: var(--font-lyrics);
		font-size: var(--font-size-md);
		font-size-adjust: var(--font-lyrics-size-adjust);
		text-overflow: ellipsis;
		user-select: none;
		white-space: nowrap;
	}

	li:hover {
		background: var(--color-fill-subtle);
	}

	li[aria-selected='true'] {
		background: var(--color-fill);
		box-shadow: inset 0 0 0 var(--border-width) var(--color-border-strong);
		font-weight: var(--font-weight-semibold);
	}

	.near {
		margin-inline-end: 0.25ch;
		color: var(--color-text-muted);
	}

	/* In reach however short the window: the clues scroll and the answer does not. */
	.actions {
		position: sticky;
		bottom: 0;
		display: flex;
		padding-block-end: var(--space-3);
		background: var(--color-overlay);
		gap: var(--space-1);
		align-items: center;
	}

	.spacer {
		flex: 1;
	}

	@media (pointer: coarse) {
		.segmented > .button {
			min-height: var(--control-height-touch);
		}

		.answers {
			min-height: calc(var(--rows) * var(--control-height-touch));
		}

		ul {
			grid-template-rows: repeat(var(--rows), var(--control-height-touch));
		}

		li {
			padding-inline: var(--space-1);
		}
	}

	/* A phone has no side of the gap tall enough for every word, so the card keeps
	   its edge of the screen and takes the height it needs. The line it covers is
	   drawn in it. */
	@media (pointer: coarse) and (max-width: 46rem) {
		.anchored {
			top: var(--space-2) !important;
			bottom: auto !important;
			max-height: calc(var(--visual-viewport-height, 100dvh) - 2 * var(--space-2));
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		.beats .landed {
			animation: land var(--duration-medium) var(--ease-out-quart) backwards;
		}

		.beats .landed:nth-child(2) {
			animation-delay: 60ms;
		}

		.beats .landed:nth-child(3) {
			animation-delay: 120ms;
		}
	}

	/* The syllable drops into its place. Nothing around it moves. */
	@keyframes land {
		from {
			translate: 0 -0.5rem;
		}
	}
</style>
