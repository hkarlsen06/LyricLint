<script lang="ts">
	// Rules: docs/subsystems/diagnostics.md (*The open card shows the lyric it decides*).
	import type { Severity } from '#lib/core/types.js';
	import type { ExcerptPart } from '#lib/diagnostics/excerpt.js';

	let {
		parts,
		severity
	}: {
		parts: readonly ExcerptPart[];
		/** Colors the underline of a marked range, as the document's squiggle does. */
		severity: Severity;
	} = $props();
</script>

<!-- A preview of one lyric line, never the lyric itself: it cannot be selected,
     so a copy of the card never carries a half-applied fix. `del` and `ins` say
     which half is which to a reader that does not see the strike and the wash. -->
<span class={`lyric-excerpt lyric-excerpt--${severity}`}>
	{#if parts.length === 0}<em>
			(blank line)
		</em>{:else}{#each parts as part, index (index)}{#if part.kind === 'del'}<del>
					{part.text}
				</del>{:else if part.kind === 'ins'}<ins>
					{part.text}
				</ins>{:else if part.kind === 'mark'}<mark>
					{part.text}
				</mark>{:else}{part.text}{/if}{/each}{/if}
</span>

<style>
	.lyric-excerpt {
		--lyric-excerpt-mark: var(--color-text-muted);
		color: var(--color-text-reading);
		font-family: var(--font-lyrics);
		font-size: var(--font-size-md);
		font-size-adjust: var(--font-lyrics-size-adjust);
		line-height: var(--line-height-body);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		user-select: none;
	}
	.lyric-excerpt--error {
		--lyric-excerpt-mark: var(--color-danger);
	}
	.lyric-excerpt--warning {
		--lyric-excerpt-mark: var(--color-warning);
	}
	.lyric-excerpt--suggestion {
		--lyric-excerpt-mark: var(--color-suggestion);
	}
	.lyric-excerpt--manual-review {
		--lyric-excerpt-mark: var(--color-manual);
	}

	em {
		color: var(--color-text-muted);
	}

	/* The document's own diff (`fixPreviewTheme`): one strike, one wash. */
	del,
	ins,
	mark {
		padding-inline: var(--inline-diff-padding);
		border-radius: var(--radius-xs);
	}
	del {
		background: var(--fix-preview-remove);
		color: var(--color-text-muted);
		text-decoration: line-through;
		text-decoration-color: var(--color-danger);
		text-decoration-thickness: var(--fix-preview-stroke);
	}
	ins {
		margin-inline: calc(var(--inline-diff-gap) / 2);
		background: var(--fix-preview-insert);
		box-shadow: inset 0 calc(-1 * var(--fix-preview-stroke)) 0 var(--color-suggestion);
		color: var(--color-text);
		text-decoration: none;
	}
	/* A finding with nothing to write marks the words it means, with the squiggle
	   the document draws under them and a fill so one flagged character is still
	   found. */
	mark {
		background: var(--color-fill);
		color: inherit;
		text-decoration: underline wavy var(--lyric-excerpt-mark);
		text-decoration-thickness: 1.5px;
		text-underline-offset: 3px;
	}
</style>
