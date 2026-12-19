/**
 * The performer picker's one line about linked sections.
 *
 * An assignment made in a linked section is also written to the sections it
 * is linked with, and that consequence used to be stated only beside a header
 * that could be a screen away from the card. The card says it instead, before
 * the press, from the expansion that will do the writing.
 */

/** What the card knows about the link its section belongs to. */
export interface LinkScope {
	/** Every other section in the link, as the Linking panel names them. */
	peers: readonly string[];
	/** The peers the pressed answer would rewrite. Absent with no answer to describe. */
	reached?: readonly string[];
	/** `Edit this section only` is on for the section, so no edit leaves it. */
	sectionOnly: boolean;
}

const all = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const any = new Intl.ListFormat('en', { style: 'long', type: 'disjunction' });

function stays(names: readonly string[]): string {
	return `${all.format(names)} ${names.length === 1 ? 'stays as it is' : 'stay as they are'}`;
}

/**
 * The line, for the answer as it stands.
 *
 * Every section the press changes is named, and so is every linked section it
 * leaves alone: a peer missing from the first list is a peer the reader would
 * otherwise have to go and check.
 */
export function linkScopeLine(scope: LinkScope, onlyHere: boolean): string {
	if (scope.sectionOnly) return `Editing this section only. ${stays(scope.peers)}.`;
	if (onlyHere) return stays(scope.peers);
	if (!scope.reached) return `Linked with ${all.format(scope.peers)}`;
	const kept = scope.peers.filter((peer) => !scope.reached?.includes(peer));
	if (scope.reached.length === 0) return `Changes nothing in ${any.format(scope.peers)}`;
	return kept.length === 0
		? `Also changes ${all.format(scope.reached)}`
		: `Also changes ${all.format(scope.reached)}, not ${any.format(kept)}`;
}
