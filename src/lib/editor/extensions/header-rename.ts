import { profileProjection } from './conversion-effects.js';
import { profileForState } from './conversion-state.js';
import { isolateHistory } from '@codemirror/commands';
import { EditorState, StateEffect, StateField, Transaction } from '@codemirror/state';
import type { ChangeDesc, Extension, TransactionSpec } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { PerformerId, PerformerRecord, TextEdit, TextRange } from '#lib/core/types.js';
import { parseDocument } from '#lib/core/parser.js';
import {
	endsOnJointSeparator,
	findHeaderRenameTargets,
	headerNameAtoms,
	isMirrorableHeaderName,
	nameBreaksHeaderStructure,
	type MirroredName
} from '#lib/performers/header-rename.js';
import { jointMembers } from '#lib/performers/legend-groups.js';
import { decodeLegendText } from '#lib/core/legend.js';
import { findExactPerformer, renamedPerformer } from '#lib/performers/identity.js';
import { conversionRosterEffect, validPerformerRecordDelta } from './conversion-roster.js';
import {
	editorCallbacksField,
	editorComposingField,
	editorContextField,
	parsedDocumentForState,
	setComposingEffect
} from './editor-state.js';

/** The performer name currently being edited and the headers mirroring it. */
interface HeaderRenameSession {
	performerId: PerformerId;
	/** The spelling the edited header had when this rename began. */
	previousName: string;
	/** The roster record as it stood when this rename began. */
	original?: PerformerRecord;
	/**
	 * True when import added the performer for this name as it was being typed
	 * (`typedDiscoveryField`). The spelling it began with was a letter on the
	 * way to the name and nobody's name before, so it is kept as no alias.
	 */
	unfinished?: true;
	/** The edited occurrence, in current-document coordinates. */
	source: TextRange;
	/**
	 * Every mirrored occurrence, in current-document coordinates, with the
	 * spelling it had when this rename began. Empty for a performer named in
	 * the edited header alone: the record follows the name and nothing else.
	 */
	targets: MirroredName[];
}

/** One applied step of a header rename, reported to the shell. */
interface HeaderRename {
	performerId: PerformerId;
	/**
	 * The spelling the rename began on, which the performer goes on answering
	 * to. Empty for a name still being typed for the first time
	 * (`HeaderRenameSession.unfinished`), whose first letters are no alias.
	 */
	previousName: string;
	/**
	 * The name the performer has after this step. It is the roster's own name
	 * when the step gives the other headers their spelling back, which is not
	 * `previousName` where the edited header spelled an alias.
	 */
	displayName: string;
	/** Number of other headers kept in sync. */
	occurrences: number;
	/** True only for the first step of a rename. */
	started: boolean;
	/**
	 * Set when the typed name is another performer's, or a joint of roster
	 * performers: the names this header now reads. The other headers keep their
	 * spelling, and the performer keeps its name.
	 */
	reassignedTo?: readonly string[];
}

/**
 * What a typed header name did to the other headers, drawn beside the header
 * that was edited until the next edit lands somewhere else.
 */
export interface HeaderRenameReceipt {
	/** `reassigned`: the name was other performers', so nothing else changed. */
	kind: 'renamed' | 'reassigned';
	performerId: PerformerId;
	/** The name before the edit, as the roster spells it. */
	previousName: string;
	/** The name typed, as the roster spells it. */
	displayName: string;
	/** For `reassigned`: the performers the header was given to. */
	reassignedTo?: readonly string[];
	/** The spelling to write back in the edited header. */
	previousText: string;
	original?: PerformerRecord;
	/** The edited occurrence, in current-document coordinates. */
	source: TextRange;
	/**
	 * Every other occurrence, in current-document coordinates, with the
	 * spelling to write back there.
	 */
	targets: MirroredName[];
}

function mapRange(range: TextRange, changes: ChangeDesc): TextRange {
	return { from: changes.mapPos(range.from, -1), to: changes.mapPos(range.to, 1) };
}

function mapTargets(targets: readonly MirroredName[], changes: ChangeDesc): MirroredName[] {
	return targets.map((target) => ({ ...target, ...mapRange(target, changes) }));
}

// Mapped so a session set by this filter follows changes another filter
// appends to the same transaction (legend cleanup pruning a group, say). Its
// positions are in the document the mirrored edits leave, so it rides a
// `sequential` spec of its own after them (`appended`), and is only mapped
// through what comes after.
const setHeaderRenameSessionEffect = StateEffect.define<HeaderRenameSession | undefined>({
	map: (session, changes) =>
		session && {
			...session,
			source: mapRange(session.source, changes),
			targets: mapTargets(session.targets, changes)
		}
});
export const headerRenameEffect = StateEffect.define<HeaderRename>();
// `null` clears. It cannot be `undefined`: an effect whose `map` returns that is
// dropped from the transaction, and the receipt would outlive its own clearing.
const setHeaderRenameReceiptEffect = StateEffect.define<HeaderRenameReceipt | null>({
	map: (receipt, changes) =>
		receipt && {
			...receipt,
			source: mapRange(receipt.source, changes),
			targets: mapTargets(receipt.targets, changes)
		}
});

/**
 * Track the name being renamed instead of re-deriving it from each keystroke.
 *
 * Diffing every transaction on its own would misread a normal edit as a rename
 * whenever the intermediate text happened to match another header. The session
 * pins the performer identity resolved when the rename began and follows it
 * through the changes until the caret leaves the name or an edit lands
 * elsewhere.
 */
export const headerRenameSessionField = StateField.define<HeaderRenameSession | undefined>({
	create: () => undefined,
	update(value, transaction) {
		for (const effect of transaction.effects) {
			if (effect.is(setHeaderRenameSessionEffect)) {
				return effect.value;
			}
		}
		// A document change that the filter did not claim (an edit elsewhere,
		// undo or redo) ends the rename. Provisional IME text inside the name is
		// claimed: the filter carries the session through it.
		if (transaction.docChanged || !value) {
			return undefined;
		}
		if (transaction.selection) {
			const head = transaction.selection.main.head;
			return head >= value.source.from && head <= value.source.to ? value : undefined;
		}
		return value;
	}
});

/**
 * The receipt of the last typed rename. It outlives the rename session, which
 * ends when the caret leaves the name: the receipt stays until a document
 * change that is not part of the same rename, so the consequence is still on
 * screen when the user looks up from the header.
 */
export const headerRenameReceiptField = StateField.define<HeaderRenameReceipt | undefined>({
	create: () => undefined,
	update(value, transaction) {
		for (const effect of transaction.effects) {
			if (effect.is(setHeaderRenameReceiptEffect)) {
				return effect.value ?? undefined;
			}
		}
		if (!value || !transaction.docChanged) {
			return value;
		}
		// An unsettled name (empty, or padded) keeps the rename open without
		// mirroring. The other headers still read what the receipt says.
		const open = transaction.effects.some(
			(effect) => effect.is(setHeaderRenameSessionEffect) && effect.value !== undefined
		);
		return open
			? {
					...value,
					source: mapRange(value.source, transaction.changes),
					targets: mapTargets(value.targets, transaction.changes)
				}
			: undefined;
	}
});

/**
 * The performers import added in the last document change, and the one region
 * that change wrote.
 *
 * A name typed into a header that is already closed (`[Verse 1]`, then
 * `: Kito`) is a complete header at its first letter, so `K` is on the roster
 * before the name is finished. The letters after it are a rename of that
 * performer like any other, except that `K` was never a name anybody had: kept
 * as an alias it would answer for the next name typed that begins with it, and
 * the letter after that would rename this performer in every header.
 */
const typedDiscoveryField = StateField.define<
	{ performerIds: readonly PerformerId[]; written: TextRange } | undefined
>({
	create: () => undefined,
	update(value, transaction) {
		if (!transaction.docChanged) {
			return value;
		}
		const performerIds = transaction.effects.flatMap((effect) =>
			effect.is(conversionRosterEffect) && effect.value.before.length === 0
				? effect.value.after.map((record) => record.id)
				: []
		);
		let written: TextRange | undefined;
		let count = 0;
		transaction.changes.iterChangedRanges((_fromA, _toA, from, to) => {
			count += 1;
			written = { from, to };
		});
		return performerIds.length > 0 && count === 1 && written
			? { performerIds, written }
			: undefined;
	}
});

/**
 * The one contiguous region a transaction changed, if there is exactly one.
 *
 * Adjacent changes are reported as a single range, so replacing a selection
 * counts as one edit. Anything genuinely scattered is left alone: a rename is
 * always one localized edit.
 */
function singleChangedRange(changes: ChangeDesc): TextRange | undefined {
	let range: TextRange | undefined;
	let count = 0;
	changes.iterChangedRanges((fromA, toA) => {
		count += 1;
		range = { from: fromA, to: toA };
	});
	return count === 1 ? range : undefined;
}

function beginSession(state: EditorState, change: TextRange): HeaderRenameSession | undefined {
	const context = state.field(editorContextField, false);
	const roster = context?.performers ?? [];
	if (roster.length === 0) {
		return undefined;
	}

	const found = findHeaderRenameTargets(parsedDocumentForState(state), roster, change);
	if (!found) {
		return undefined;
	}
	const session: HeaderRenameSession = found;
	const original = roster.find((record) => record.id === found.performerId);
	if (original) {
		session.original = original;
	}
	const typed = state.field(typedDiscoveryField, false);
	if (
		typed?.performerIds.includes(found.performerId) &&
		found.source.from <= typed.written.from &&
		typed.written.to <= found.source.to
	) {
		session.unfinished = true;
	}
	return session;
}

/**
 * The other performer a typed name already belongs to.
 *
 * Typing a singer's name over another singer's is the plain way to correct one
 * header, so it must not turn every header of the first singer into the second.
 * A spelling the renamed performer answered to before the edit is a rename back
 * and not another singer.
 */
function otherPerformerNamed(
	name: string,
	roster: readonly PerformerRecord[],
	session: HeaderRenameSession
): PerformerRecord | undefined {
	const other = findExactPerformer(
		name,
		roster.filter((record) => record.id !== session.performerId)
	);
	if (!other) {
		return undefined;
	}
	const own = session.original;
	if (
		own &&
		other.displayName !== name &&
		(own.displayName === name || own.aliases.includes(name))
	) {
		return undefined;
	}
	return other;
}

function sameRecord(left: PerformerRecord, right: PerformerRecord): boolean {
	return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Mirror a performer-name edit from one section header into every other header
 * that names the same performer, and carry the roster record with the name.
 *
 * The mirrored edits are appended to the transaction that caused them, so the
 * document is never briefly inconsistent, one snapshot is emitted, and one undo
 * restores every header at once, the same contract `legendCleanupFilter` uses.
 * A performer named in the edited header alone has nothing to mirror, and the
 * rename runs all the same: the record follows the name in that transaction,
 * ahead of import, which would otherwise read each spelling typed on the way
 * as somebody new.
 * Atomic domain edits already describe their complete scope and must not become
 * global renames. Undo and redo are exempt so history replays byte for byte.
 * Provisional IME text is never mirrored, so a composition is never
 * interrupted: `composedRename` settles the name when the composition ends.
 * The find bar's replace is never mirrored either: it writes the matches it
 * previewed and no others, and `replacedRename` follows it in the roster.
 */
export function headerRenameFilter(): Extension {
	const filter = EditorState.transactionFilter.of((transaction) => {
		if (
			transaction.annotation(profileProjection) ||
			profileForState(transaction.startState) === 'musixmatch'
		)
			return transaction;
		const composing = transaction.startState.field(editorComposingField, false) === true;
		// The transaction that ends a composition changes no text of its own.
		const settles =
			composing &&
			transaction.effects.some((effect) => effect.is(setComposingEffect) && !effect.value);
		if (!transaction.docChanged && !settles) {
			return transaction;
		}
		const userEvent = transaction.annotation(Transaction.userEvent);
		if (userEvent === 'undo' || userEvent === 'redo' || transaction.isUserEvent('input.atomic')) {
			return transaction;
		}

		if (transaction.isUserEvent('input.replace')) {
			return transaction.docChanged ? replacedRename(transaction) : transaction;
		}

		const active = transaction.startState.field(headerRenameSessionField, false);
		if (composing) {
			return composedRename(transaction, active, settles);
		}

		const change = singleChangedRange(transaction.changes);
		if (!change) {
			return transaction;
		}
		const continues = active !== undefined && nameHolds(active, change);
		const session = continues ? active : beginSession(transaction.startState, change);
		return session ? mirroredRename(transaction, session, continues) : transaction;
	});
	return [typedDiscoveryField, filter];
}

/**
 * A find-bar replace that lands in a performer's name in a header.
 *
 * `Replace` and `Replace all` change the matches the bar counted and nothing
 * else, so a header the search did not match keeps its spelling. What follows
 * is the roster. When the replace leaves no header on the spelling it changed,
 * and every header it changed reads one new name that is nobody else's, that
 * name is the performer's from now on: the record is renamed in the same
 * transaction, so it keeps its color and aliases and one undo puts the text
 * and the record back. While another header still carries the old spelling,
 * the changed header names somebody new, as any other edit there would.
 *
 * Both commands come through here and the answer reads only the document and
 * the changes, so `Replace all` and a `Replace` of the same matches agree.
 */
function replacedRename(transaction: Transaction): Transaction | readonly TransactionSpec[] {
	const { startState, changes, newDoc } = transaction;
	const roster = startState.field(editorContextField, false)?.performers ?? [];
	const touched = headerNameAtoms(parsedDocumentForState(startState), roster).filter(
		(atom) => atom.performerId !== undefined && changes.touchesRange(atom.from, atom.to)
	);
	if (touched.length === 0) {
		return transaction;
	}

	const after = headerNameAtoms(parseDocument(newDoc.toString()), roster);
	const effects: StateEffect<unknown>[] = [];
	let renamed = roster;
	for (const performer of roster) {
		const spellings = touched
			.filter((atom) => atom.performerId === performer.id)
			.map((atom) => {
				const range = mapRange(atom, changes);
				return { old: atom.text, next: newDoc.sliceString(range.from, range.to) };
			})
			.filter((spelling) => spelling.next !== spelling.old);
		const [first] = spellings;
		if (
			!first ||
			spellings.some((spelling) => spelling.old !== first.old || spelling.next !== first.next) ||
			!isMirrorableHeaderName(first.next) ||
			after.some((atom) => atom.text === first.old)
		) {
			continue;
		}
		const previousName = decodeLegendText(first.old);
		const displayName = decodeLegendText(first.next);
		if (findExactPerformer(displayName, renamed) || jointMembers(first.next, renamed)) {
			continue;
		}
		const record = renamedPerformer(performer, previousName, displayName);
		renamed = renamed.map((entry) => (entry.id === performer.id ? record : entry));
		effects.push(
			headerRenameEffect.of({
				performerId: performer.id,
				previousName,
				displayName,
				occurrences: spellings.length - 1,
				started: false
			}),
			conversionRosterEffect.of({ before: [performer], after: [record] })
		);
	}
	return effects.length > 0 ? [transaction, { effects, sequential: true }] : transaction;
}

/** Whether a change stays inside the name a rename is editing. */
function nameHolds(session: HeaderRenameSession, change: TextRange): boolean {
	return session.source.from <= change.from && change.to <= session.source.to;
}

/**
 * A rename typed through a composition: a dead key, an accent popup, an IME.
 *
 * The text of an open composition is provisional, and writing into the
 * document under it can break the composition, so no header is mirrored yet.
 * The open rename is carried through instead, so its session and its receipt
 * are still there when the composition ends, and the transaction that ends it
 * mirrors the name it settled on as part of the composition's own history
 * event. Without this the composed letter stayed in one header while the
 * others kept the spelling typed before it, with no receipt left to answer.
 *
 * A composition begins no rename: with no session open it is left alone.
 */
function composedRename(
	transaction: Transaction,
	active: HeaderRenameSession | undefined,
	settles: boolean
): Transaction | readonly TransactionSpec[] {
	if (!active) {
		return transaction;
	}
	if (transaction.docChanged) {
		const change = singleChangedRange(transaction.changes);
		if (!change || !nameHolds(active, change)) {
			return transaction;
		}
	}
	if (settles) {
		return mirroredRename(transaction, active, true, 'input.type.compose');
	}
	return [
		transaction,
		{
			effects: setHeaderRenameSessionEffect.of({
				...active,
				source: mapRange(active.source, transaction.changes),
				targets: mapTargets(active.targets, transaction.changes)
			}),
			sequential: true
		}
	];
}

/**
 * Bring every other header, the roster and the receipt in line with the name
 * as the transaction leaves it in the edited header.
 */
function mirroredRename(
	transaction: Transaction,
	session: HeaderRenameSession,
	continues: boolean,
	userEvent?: string
): Transaction | readonly TransactionSpec[] {
	// Insertions at either end of the name belong to the name, so the start
	// maps before and the end maps after the inserted text.
	const source = mapRange(session.source, transaction.changes);
	let name = transaction.newDoc.sliceString(source.from, source.to);
	const targets = mapTargets(session.targets, transaction.changes).sort(
		(left, right) => left.from - right.from
	);

	// The name was never being renamed if it survives whole beside the
	// structure just typed (`Kim, Mara`: a new group in front of it). Put
	// back what the letters before the comma mirrored, then end the rename.
	let reverted = false;
	if (nameBreaksHeaderStructure(name)) {
		const kept = name.split(/[[\]<>,\n\r]/u).some((piece) => piece.trim() === session.previousName);
		if (!continues || !kept) {
			return transaction;
		}
		name = session.previousName;
		reverted = true;
	}

	// An empty or padded name, or a joint waiting for its next member, is
	// still being typed: the rename stays open and nothing is mirrored.
	if (!isMirrorableHeaderName(name) || endsOnJointSeparator(name)) {
		return [
			transaction,
			{
				effects: setHeaderRenameSessionEffect.of({ ...session, source, targets }),
				sequential: true
			}
		];
	}

	const previousName = decodeLegendText(session.previousName);
	const displayName = decodeLegendText(name);
	const roster = transaction.startState.field(editorContextField, false)?.performers ?? [];
	const performer = roster.find((record) => record.id === session.performerId);
	// The name is another performer's: this header changes hands and every
	// other header goes back to, or stays on, the spelling it had. A name
	// typed back to where it began does the same.
	const back = name === session.previousName;
	const other = back ? undefined : otherPerformerNamed(displayName, roster, session);
	// A joint whose members are all roster performers is singers taking this
	// header (`Kito & June`, or `& June` added after the name), read against
	// the roster as the rename found it. One unknown member makes it a name.
	const joint =
		back || other
			? undefined
			: jointMembers(
					name,
					roster.map((record) =>
						record.id === session.performerId ? (session.original ?? record) : record
					)
				);
	const takers = other ? [other] : joint;
	const restores = back || takers !== undefined;
	// What the performer is called once the other headers have their own
	// spelling back. The edited header may have spelled an alias.
	const restoredName = session.original?.displayName ?? previousName;
	// The spelling the performer goes on answering to under a new name.
	const alias = session.unfinished ? '' : previousName;

	const edits: TextEdit[] = [];
	const nextTargets: MirroredName[] = [];
	let delta = 0;
	let sourceShift = 0;

	for (const target of targets) {
		// A header gets its own spelling back, never the edited header's.
		const mirrored = restores ? target.original : name;
		if (transaction.newDoc.sliceString(target.from, target.to) !== mirrored) {
			edits.push({ from: target.from, to: target.to, insert: mirrored });
		}
		const from = target.from + delta;
		nextTargets.push({ from, to: from + mirrored.length, original: target.original });
		const growth = mirrored.length - (target.to - target.from);
		delta += growth;
		if (target.to <= source.from) {
			sourceShift += growth;
		}
	}

	const nextSession: HeaderRenameSession = {
		...session,
		source: { from: source.from + sourceShift, to: source.to + sourceShift },
		targets: nextTargets
	};
	const rename: HeaderRename = {
		performerId: session.performerId,
		// The roster holds decoded names; the headers keep their own spelling.
		previousName: alias,
		displayName: restores ? restoredName : displayName,
		occurrences: targets.length,
		started: !continues
	};
	const receipt: HeaderRenameReceipt = {
		kind: takers ? 'reassigned' : 'renamed',
		performerId: session.performerId,
		previousName,
		displayName: other ? other.displayName : displayName,
		previousText: session.previousName,
		source: nextSession.source,
		targets: nextTargets
	};
	if (takers) {
		// The performer who had the header is not news when it stays in a
		// joint (`Mara Lune & June`): the receipt names who joined.
		const names = [...new Set(takers.map((record) => record.displayName))];
		const joined = names.filter((entry) => entry !== restoredName);
		rename.reassignedTo = receipt.reassignedTo = joined.length > 0 ? joined : names;
	}
	if (session.original) {
		receipt.original = session.original;
	}
	const renamed =
		performer &&
		(restores
			? (session.original ?? renamedPerformer(performer, previousName, previousName))
			: displayName.trim()
				? renamedPerformer(performer, alias, displayName.trim())
				: undefined);
	// A name typed back to where it began leaves nothing to report. Neither
	// does a name no other header spells: the header being typed in is the
	// whole of the change.
	const reported = !reverted && displayName !== previousName && targets.length > 0;
	const effects = [
		setHeaderRenameSessionEffect.of(reverted ? undefined : nextSession),
		setHeaderRenameReceiptEffect.of(reported ? receipt : null),
		headerRenameEffect.of(rename),
		...(performer && renamed && !sameRecord(performer, renamed)
			? [conversionRosterEffect.of({ before: [performer], after: [renamed] })]
			: [])
	];
	return appended(transaction, edits, effects, userEvent);
}

/**
 * The transaction with mirrored edits and the effects that describe them.
 *
 * The effects hold positions in the document after the edits. CodeMirror maps
 * the effects of a `sequential` spec against the document that spec's own
 * changes start from, so on one spec with edits that grow the text a position
 * past the old end throws and the keystroke is lost. The edits and the effects
 * are therefore two specs, each sequential to the one before.
 */
function appended(
	transaction: Transaction,
	edits: readonly TextEdit[],
	effects: readonly StateEffect<unknown>[],
	userEvent?: string
): readonly TransactionSpec[] {
	const described: TransactionSpec = { effects, sequential: true };
	if (userEvent) {
		described.userEvent = userEvent;
	}
	return [
		transaction,
		...(edits.length > 0 ? [{ changes: [...edits], sequential: true }] : []),
		described
	];
}

type ReceiptAction = 'undo' | 'only-here';

/**
 * The receipt's two answers, as one atomic transaction each.
 *
 * `undo` puts the old spelling back in every header, the edited one included.
 * `only-here` puts it back in every other header and leaves the edited one on
 * the name that was typed. Each header gets the spelling it had, which is not
 * always the edited header's: one may name the performer and another an
 * alias. Both hand the performer its record back, so the old name is on the
 * roster again with no alias pointing at the new one. Neither reaches into
 * history: the typed rename may span several undo groups, and this reverses
 * all of it against the document as it stands.
 */
export function headerRenameReceiptAction(
	state: EditorState,
	action: ReceiptAction
): TransactionSpec | undefined {
	const receipt = state.field(headerRenameReceiptField, false);
	if (!receipt || receipt.kind !== 'renamed') {
		return undefined;
	}
	const restored: MirroredName[] = [
		...(action === 'undo' ? [{ ...receipt.source, original: receipt.previousText }] : []),
		...receipt.targets
	];
	const changes = restored
		.filter((range) => state.sliceDoc(range.from, range.to) !== range.original)
		.map((range) => ({ from: range.from, to: range.to, insert: range.original }))
		.sort((left, right) => left.from - right.from);
	const roster = state.field(editorContextField, false)?.performers ?? [];
	const current = roster.find((record) => record.id === receipt.performerId);
	const delta =
		current && receipt.original && !sameRecord(current, receipt.original)
			? { before: [current], after: [receipt.original] }
			: undefined;
	return {
		changes,
		effects: [
			setHeaderRenameSessionEffect.of(undefined),
			setHeaderRenameReceiptEffect.of(null),
			headerRenameEffect.of({
				performerId: receipt.performerId,
				previousName: receipt.previousName,
				displayName: receipt.original?.displayName ?? receipt.previousName,
				occurrences: receipt.targets.length,
				started: false
			}),
			...(delta && validPerformerRecordDelta(roster, delta)
				? [conversionRosterEffect.of(delta)]
				: [])
		],
		annotations: [
			Transaction.userEvent.of('input.atomic'),
			Transaction.addToHistory.of(true),
			isolateHistory.of('full')
		]
	};
}

/** `2 other headers`, as the receipt and the announcements count them. */
export function otherHeaders(count: number): string {
	return `${count} other ${count === 1 ? 'header' : 'headers'}`;
}

/**
 * Why a typed name changed one header only: `Kito is already a performer, so
 * only this header changed.`, or `Kito and June are already performers, …`.
 */
export function reassignedSentence(names: readonly string[]): string {
	const last = names.at(-1) ?? '';
	const subject =
		names.length < 2
			? `${last} is already a performer`
			: `${names.slice(0, -1).join(', ')} and ${last} are already performers`;
	return `${subject}, so only this header changed.`;
}

function renameAnnouncement(rename: HeaderRename): string | undefined {
	// As the receipt: with no other header there is nothing to say.
	if (rename.occurrences === 0) {
		return undefined;
	}
	if (rename.reassignedTo !== undefined) {
		return reassignedSentence(rename.reassignedTo);
	}
	return rename.started
		? `Renaming ${rename.previousName} in ${otherHeaders(rename.occurrences)}. Undo and Only this header are beside the header.`
		: undefined;
}

/** Report applied header renames so the shell can follow them in the roster. */
export function headerRenameNotifier(): Extension {
	return EditorView.updateListener.of((update) => {
		for (const transaction of update.transactions) {
			for (const effect of transaction.effects) {
				if (!effect.is(headerRenameEffect)) {
					continue;
				}
				const callbacks = update.state.field(editorCallbacksField, false);
				const announcement = renameAnnouncement(effect.value);
				if (announcement) {
					callbacks?.onAnnouncement(announcement);
				}
				callbacks?.onPerformerRenamed?.(effect.value);
			}
		}
	});
}
