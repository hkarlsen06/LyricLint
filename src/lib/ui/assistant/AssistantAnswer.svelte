<script lang="ts">
	/**
	 * One assistant answer, structured for reading: the typed blocks flow
	 * uninterrupted, and every citation is collected once at the foot,
	 * deduplicated, under one label. Each passage carries superscript citation
	 * numbers, and the foot's rows answer to them.
	 *
	 * The foot is one quiet line per citation, the provenance idiom the
	 * diagnostic card already uses (`DESIGN.md`: provenance is a link on a line,
	 * not a footer of block citations). It was a run of cards, each a bold title
	 * over a meta line of severity and fix behavior, and a one-sentence answer
	 * carried a foot more than twice its own height. The severity and the fix
	 * label were also the linter's facts about the rule's one worked example
	 * (`Replace with I'ma` under a question about `'cause`), so they answered a
	 * question nobody had asked. A row is now the rule's title, which opens its
	 * reference page, and the reviewed sources it stands on, drawn by
	 * `SourceCitation` so the section cited and the verified date are the
	 * link's tooltip here as everywhere else.
	 *
	 * A rule id the local corpus cannot resolve renders nothing: canonical facts
	 * come from the corpus or not at all.
	 */
	import ArrowSquareOutIcon from 'phosphor-svelte/lib/ArrowSquareOutIcon';
	import { resolve } from '$app/paths';
	import type { StructuredAssistantAnswer } from '#lib/assistant/types.js';
	import SourceCitation from '#lib/diagnostics/SourceCitation.svelte';
	import type { RulePreview, RulePreviewSource } from '#lib/assistant/rule-previews.js';

	let {
		answer,
		previews,
		sources,
		referencesFailedToLoad = false
	}: {
		answer: StructuredAssistantAnswer;
		previews: Map<string, RulePreview> | undefined;
		sources: Map<string, RulePreviewSource> | undefined;
		referencesFailedToLoad?: boolean;
	} = $props();

	// Every rule the answer cites, once, in order of first citation.
	const citedRules = $derived(
		[...new Set(answer.blocks.flatMap((block) => block.ruleIds))].flatMap((ruleId) => {
			const rule = previews?.get(ruleId);
			return rule ? [rule] : [];
		})
	);
	// A source already on a cited rule's row is not cited a second time.
	const citedRuleSourceIds = $derived(
		new Set(citedRules.flatMap((rule) => rule.sources.map((source) => source.id)))
	);
	const directSources = $derived(
		[...new Set(answer.blocks.flatMap((block) => block.sourceIds))].flatMap((sourceId) => {
			const source = sources?.get(sourceId);
			return source && !citedRuleSourceIds.has(sourceId) ? [source] : [];
		})
	);
	// One numbering over everything the foot lists: the rules first, then the
	// direct sources, so a number in the prose is a position in the foot.
	// Rule ids and source ids live in different namespaces, so one map holds both.
	const citationNumbers = $derived(
		new Map<string, number>([
			...citedRules.map((rule, index) => [rule.id, index + 1] as const),
			...directSources.map((source, index) => [source.id, citedRules.length + index + 1] as const)
		])
	);
	const labelId = $props.id();
	const citesAnything = $derived(
		answer.blocks.some((block) => block.ruleIds.length > 0 || block.sourceIds.length > 0)
	);

	/** The numbers a block cites, deduplicated and in reading order. An id the
	 * numbering does not know (an unresolved rule, a source already on a rule's
	 * row) simply contributes no mark. */
	function blockRefs(block: StructuredAssistantAnswer['blocks'][number]): number[] {
		const numbers = [...block.ruleIds, ...block.sourceIds].flatMap((id) => {
			const number = citationNumbers.get(id);
			return number === undefined ? [] : [number];
		});
		return [...new Set(numbers)].sort((a, b) => a - b);
	}
</script>

{#if answer.scope === 'not-covered'}
	<p class="assistant-scope">The reviewed guidelines do not settle this one.</p>
{/if}
{#each answer.blocks as block, index (index)}
	{@const refs = blockRefs(block)}
	{#if block.kind === 'general'}
		<span class="assistant-general">General language guidance</span>
	{/if}
	{#if block.kind === 'example'}
		<!-- An example cites rules too, and its marks must not go inside the
		     `pre`; they ride the block's own corner instead. Dropping them was
		     how a cited rule's number went missing from a real answer. -->
		<div class="assistant-example">
			<pre class="assistant-block assistant-block--example" dir="auto"><code>{block.text}</code
				></pre>
			{#if refs.length > 0}
				<sup class="assistant-block__refs assistant-block__refs--example">
					{#each refs as number (number)}<span class="assistant-citation-number">
							{number}
						</span>{/each}
				</sup>
			{/if}
		</div>
	{:else}
		<p class="assistant-block">
			{block.text}{#if refs.length > 0}<sup class="assistant-block__refs">
					{#each refs as number (number)}<span class="assistant-citation-number">
							{number}
						</span>{/each}
				</sup>{/if}
		</p>
	{/if}
{/each}
{#if citedRules.length > 0 || directSources.length > 0}
	<div class="assistant-citations">
		<span class="assistant-citations__label" id={labelId}>Sources</span>
		<ol class="assistant-citations__list" aria-labelledby={labelId}>
			{#each citedRules as rule, index (rule.id)}
				<li class="assistant-citation">
					<span class="assistant-citation-number">{index + 1}</span>
					<span class="assistant-citation__body">
						<!-- The answer is the thing being read and the reference is a
						     lookup beside it, so the rule's page opens a tab; the note
						     joins the link's name, as on every other link that leaves. -->
						<a
							class="assistant-citation__rule"
							href="{resolve('/(site)/guidelines/checks/[rule]', { rule: rule.slug })}/"
							target="_blank"
							rel="noopener noreferrer"
						>
							{rule.title}<ArrowSquareOutIcon aria-hidden="true" size={11} weight="bold" /><span
								class="sr-only"
							>
								(opens in a new tab)
							</span>
						</a>
						{#each rule.sources as source (source.id)}
							<SourceCitation {source} />
						{/each}
					</span>
				</li>
			{/each}
			{#each directSources as source (source.id)}
				<li class="assistant-citation">
					<span class="assistant-citation-number">{citationNumbers.get(source.id)}</span>
					<span class="assistant-citation__body"><SourceCitation {source} /></span>
				</li>
			{/each}
		</ol>
	</div>
{/if}
{#if referencesFailedToLoad && citesAnything}
	<p class="assistant-reference-error" role="status">
		The canonical references could not be loaded. Reload to show this answer’s citations.
	</p>
{/if}

<style>
	.assistant-block {
		margin: 0 0 var(--space-3);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.assistant-block--example {
		overflow-x: auto;
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-sm);
		background: var(--color-fill-subtle);
		font-family: var(--font-mono);
		font-size: var(--font-size-sm);
	}

	.assistant-general {
		display: inline-block;
		margin-block-end: var(--space-1);
		color: var(--color-text-muted);
		font-size: var(--font-size-xs);
		font-weight: var(--font-weight-medium);
	}

	.assistant-scope {
		margin: 0 0 var(--space-2);
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
	}

	.assistant-reference-error {
		margin: calc(-1 * var(--space-2)) 0 var(--space-3);
		color: var(--color-text-muted);
		font-size: var(--font-size-xs);
	}

	/* The answer's citations, collected once at its foot as one quiet line
	 * each. The numbers hang at the answer's own left edge and the titles share
	 * the edge after them, so the foot reads as a column under the prose. */
	.assistant-citations {
		display: grid;
		gap: var(--space-1-5);
		margin-block: var(--space-4) var(--space-3);
		font-size: var(--font-size-sm);
	}

	.assistant-citations__label {
		color: var(--color-text-muted);
		font-size: var(--font-size-xs);
		font-weight: var(--font-weight-medium);
	}

	.assistant-citations__list {
		display: grid;
		gap: var(--space-1-5);
		margin: 0;
		padding: 0;
		list-style: none;
	}

	/* `start`, with the number centered in a box one row line tall: a source
	 * citation is an inline-flex led by its favicon, which has no text baseline,
	 * so a baseline row seated the number low beside a row that starts with one
	 * and seated the citation high beside a title. */
	.assistant-citation {
		--citation-line: calc(var(--font-size-sm) * var(--line-height-body));
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		column-gap: var(--space-2);
		align-items: start;
		line-height: var(--line-height-body);
	}

	.assistant-citation > .assistant-citation-number {
		display: flex;
		min-width: 1ch;
		height: var(--citation-line);
		align-items: center;
		justify-content: flex-end;
	}

	/* A rule's title and its sources share the row and wrap as whole links: a
	 * gap separates them, never a dot, because a dot left hanging at the end of
	 * a wrapped line was the row's one stray mark. */
	.assistant-citation__body {
		display: flex;
		min-width: 0;
		flex-wrap: wrap;
		gap: var(--space-0-5) var(--space-3);
		align-items: center;
	}

	/* The title rests in the text color, where the sources beside it are muted,
	 * so the row leads with what was cited; the underline arrives with the
	 * pointer or focus, and the muted arrow says the press leaves. */
	.assistant-citation__rule {
		display: inline-flex;
		min-width: 0;
		gap: var(--space-1);
		align-items: center;
		color: var(--color-text);
		font-weight: var(--font-weight-medium);
		text-decoration: none;
		overflow-wrap: anywhere;
	}

	.assistant-citation__rule:is(:hover, :focus-visible) {
		text-decoration: underline;
		text-decoration-thickness: var(--border-width);
	}

	.assistant-citation__rule :global(svg) {
		flex: none;
		color: var(--color-text-muted);
	}

	.assistant-block__refs {
		display: inline-flex;
		gap: var(--space-1);
		margin-inline-start: var(--space-0-5);
		vertical-align: 0.35em;
	}

	/* The example's marks ride the block's own corner: inside the `pre` they
	 * would read as part of the quoted document. */
	.assistant-example {
		position: relative;
	}

	.assistant-block__refs--example {
		position: absolute;
		top: var(--space-2);
		right: var(--space-3);
		margin: 0;
	}
</style>
