<script lang="ts">
	import { tick, untrack } from 'svelte';
	import CheckIcon from 'phosphor-svelte/lib/CheckIcon';
	import CopyIcon from 'phosphor-svelte/lib/CopyIcon';
	import DownloadSimpleIcon from 'phosphor-svelte/lib/DownloadSimpleIcon';
	import ExportIcon from 'phosphor-svelte/lib/ExportIcon';
	import WarningIcon from 'phosphor-svelte/lib/WarningIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import { dismissOnOutside } from '#lib/interaction/dismiss.js';
	import { describeControl } from '#lib/ui/state/control-tooltip.svelte.js';
	import { profileLabels } from '#lib/profiles/types.js';
	import { otherProfile } from '#lib/persistence/writing.js';
	import { parseDocument } from '#lib/core/parser.js';
	import type { Diagnostic, DiagnosticFix, TextRange } from '#lib/core/types.js';
	import {
		accountConflict,
		conflictRange,
		followConflicts,
		type ExportConflict
	} from '#lib/core/export-merge.js';
	import { diagnosticKey } from '#lib/diagnostics/order.js';
	import {
		applyFixes,
		exportFindingKeys,
		exportFindings,
		lineOfOffset,
		outputSegments,
		rangeOfLine
	} from '../state/export-checks.js';
	import { buildRuleContext } from '../state/wiring.js';
	import ExportChecks from './ExportChecks.svelte';
	import type { WorkbenchController } from '../state/workbench.svelte.js';

	type RulesEngine = Pick<typeof import('#lib/rules/engine.js'), 'runRules' | 'collectSafeFixes'>;

	let {
		controller,
		loadRules = () => import('#lib/rules/engine.js')
	}: {
		controller: WorkbenchController;
		/** Injectable so a component test can stand in for the lazy rules chunk. */
		loadRules?: () => Promise<RulesEngine>;
	} = $props();
	const titleId = $props.id();
	const noticeId = `${titleId}-update`;
	const keptId = `${titleId}-kept`;
	const keptLabel = 'Edited copy kept';
	let dialog: HTMLDialogElement;
	let opener: HTMLButtonElement;
	let discard = $state.raw<HTMLButtonElement>();
	let open = $state(false);
	let output = $state('');
	let session = 0;
	let error = $state('');
	let copied = $state(false);
	let copyRequest = 0;
	const target = $derived(otherProfile(controller.profile));
	const main = $derived(profileLabels[controller.profile]);
	/** An output edited by hand is kept with the draft, whatever the draft does next. */
	const edited = $derived(controller.writing.phase === 'writing' && !!controller.writing.export);

	/*
	 * An edited output outlives edits to the draft. When the draft has changed
	 * since, opening brings its changes into the kept output and this row says
	 * what that did, with the way back. It stays for as long as the dialog is
	 * open, so the output below never moves under the reader; its line jumps and
	 * Undo last until the output is edited, since that is how long they stay true.
	 */
	interface UpdateNotice {
		state: 'updated' | 'apart' | 'restored' | 'replaced';
		/** One-based output lines that carry the draft's change. */
		lines: number[];
		removed: number;
		/** Lines both sides changed, kept as written and listed in the review. */
		held: number;
		/** The output this notice describes; its jumps and Undo hold while the field shows it. */
		text: string;
		/** What Undo puts back. */
		undo?: { text: string; base: string | undefined };
	}
	/** Raised by a line the draft changed after it was edited here. */
	const CONFLICT_RULE = 'export.draft-changed';
	const NOTICE_LINES = 4;
	let notice = $state.raw<UpdateNotice>();
	let noticeText = $state<HTMLParagraphElement>();
	let shownLine = $state<number>();
	/** What the draft generates now, read once per open. */
	let generated = $state<string>();
	/** The generated output the field's text has answered for. */
	let accounted: string | undefined;
	let held: { id: number; conflict: ExportConflict }[] = [];
	/** The output `held` was last placed in: its conflicts are followed from here. */
	let heldText = '';
	const heldRows = new WeakMap<Diagnostic, number>();
	const noticeLive = $derived(notice !== undefined && notice.text === output);
	const startOver = $derived(edited && generated !== undefined && generated !== output);

	function count(amount: number, noun: string): string {
		return amount === 1 ? `1 ${noun}` : `${amount} ${noun}s`;
	}
	const sentence = $derived.by(() => {
		if (!notice) return '';
		if (notice.state === 'apart')
			return `Your ${main} draft changed too much to update this export line by line. Your edited export is kept.`;
		if (notice.state === 'restored') return 'Your edited export is back as you left it.';
		if (notice.state === 'replaced') return `Started over from your ${main} draft.`;
		const { lines, removed } = notice;
		const lead =
			lines.length > 0 && removed > 0
				? `Updated ${count(lines.length, 'line')} and removed ${removed} from your ${main} draft.`
				: lines.length > 0
					? `Updated ${count(lines.length, 'line')} from your ${main} draft.`
					: removed > 0
						? `Removed ${count(removed, 'line')} your ${main} draft no longer has.`
						: `Your ${main} draft changed since you edited this export.`;
		return notice.held === 0
			? lead
			: `${lead} ${count(notice.held, 'line')} you had edited ${notice.held === 1 ? 'is' : 'are'} kept as you wrote ${notice.held === 1 ? 'it' : 'them'}, with the draft's wording under ${profileLabels[target]} review.`;
	});

	// The destination's own rules, run over the output as it stands. The main
	// draft is reviewed in its own format, so without this the first reader to
	// check the other format's conventions was the other platform.
	let engine = $state.raw<RulesEngine>();
	let checkStatus = $state<'checking' | 'ready' | 'failed'>('checking');
	let findings = $state.raw<Diagnostic[]>([]);
	let sections = $state.raw<string[]>([]);
	let left = $state.raw<ReadonlySet<string>>(new Set());
	let openFinding = $state.raw<Diagnostic>();
	let field = $state<HTMLTextAreaElement>();
	let marks = $state<HTMLDivElement>();
	let checkTimer: ReturnType<typeof setTimeout> | undefined;
	let checkPending = false;
	/**
	 * A line both sides changed, as a row in the review: the output keeps its own
	 * wording and the row carries the draft's. A conflict whose lines were edited
	 * since is answered by that edit. Each row stays with the lines it was raised
	 * on, through whatever is typed around them: the same words on another line,
	 * a chorus repeating, are not what was asked about.
	 */
	function heldFindings(text: string): Diagnostic[] {
		const followed = followConflicts(
			heldText,
			text,
			held.map((entry) => entry.conflict)
		);
		heldText = text;
		const gone: number[] = [];
		held.forEach((entry, index) => {
			const conflict = followed[index];
			if (conflict && conflictRange(text, conflict)) entry.conflict = conflict;
			else gone.push(entry.id);
		});
		for (const id of gone) answer(id);
		if (gone.length > 0) keepBase();
		return held.map((entry) => {
			const { mine, theirs } = entry.conflict;
			const place = conflictRange(text, entry.conflict)!;
			// Dropping a line takes its line break with it.
			const edit =
				theirs.length > 0
					? { from: place.from, to: place.to, insert: theirs.join('\n') }
					: place.to < text.length
						? { from: place.from, to: place.to + 1, insert: '' }
						: { from: Math.max(0, place.from - 1), to: place.to, insert: '' };
			const here = mine.length === 1 ? 'here' : `these ${mine.length} lines`;
			const row: Diagnostic = {
				ruleId: CONFLICT_RULE,
				severity: 'manual-review',
				message:
					theirs.length > 0
						? `Your ${main} draft changed ${here} too. It now reads: ${theirs.join(' / ')}`
						: mine.length === 1
							? `Your ${main} draft no longer has this.`
							: `Your ${main} draft no longer has these ${mine.length} lines.`,
				explanation: 'You edited this in the export, so it is kept as you wrote it.',
				sourceIds: [],
				from: place.from,
				to: place.to,
				fixes: [
					{
						kind: 'preview',
						label: theirs.length > 0 ? "Use the draft's wording" : 'Remove it here too',
						edit: { baseRevision: 0, edits: [edit] }
					}
				]
			};
			heldRows.set(row, entry.id);
			return row;
		});
	}
	/** One conflict answered: the output has now answered for the draft's wording there. */
	function answer(id: number): void {
		const index = held.findIndex((entry) => entry.id === id);
		if (index === -1 || accounted === undefined) return;
		const result = accountConflict(
			accounted,
			held.map((entry) => entry.conflict),
			held[index]!.conflict
		);
		const ids = held.filter((_entry, at) => at !== index).map((entry) => entry.id);
		held = result.conflicts.map((conflict, at) => ({ id: ids[at]!, conflict }));
		accounted = result.accounted;
	}
	function keepBase(): void {
		if (accounted !== undefined && !error) controller.setExport(output, session, accounted);
	}

	const context = $derived(
		buildRuleContext(
			controller.language,
			controller.performers,
			controller.ruleSet?.version ?? '',
			0,
			target
		)
	);
	// Findings carry offsets into the text they were found in, which typing
	// leaves behind until the next check. They are only ever read against that
	// text: marks and line numbers wait for the check, and a fix settles first.
	let checkedText = $state('');
	const current = $derived(checkedText === output);
	const keys = $derived(exportFindingKeys(findings, checkedText));
	const shown = $derived(findings.filter((_finding, index) => !left.has(keys[index]!)));
	const automatic = $derived(engine ? engine.collectSafeFixes(shown).length : 0);
	// A field shows the empty line after a final line break; a block does not
	// until something follows it, so the layer always ends in one more.
	const shownRange = $derived<TextRange | undefined>(
		openFinding ??
			(noticeLive && shownLine !== undefined ? rangeOfLine(output, shownLine) : undefined)
	);
	const updatedRanges = $derived(
		noticeLive && notice ? notice.lines.map((line) => rangeOfLine(output, line)) : []
	);
	const segments = $derived([
		...outputSegments(
			output,
			current ? shown : [],
			current ? shownRange : undefined,
			current ? updatedRanges : []
		),
		{ text: '\n' }
	]);

	function requestRules(): void {
		checkStatus = 'checking';
		void loadRules().then(
			(loaded) => {
				engine = loaded;
				check();
			},
			() => {
				checkStatus = 'failed';
			}
		);
	}
	function keyOf(finding: Diagnostic | undefined): string | undefined {
		const index = finding ? findings.indexOf(finding) : -1;
		return index === -1 ? undefined : keys[index];
	}
	function check(): void {
		clearTimeout(checkTimer);
		checkPending = false;
		// The open row follows its finding by identity; when the fix settled it,
		// the row closes rather than opening whatever now sits at that offset.
		const open = keyOf(openFinding);
		// The draft's rows come first and do not wait for the rules to load.
		const next = [
			...heldFindings(output),
			...(engine ? exportFindings(engine.runRules(parseDocument(output), context)) : [])
		];
		const nextKeys = exportFindingKeys(next, output);
		findings = next;
		checkedText = output;
		openFinding = open === undefined ? undefined : next[nextKeys.indexOf(open)];
		if (engine) checkStatus = 'ready';
	}
	/**
	 * The same finding and fix, read against the output as it stands now.
	 * Undefined when what was typed since the last check already settled it.
	 */
	function settled(finding: Diagnostic, fix: DiagnosticFix): DiagnosticFix | undefined {
		if (current) return fix;
		const key = keyOf(finding);
		check();
		const fresh = key === undefined ? undefined : findings[keys.indexOf(key)];
		return fresh?.fixes?.find(
			(candidate) => candidate.kind === fix.kind && candidate.label === fix.label
		);
	}
	function checkSoon(): void {
		clearTimeout(checkTimer);
		checkPending = true;
		checkTimer = setTimeout(check, 250);
	}
	/** Bring the flagged text into view without taking focus from the rail. */
	async function reveal(): Promise<void> {
		await tick();
		const mark = marks?.querySelector<HTMLElement>('[data-open]');
		if (!mark || !field) return;
		const top = mark.offsetTop;
		if (top < field.scrollTop || top + mark.offsetHeight > field.scrollTop + field.clientHeight)
			field.scrollTop = Math.max(0, top - field.clientHeight / 3);
	}
	function replaceOutput(text: string): void {
		save(text);
		check();
	}

	let lastRequest = 0;
	$effect(() => {
		const request = controller.exportSession;
		if (request > lastRequest) {
			lastRequest = request;
			untrack(show);
		}
	});
	function show() {
		copyRequest += 1;
		const kept = controller.getExport();
		if (kept === undefined) return;
		session = controller.draftSession;
		const update = controller.exportUpdate();
		const merged = update?.merged;
		output = merged ? merged.text : kept;
		generated = update ? update.generated : controller.generateExport();
		error = '';
		copied = false;
		left = new Set();
		openFinding = undefined;
		shownLine = undefined;
		findings = [];
		checkedText = output;
		held = (merged?.conflicts ?? []).map((conflict, id) => ({ id, conflict }));
		heldText = output;
		accounted = merged?.accounted;
		notice = undefined;
		if (update && merged) {
			const changed = merged.lines.length > 0 || merged.removed > 0;
			if (changed || held.length > 0) {
				notice = {
					state: 'updated',
					lines: merged.lines,
					removed: merged.removed,
					held: held.length,
					text: merged.text
				};
				// Taking the update back declines it: the kept output then stands
				// as answering for what the draft generates now.
				if (changed) notice.undo = { text: update.previous, base: update.generated };
			}
			// Kept at once, so Copy and Download use what the field shows and the
			// same changes are not brought in again.
			persist(merged.text, merged.accounted);
		} else if (update) {
			notice = { state: 'apart', lines: [], removed: 0, held: 0, text: kept };
			persist(kept, update.generated);
		}
		sections = controller.exportSections();
		check();
		if (!engine) requestRules();
		// Native dialog focus restoration must never target the lyric editor.
		opener.focus();
		open = true;
		dialog.showModal();
		// What the draft changed is the first thing to check, so it is in view.
		const first = notice?.lines[0];
		if (first !== undefined) showLine(first);
	}
	function close() {
		copyRequest += 1;
		if (error) {
			discard?.focus();
			return;
		}
		// An edit typed just before leaving still answers the row it was typed in.
		if (checkPending) check();
		open = false;
		dialog.close();
	}
	function persist(text: string, base?: string) {
		copyRequest += 1;
		output = text;
		copied = false;
		// An output that reads as the draft generates it, with nothing left to
		// answer, is no longer an edited copy: there is nothing to keep.
		const unedited = text === generated && held.length === 0;
		error =
			(unedited && controller.clearExport(session)) ||
			controller.setExport(output, session, base ?? accounted)
				? ''
				: 'This output could not be saved. Shorten it to save, or copy or download it here.';
	}
	function save(text: string) {
		persist(text);
	}
	async function settleNotice(next: UpdateNotice): Promise<void> {
		notice = next;
		shownLine = undefined;
		held = [];
		check();
		await tick();
		// The control that was pressed has left the row; its sentence is what answers.
		noticeText?.focus();
	}
	function undoNotice(): void {
		const undo = notice?.undo;
		if (!undo) return;
		accounted = undo.base;
		persist(undo.text, undo.base);
		void settleNotice({ state: 'restored', lines: [], removed: 0, held: 0, text: undo.text });
	}
	/** Drop the edits and show what the draft generates, with the way back. */
	function startFresh(): void {
		const fresh = generated;
		if (fresh === undefined) return;
		const undo = { text: output, base: accounted };
		if (!controller.clearExport(session)) return;
		copyRequest += 1;
		output = fresh;
		copied = false;
		error = '';
		accounted = fresh;
		void settleNotice({ state: 'replaced', lines: [], removed: 0, held: 0, text: fresh, undo });
	}
	function showLine(line: number): void {
		openFinding = undefined;
		shownLine = line;
		void reveal();
	}
</script>

<svelte:window
	onbeforeunload={(event) => {
		if (!error) return;
		event.preventDefault();
		event.returnValue = '';
	}}
/>

<button
	bind:this={opener}
	type="button"
	class="button button--quiet export-open"
	aria-haspopup="dialog"
	aria-describedby={edited ? keptId : undefined}
	onclick={show}
	{@attach describeControl(() => (edited ? { label: keptLabel } : undefined))}
>
	<ExportIcon aria-hidden="true" size={16} weight="bold" />
	Export to {profileLabels[target]}
	{#if edited}<span class="export-kept" aria-hidden="true"></span>{/if}
</button>
<span id={keptId} hidden>{keptLabel}</span>
<dialog
	bind:this={dialog}
	aria-labelledby={titleId}
	aria-describedby={notice ? noticeId : undefined}
	oncancel={(event) => {
		event.preventDefault();
		close();
	}}
	onclose={() => {
		open = false;
	}}
>
	{#if open}
		<!-- One document pane between a title bar and an action band, the shape
		     Geist gives a modal: the output is the thing being edited, so it runs
		     edge to edge and fills the dialog instead of sitting in a box with a
		     resize grip. -->
		<div class="export-surface" {@attach dismissOnOutside(close)}>
			<div class="export-header">
				<div class="export-heading">
					<h2 id={titleId}>{profileLabels[target]} export</h2>
					<p>
						Edit this output for export. Make lyric changes in your main {profileLabels[
							controller.profile
						]} draft.
					</p>
				</div>
				<button
					type="button"
					class="icon-button button--quiet export-close"
					aria-label="Close"
					onclick={close}
				>
					<XIcon aria-hidden="true" size={16} weight="bold" />
				</button>
			</div>
			{#if notice}
				<div class="export-update" role="group" aria-label={`Changes from your ${main} draft`}>
					<p id={noticeId} bind:this={noticeText} tabindex="-1" role="status">{sentence}</p>
					<div class="export-update__actions">
						{#if noticeLive}
							{#each notice.lines.slice(0, NOTICE_LINES) as line (line)}
								<button
									type="button"
									class="button button--quiet export-update__line"
									aria-label={`Show updated line ${line}`}
									onclick={() => showLine(line)}
								>
									Line {line}
								</button>
							{/each}
							{#if notice.lines.length > NOTICE_LINES}
								<span class="export-update__more">
									and {notice.lines.length - NOTICE_LINES} more
								</span>
							{/if}
							{#if notice.undo}
								<button type="button" class="button button--quiet" onclick={undoNotice}>
									Undo
								</button>
							{/if}
						{/if}
					</div>
				</div>
			{/if}
			<div class="export-body">
				<!-- The flagged text is marked on a layer behind the field: same face,
				     same box, same scroll, so each mark sits under its own words. -->
				<div class="export-output">
					<div bind:this={marks} class="export-marks" aria-hidden="true">
						{#each segments as segment, index (index)}{#if segment.severity || segment.open || segment.line || segment.updated}<mark
									class={`export-mark--${segment.severity ?? 'place'}`}
									data-open={segment.open}
									data-line={segment.line}
									data-updated={segment.updated}
								>
									{segment.text}
								</mark>{:else}{segment.text}{/if}{/each}
					</div>
					<textarea
						bind:this={field}
						aria-label={`${profileLabels[target]} output`}
						bind:value={output}
						oninput={(event) => {
							save(event.currentTarget.value);
							checkSoon();
						}}
						onscroll={(event) => {
							if (marks) marks.scrollTop = event.currentTarget.scrollTop;
						}}
						spellcheck="false"></textarea>
				</div>
				<ExportChecks
					format={profileLabels[target]}
					status={checkStatus}
					diagnostics={shown}
					sources={controller.sources}
					openKey={openFinding && diagnosticKey(openFinding)}
					{automatic}
					{sections}
					lineFor={(offset) => lineOfOffset(checkedText, offset)}
					onOpen={(finding) => {
						openFinding = finding;
						shownLine = undefined;
						void reveal();
					}}
					onApplyFix={(finding, fix) => {
						const fresh = settled(finding, fix);
						if (!fresh) return;
						// Taking the draft's wording answers the row, whatever the new
						// lines happen to share with the old ones.
						const conflict = heldRows.get(finding);
						if (conflict !== undefined) answer(conflict);
						replaceOutput(applyFixes(output, [fresh]));
					}}
					onFixAll={() => {
						if (!engine) return;
						if (!current) check();
						replaceOutput(applyFixes(output, engine.collectSafeFixes(shown)));
					}}
					onIgnore={(finding) => {
						const conflict = heldRows.get(finding);
						if (conflict !== undefined) {
							// Keeping your own line is an answer, so it is not asked again.
							if (openFinding === finding) openFinding = undefined;
							answer(conflict);
							keepBase();
							check();
							return;
						}
						const key = keyOf(finding);
						if (key === undefined) return;
						left = new Set([...left, key]);
						if (openFinding === finding) openFinding = undefined;
					}}
					onRetry={requestRules}
				/>
			</div>
			{#if error}<p class="export-error" role="alert">
					<WarningIcon aria-hidden="true" size={16} weight="bold" />{error}
				</p>{/if}
			<div class="export-actions">
				{#if error}
					<button
						bind:this={discard}
						type="button"
						class="button button--quiet"
						onclick={() => {
							error = '';
							close();
						}}
					>
						Discard unsaved output and close
					</button>
				{/if}
				<button type="button" class="button button--quiet export-edit" onclick={close}>
					Edit lyrics
				</button>
				{#if startOver}
					<button
						type="button"
						class="button button--quiet export-start-over"
						aria-label={`Start over from your ${main} draft`}
						onclick={startFresh}
					>
						Start over
					</button>
				{/if}
				<button
					type="button"
					class="button export-download"
					onclick={() => controller.downloadExport(output)}
				>
					<DownloadSimpleIcon aria-hidden="true" size={16} weight="bold" />
					Download .txt
				</button>
				<button
					type="button"
					class="button button--contrast export-copy"
					onclick={async () => {
						const request = ++copyRequest;
						const result = await controller.copyExport(output);
						if (request === copyRequest && session === controller.draftSession) copied = result;
					}}
				>
					{#if copied}<CheckIcon aria-hidden="true" size={16} weight="bold" />{:else}<CopyIcon
							aria-hidden="true"
							size={16}
							weight="bold"
						/>{/if}
					{copied ? 'Copied' : 'Copy'}
				</button>
			</div>
		</div>
	{/if}
</dialog>

<style>
	dialog {
		width: min(68rem, calc(100vw - var(--space-4)));
		max-width: none;
		height: min(46rem, calc(100dvh - var(--space-6)));
		max-height: calc(100dvh - var(--space-4));
		padding: 0;
		border: 0;
		border-radius: var(--radius-overlay);
		overflow: hidden;
		background: var(--color-overlay);
		color: var(--color-text);
		box-shadow: var(--shadow-overlay);
	}
	dialog::backdrop {
		background: var(--color-backdrop);
	}
	.export-surface {
		display: flex;
		height: 100%;
		flex-direction: column;
		overflow: auto;
	}
	.export-surface > * {
		flex: none;
	}
	.export-header {
		display: flex;
		padding: var(--space-4) var(--space-4) var(--space-3) var(--space-5);
		gap: var(--space-3);
		align-items: flex-start;
		justify-content: space-between;
	}
	.export-heading {
		display: grid;
		gap: var(--space-1);
	}
	h2,
	p {
		margin: 0;
	}
	h2 {
		font-size: var(--font-size-lg);
		font-weight: var(--font-weight-semibold);
		letter-spacing: var(--tracking-heading);
		line-height: var(--line-height-tight);
	}
	.export-heading p {
		max-width: var(--measure-prose);
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
	}
	.export-close {
		flex: none;
		margin-block-start: calc(-1 * var(--space-1));
	}
	/* The mark that an edited output is kept for this draft: a shape in the
	   button's corner, out of flow so the toolbar holds its widths, with the
	   words for it in the description and the tooltip. */
	.export-open {
		position: relative;
	}
	.export-kept {
		position: absolute;
		inset-block-start: var(--space-1);
		inset-inline-end: var(--space-1);
		width: var(--space-1-5);
		height: var(--space-1-5);
		border-radius: var(--radius-round);
		background: currentColor;
	}
	/* What opening brought in from the draft, as prose on the dialog's own
	   surface. The actions keep their row once they have gone, so the output
	   below holds its place. */
	.export-update {
		display: flex;
		padding: 0 var(--space-4) var(--space-3) var(--space-5);
		gap: var(--space-1) var(--space-3);
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
	}
	.export-update p {
		max-width: var(--measure-prose);
		font-size: var(--font-size-sm);
	}
	.export-update__actions {
		display: flex;
		min-height: var(--control-height-md);
		gap: var(--space-1);
		flex-wrap: wrap;
		align-items: center;
	}
	.export-update__line {
		font-variant-numeric: tabular-nums;
		text-decoration: underline;
		text-underline-offset: var(--space-0-5);
	}
	.export-update__more {
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
	}
	/* The output and what the destination's rules say about it, side by side:
	   the document keeps the width, the review is a rail on chrome. The
	   hairlines above and below are the pane's edges. */
	.export-surface > .export-body {
		min-height: 10rem;
		flex: 1 1 0;
	}
	.export-body {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(16rem, 22rem);
		border-block: var(--border-width) solid var(--color-border);
	}
	.export-body > :global(.export-checks) {
		border-inline-start: var(--border-width) solid var(--color-border);
	}
	.export-output {
		position: relative;
		min-height: 0;
		background: var(--color-surface);
	}
	/* The output is a document, so it takes the editor's paper, face and
	   measure. The field and the layer of marks behind it share every metric
	   that decides where a line wraps. */
	textarea,
	.export-marks {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		box-sizing: border-box;
		padding: var(--space-4) var(--space-5);
		border: 0;
		border-radius: 0;
		margin: 0;
		overflow-y: auto;
		scrollbar-gutter: stable;
		font-family: var(--font-lyrics);
		font-size: var(--font-size-editor);
		font-size-adjust: var(--font-lyrics-size-adjust);
		line-height: var(--line-height-editor);
		letter-spacing: normal;
		white-space: pre-wrap;
		overflow-wrap: break-word;
	}
	textarea {
		resize: none;
		background: none;
		box-shadow: none;
		color: var(--color-text-reading);
	}
	textarea:hover:not(:disabled) {
		background: none;
	}
	/* Only the marks draw here; the words are the field's. */
	.export-marks {
		color: transparent;
		pointer-events: none;
		user-select: none;
	}
	.export-marks mark {
		background: none;
		color: transparent;
		text-decoration: underline wavy var(--color-warning);
		text-decoration-skip-ink: none;
		text-underline-offset: 0.2em;
	}
	.export-marks .export-mark--error {
		text-decoration-color: var(--color-danger);
	}
	.export-marks .export-mark--suggestion {
		text-decoration-color: var(--color-suggestion);
	}
	.export-marks .export-mark--manual-review {
		text-decoration: underline dotted var(--color-manual);
		text-decoration-thickness: 0.12em;
	}
	/* A mark with no finding of its own is only the open line's wash. */
	.export-marks .export-mark--place {
		text-decoration: none;
	}
	/* The open finding's line takes the caret line's wash, and its own words a
	   stronger one, so the place is found by shape before it is found by color. */
	.export-marks mark:is([data-line], [data-open]) {
		background: var(--color-fill-subtle);
		box-shadow: 0 0 0 var(--space-0-5) var(--color-fill-subtle);
	}
	/* A line the draft's change was brought into: the wash, and a bar at its
	   start so the place does not rest on color. */
	.export-marks mark[data-updated] {
		background: var(--color-fill-subtle);
		box-shadow:
			calc(-1 * var(--space-2)) 0 0 0 var(--color-surface),
			calc(-1 * var(--space-2) - var(--space-0-5)) 0 0 0 var(--color-accent);
	}
	.export-marks mark[data-open] {
		border-radius: var(--radius-xs);
		background: var(--color-accent-soft);
		box-shadow: 0 0 0 var(--space-0-5) var(--color-accent-soft);
	}
	.export-error {
		display: flex;
		padding: var(--space-2) var(--space-5);
		gap: var(--space-2);
		align-items: center;
		color: var(--color-danger);
		font-size: var(--font-size-sm);
		font-weight: var(--font-weight-medium);
	}
	.export-error :global(svg) {
		flex: none;
	}
	/* The action band: the way back to the lyrics at the leading end, the two
	   outputs together at the trailing end, the contrast action last. */
	.export-actions {
		display: flex;
		padding: var(--space-3) var(--space-4) var(--space-3) var(--space-5);
		gap: var(--space-2);
		flex-wrap: wrap;
		align-items: center;
		background: var(--color-chrome);
	}
	.export-edit {
		margin-inline-end: auto;
		margin-inline-start: calc(-1 * var(--control-padding-inline));
	}
	/* Starting over belongs with the way back to the lyrics, apart from the two
	   outputs at the trailing end. */
	.export-edit:has(+ .export-start-over) {
		margin-inline-end: 0;
	}
	.export-start-over {
		margin-inline-end: auto;
	}
	.export-actions .button {
		white-space: nowrap;
	}
	.export-actions .button :global(svg) {
		flex: none;
	}
	.export-copy {
		min-width: calc(3 * var(--space-6));
	}
	@media (pointer: coarse) {
		.button,
		.icon-button {
			min-height: var(--control-height-touch);
		}
		.export-update__actions {
			min-height: var(--control-height-touch);
		}
		.icon-button {
			min-width: var(--control-height-touch);
		}
	}
	/* One column once the rail would squeeze the lyrics: the output above, the
	   review below it at up to two fifths of the dialog. */
	@media (max-width: 52rem) {
		.export-body {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: minmax(8rem, 1fr) minmax(0, auto);
		}
		.export-body > :global(.export-checks) {
			max-height: 40dvh;
			border-block-start: var(--border-width) solid var(--color-border);
			border-inline-start: 0;
		}
	}
	@media (max-width: 30rem) {
		.export-header,
		.export-update,
		.export-actions {
			padding-inline: var(--space-4) var(--space-3);
		}
		textarea {
			padding-inline: var(--space-4);
		}
		.export-actions .button :global(svg) {
			display: none;
		}
	}
</style>
