<script lang="ts">
	import ClipboardTextIcon from 'phosphor-svelte/lib/ClipboardTextIcon';
	import { fade } from 'svelte/transition';
	import { prefersReducedMotion } from '#lib/interaction/motion.js';
	import { otherProfile } from '#lib/persistence/writing.js';
	import { profileLabels, type ProfileId } from '#lib/profiles/types.js';
	import type { WorkbenchController } from '../state/workbench.svelte.js';

	let { controller }: { controller: WorkbenchController } = $props();
	const id = $props.id();
	const profiles: ProfileId[] = ['genius', 'musixmatch'];
	const other = $derived(otherProfile(controller.profile));
	const leave = () => ({ duration: prefersReducedMotion() ? 0 : 120 });
</script>

<!-- Where an empty 'scribe begins: the ways to begin, and above them the format
     while it can still change. The format is a question once per workspace.
     Answering it, or just starting to write, puts it away for good, and later
     'scribes state the format in one line with a switch beside it. The tray
     grows upward from the sheet's foot, so neither form moves the ways to begin.
     It takes presses only on its controls: everything else falls through to the
     editor underneath, so typing and pasting start the draft as they always did.
     It is absolutely positioned, so leaving moves no lyric line. Its frame covers
     the sheet so the tray can size itself to the sheet's height, which the
     window's height does not tell: stacked panels halve it. -->
{#if controller.isEmpty}
	<div class="draft-start-frame" out:fade={leave()}>
		<div class="draft-start">
			{#if controller.asksFormat}
				<div class="draft-start__question" role="group" aria-labelledby="{id}-question">
					<h2 class="draft-start__heading" id="{id}-question">Where will these lyrics go?</h2>
					<div class="draft-start__answers">
						{#each profiles as profile (profile)}
							<button
								type="button"
								class="button draft-start__action"
								onclick={() => controller.switchProfile(profile)}
							>
								{profileLabels[profile]}
							</button>
						{/each}
					</div>
					<p class="draft-start__hint draft-start__question-hint">
						New 'scribes will start this way. You can switch before you write.
					</p>
				</div>
			{:else if controller.writing.phase === 'new'}
				<div class="draft-start__format">
					<span>Writing for {profileLabels[controller.profile]}</span>
					<button
						type="button"
						class="button button--quiet draft-start__action"
						onclick={() => controller.switchProfile(other)}
					>
						Switch to {profileLabels[other]}
					</button>
				</div>
			{/if}
			<!-- The contrast tier belongs to the way in while there is nothing to take
		     out: the toolbar's copy holds it once the document has words. -->
			<button
				type="button"
				class="button button--contrast draft-start__action"
				onclick={() => controller.pasteLyrics()}
			>
				<ClipboardTextIcon aria-hidden="true" size={16} weight="bold" />
				Paste lyrics
			</button>
			<p class="draft-start__hint draft-start__begin-hint">
				Or start typing. Everything saves on this device.
			</p>
			<!-- The sample is offered only where it can load (`canLoadSample`), which
		     follows the chosen format. Where it cannot, an invisible strut with
		     the button's own box holds its row, so switching format never moves
		     the controls above it. -->
			{#if controller.canLoadSample}
				<button
					type="button"
					class="button button--quiet draft-start__action"
					onclick={() => controller.loadSample()}
				>
					Load a sample 'scribe
				</button>
			{:else}
				<span class="button button--quiet draft-start__strut" aria-hidden="true">&nbsp;</span>
			{/if}
		</div>
	</div>
{/if}

<style>
	/* A size container only the tray lives in. On the editor region itself
	   the containment would make the region the containing block for the
	   editor's fixed popovers. A floating video takes a corner of the sheet,
	   and Workspace hands its size down so the frame ends where it begins. */
	.draft-start-frame {
		position: absolute;
		z-index: var(--layer-editor-panel);
		inset: 0 var(--draft-start-clear-end, 0px) var(--draft-start-clear-bottom, 0px) 0;
		container: draft-sheet / size;
		pointer-events: none;
	}

	.draft-start {
		position: absolute;
		inset-inline: 0;
		bottom: 0;
		display: grid;
		width: min(100% - 2 * var(--space-5), 40rem);
		margin-inline: auto;
		padding-bottom: var(--space-6);
		gap: var(--space-1);
		justify-items: center;
		text-align: center;
		pointer-events: none;
	}

	.draft-start__question {
		display: grid;
		margin-bottom: var(--space-5);
		gap: var(--space-2);
		justify-items: center;
	}

	.draft-start__heading {
		margin: 0;
		color: var(--color-text);
		font-size: var(--font-size-xl);
		font-weight: var(--font-weight-semibold);
		letter-spacing: var(--tracking-heading);
		line-height: var(--line-height-tight);
	}

	/* Two answers of one size, so neither reads as already chosen. */
	.draft-start__answers {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--space-2);
	}

	.draft-start__hint {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
		line-height: var(--line-height-body);
	}

	.draft-start__begin-hint {
		margin-top: var(--space-1);
	}

	.draft-start__format {
		display: flex;
		flex-wrap: wrap;
		margin-bottom: var(--space-1);
		align-items: center;
		justify-content: center;
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
	}

	.draft-start__action {
		pointer-events: auto;
	}

	.draft-start__strut {
		visibility: hidden;
	}

	@media (max-width: 46rem) {
		.draft-start {
			width: calc(100% - 2 * var(--space-3));
			padding-bottom: var(--space-4);
		}
	}

	/* The tray stays in the sheet's lower half, clear of where a press starts
	   writing, by shedding rows as the sheet gets shorter: the question's hint,
	   then everything but the format and the paste. */
	@container draft-sheet (max-height: 32rem) {
		.draft-start__question-hint {
			display: none;
		}
	}

	@container draft-sheet (max-height: 27rem) {
		.draft-start__question {
			margin-bottom: var(--space-3);
		}
		.draft-start__begin-hint,
		.draft-start__begin-hint ~ .button {
			display: none;
		}
	}

	/* With the keyboard up the sheet is a few lines tall and the user is about
	   to type, so the tray keeps the format and the paste and drops the rest.
	   Media queries cannot see the keyboard; `trackKeyboardInset` can. */
	:global(:root[data-keyboard-inset]) .draft-start__hint,
	:global(:root[data-keyboard-inset]) .draft-start__begin-hint ~ .button {
		display: none;
	}
</style>
