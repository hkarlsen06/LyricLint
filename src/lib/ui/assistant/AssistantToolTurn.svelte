<script lang="ts">
	import FileTextIcon from 'phosphor-svelte/lib/FileTextIcon';
	import type { AssistantState } from '#lib/assistant/assistant.svelte.js';
	import type { AssistantToolCallRecord } from '#lib/persistence/types.js';

	type DraftReadCall = Extract<AssistantToolCallRecord, { name: 'read_scribe' }>;

	let {
		call,
		assistant,
		decidable
	}: {
		call: DraftReadCall;
		assistant: AssistantState;
		/**
		 * Whether this turn still holds the live tool session. An unanswered
		 * call outlives the session that asked it (the record persists, the
		 * session does not) and `allowDraftRead` refuses without one, so a
		 * prompt drawn on `call.outcome` alone is two dead buttons above a line
		 * saying the answer was interrupted. Undecided and no longer decidable
		 * is a third state, and it is history rather than a question.
		 */
		decidable: boolean;
	} = $props();

	let resolving = $state(false);

	async function decide(decision: 'allow' | 'deny'): Promise<void> {
		if (resolving || call.outcome) return;
		resolving = true;
		try {
			if (decision === 'allow') await assistant.allowDraftRead();
			else await assistant.denyDraftRead();
		} finally {
			resolving = false;
		}
	}
</script>

{#snippet receipt(text: string)}
	<p class="assistant-tool-turn__receipt">
		<FileTextIcon aria-hidden="true" size={12} weight="bold" />
		<span>{text}</span>
	</p>
{/snippet}

<div class="assistant-tool-turn">
	{#if call.outcome === 'granted'}
		{@render receipt("'Scribe shared.")}
	{:else if call.outcome === 'denied'}
		{@render receipt("'Scribe not shared.")}
	{:else if !decidable}
		<!-- The question outlived the session that could answer it, so it is
		     stated as what happened rather than redrawn as a prompt. -->
		{@render receipt("The assistant asked to read this 'scribe.")}
	{:else}
		<p>The assistant would like to read this 'scribe to answer your question.</p>
		<div class="assistant-tool-turn__actions box-outset--start">
			<button
				type="button"
				class="button button--contrast"
				disabled={resolving}
				onclick={() => void decide('allow')}
			>
				Allow
			</button>
			<button
				type="button"
				class="button button--quiet"
				disabled={resolving}
				onclick={() => void decide('deny')}
			>
				Deny
			</button>
		</div>
		<span class="sr-only" role="status" aria-live="polite">
			{resolving
				? "Saving your 'scribe sharing decision."
				: "Waiting for your 'scribe sharing decision."}
		</span>
	{/if}
</div>

<style>
	/* Tool permission is part of the assistant's prose, never a box nested inside
	 * the turn: the question is addressed to the reader, so it is set as one of the
	 * assistant's own sentences. Once answered, the whole prompt collapses to a
	 * receipt. */
	.assistant-tool-turn {
		display: grid;
		gap: var(--space-2);
		margin-block-end: var(--space-3);
	}

	.assistant-tool-turn p {
		margin: 0;
	}

	/* A resolved tool turn is a record of what the workbench did, not something the
	 * assistant said. Set in the answer's own type it read as the whole reply to
	 * the question, at the size and weight the prose above it uses. It is the meta
	 * idiom instead: the tool's glyph, muted, small, and mono, so a reader scanning
	 * the transcript tells an action from an answer without reading either. */
	.assistant-tool-turn__receipt {
		display: flex;
		align-items: center;
		gap: var(--space-1-5);
		color: var(--color-text-muted);
		font-family: var(--font-mono);
		font-size: var(--font-size-xs);
	}

	.assistant-tool-turn__receipt :global(svg) {
		flex: none;
	}

	.assistant-tool-turn__actions {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.assistant-tool-turn__actions .button {
		margin: 0;
	}
</style>
