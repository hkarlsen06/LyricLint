<script lang="ts">
	import type { Snippet } from 'svelte';
	import { codeSegments } from './code-segments.js';
	import { glossarySegments, type GlossarySegment } from '#lib/guidance/glossary.js';
	import GlossaryTerm from './GlossaryTerm.svelte';

	/**
	 * A sentence whose quoted forms are set in the page's code face.
	 *
	 * Both reference sections write prose that names literal text: a lookup
	 * condition (`` `cuz` remains valid when it means cousin ``), a rule
	 * family's guidance, a guidance entry's statement (`` an apostrophe on the
	 * side of the omission, `ballin'`, `gon'` for `gonna` ``). The reason
	 * is the same every time: unmarked, the form is a word of the sentence, and
	 * the reader has to work out that `and` is being quoted rather than used.
	 * The face is what says a run of characters is the thing itself.
	 *
	 * A `<code>`, not a span: what it holds is a fragment of computer-readable
	 * text quoted inside a sentence, which is exactly the element's own meaning,
	 * and the styling (`.site-form` below) is a fill rather than the
	 * face alone, because a mono `and` at the sentence's own size is still a
	 * conjunction.
	 *
	 * `mark` is the section's own search-marking snippet where the surface has
	 * one, so a form the reader searched for is still marked inside the face
	 * rather than losing its highlight to the box around it, and a form is the
	 * word most likely to have been searched for. A surface with no query
	 * passes none.
	 *
	 * `glossary` adds definition buttons to prose only, once per term in this
	 * passage. Literal code forms stay untouched. Links and headings leave it off.
	 *
	 * Like `SearchHighlight`, it draws text and nothing else, no wrapper, so it
	 * stands inside a `<p>`, a muted meta line or a heading without any of them
	 * knowing it is there. Which is why the template below is one unbroken line
	 * and this comment is in the script: Svelte does not trim a template opening
	 * with a comment node, and every space around it would come out as a real
	 * text node in front of the sentence.
	 */
	let {
		text,
		mark,
		glossary = false
	}: { text: string; mark?: Snippet<[string]>; glossary?: boolean } = $props();

	const segments = $derived.by(() => {
		const result: (GlossarySegment | { kind: 'code'; text: string })[] = [];
		const seen: string[] = [];
		for (const segment of codeSegments(text)) {
			if (segment.code || !glossary) {
				result.push({ kind: segment.code ? 'code' : 'text', text: segment.text });
				continue;
			}
			for (const part of glossarySegments(segment.text)) {
				if (part.kind === 'term') {
					if (seen.includes(part.term.name)) {
						result.push({ kind: 'text', text: part.text });
						continue;
					}
					seen.push(part.term.name);
				}
				result.push(part);
			}
		}
		return result;
	});
</script>

{#each segments as segment, index (index)}{#if segment.kind === 'code'}<code class="site-form">
			{#if mark}{@render mark(segment.text)}{:else}{segment.text}{/if}
		</code>{:else if segment.kind === 'term'}<GlossaryTerm
			text={segment.text}
			term={segment.term}
			{mark}
		/>{:else if mark}{@render mark(segment.text)}{:else}{segment.text}{/if}{/each}

<style>
	/*
	 * A form a sentence *names* rather than uses: `gon'` for `gonna`. It competes
	 * with the prose around it, so unlike `.site-code` the face alone is not enough:
	 * the fill marks where the quoted form starts and stops.
	 *
	 * No border at inline scale. Inline padding does not grow the line box, so
	 * nothing below moves. `nowrap` keeps a form whole (`jet ski`); the longest is
	 * 20 characters, and a longer one belongs in `example`.
	 *
	 * `max()` serves body copy and `--font-size-xs` lookup notes alike: a step down,
	 * never below the ramp's floor.
	 */
	.site-form {
		padding: var(--space-0-5) var(--space-1);
		border-radius: var(--radius-xs);
		background: var(--color-fill-subtle);
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: max(0.9em, var(--font-size-xs));
	}
</style>
