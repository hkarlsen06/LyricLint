// Rules: docs/subsystems/section-links.md.
import { sectionNoun, type NamedSection } from './names.js';

/** Where the next key lands, as counts: the linked sections and how many it reaches. */
export interface EditingScope {
	/** Every section in the link, the one being edited included. */
	members: readonly NamedSection[];
	/** How many of the other sections typing reaches. */
	reach: number;
	/** `Edit this section only` is on for the section being edited. */
	local: boolean;
	/** Deleting lands somewhere the typing does not. */
	keysDiffer: boolean;
}

/**
 * The scope in the fewest words that cannot be clipped: `Editing 3 choruses`.
 *
 * A phone has no room for the names, and a list cut short loses the one name
 * that differs. A count loses nothing when it is whole, and the names are one
 * press away. `Typing edits` instead of `Editing` says that deleting lands
 * somewhere else, which the open bar then spells out per key.
 */
export function editingScopeLabel(scope: EditingScope): string {
	if (scope.local) return 'Editing this section only';
	const total = scope.members.length;
	const reached = Math.min(total, scope.reach + 1);
	const verb = scope.keysDiffer ? 'Typing edits' : 'Editing';
	const noun = sectionNoun(scope.members, total);
	return reached === total ? `${verb} ${total} ${noun}` : `${verb} ${reached} of ${total} ${noun}`;
}
