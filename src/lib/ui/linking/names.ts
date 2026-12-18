// Rules: docs/subsystems/section-links.md.

/** A section as a sentence can refer to it: its own name and what kind of part it is. */
export interface NamedSection {
	name: string;
	/** `headerSemanticKey`'s answer, or the header's own word where it has none. */
	kind?: string;
}

/**
 * English nouns for the kinds a header vocabulary can spell. The key is the
 * language pack's semantic key, so `Refreng 2` counts as a chorus without this
 * file knowing Norwegian. A kind it has no noun for is a "section".
 */
const NOUNS = new Map<string, readonly [string, string]>([
	['chorus', ['chorus', 'choruses']],
	['prechorus', ['pre-chorus', 'pre-choruses']],
	['postchorus', ['post-chorus', 'post-choruses']],
	['refrain', ['refrain', 'refrains']],
	['verse', ['verse', 'verses']],
	['bridge', ['bridge', 'bridges']],
	['intro', ['intro', 'intros']],
	['outro', ['outro', 'outros']],
	['interlude', ['interlude', 'interludes']],
	['breakdown', ['breakdown', 'breakdowns']],
	['hook', ['hook', 'hooks']]
]);

/** `choruses` for three choruses, `sections` for a chorus and an intro. */
export function sectionNoun(sections: readonly NamedSection[], count = sections.length): string {
	const kind = sections[0]?.kind;
	const noun =
		kind !== undefined && sections.every((section) => section.kind === kind)
			? NOUNS.get(kind)
			: undefined;
	return (noun ?? ['section', 'sections'])[count === 1 ? 0 : 1];
}

/** `3 choruses`, `5 sections`. */
export function sectionCount(sections: readonly NamedSection[]): string {
	return `${sections.length} ${sectionNoun(sections)}`;
}

/** `Chorus 1 & 3`, `Chorus 1, 2 & 3`, `Intro & Outro`: every name, the shared word once. */
export function joinNames(names: readonly string[]): string {
	const parts = names.map((name) => /^(.*?) (\d+)$/u.exec(name));
	const prefix = parts[0]?.[1];
	const shared =
		names.length > 1 && prefix !== undefined && parts.every((part) => part?.[1] === prefix);
	const items = shared ? parts.map((part) => part![2]!) : [...names];
	const joined =
		items.length < 3 ? items.join(' & ') : `${items.slice(0, -1).join(', ')} & ${items.at(-1)}`;
	return shared ? `${prefix} ${joined}` : joined;
}

/**
 * How a set of sections is named beside a lyric line.
 *
 * Up to three are read at a glance, so they are named. Past that a list of
 * names is a puzzle (which one is missing?) and the count says what matters;
 * the full list stays available to a tooltip and to assistive technology
 * through `joinNames`.
 */
export function groupLabel(sections: readonly NamedSection[]): string {
	return sections.length <= 3
		? joinNames(sections.map((section) => section.name))
		: sectionCount(sections);
}

/** `1 line`, `3 lines`. */
export function lineCount(count: number): string {
	return `${count} ${count === 1 ? 'line' : 'lines'}`;
}
