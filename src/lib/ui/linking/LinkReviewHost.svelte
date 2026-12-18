<script lang="ts">
	// Rules: docs/subsystems/section-links.md.
	import { tick } from 'svelte';
	import { PHONE_LAYOUT_QUERY } from '#lib/interaction/phone-layout.js';
	import { getLanguagePack } from '#lib/languages/registry.js';
	import type { WorkbenchController } from '../state/workbench.svelte.js';
	import LinkReviewDialog from './LinkReviewDialog.svelte';
	import { commitLinkReview } from './commit.js';
	import { reviewModel, type ReviewPlan } from './review.js';

	/**
	 * The link review for a Genius draft, mounted once at the workspace root.
	 *
	 * It sits there rather than in the Linking panel because the review is asked
	 * for from three places (a header's link icon, a Review finding, the Linking
	 * overview) and only one of them has the panel open. The answer is read
	 * against the lyrics, so it opens over the lyrics whichever tool is showing.
	 */
	let { controller }: { controller: WorkbenchController } = $props();

	const request = $derived(controller.profile === 'musixmatch' ? undefined : controller.linkReview);
	const parsed = $derived(controller.snapshot.parsed);
	const links = $derived(controller.sectionLinks);
	const model = $derived(
		request
			? reviewModel(parsed, getLanguagePack(controller.language), links, {
					headerFrom: request.headerFrom,
					add: request.add
				})
			: undefined
	);
	const opened = $derived(
		model && request
			? model.sections.find((section) => section.id === request.headerFrom)
			: undefined
	);
	const sectionOnly = $derived.by(() => {
		void links;
		if (
			!request ||
			request.fromOverview ||
			!opened ||
			!controller.editor.canTypeOnlyHere?.(request.headerFrom)
		) {
			return undefined;
		}
		const headerFrom = request.headerFrom;
		return {
			name: opened.name,
			active: controller.editor.isTypeOnlyHere?.(headerFrom) ?? false,
			onToggle: () => {
				if (!controller.editor.typeOnlyHere?.(headerFrom)) {
					const message = 'This section is no longer linked. Open its link again.';
					controller.feedback.announce(message);
					controller.feedback.addToast({ message });
					controller.closeLinking();
					return;
				}
				controller.onSectionLinksChanged();
			}
		};
	});
	const connections = $derived(
		controller.editor.getLinkConnections && controller.editor.linkSections
			? {
					documentText: parsed.text,
					connectionsFor: (headers: number[]) =>
						controller.editor.getLinkConnections?.(headers) ?? [],
					onReconnect: (headers: number[]) => {
						controller.editor.linkSections?.({ headers, refreshConnections: true });
						controller.onSectionLinksChanged();
						controller.feedback.announce('Matching lyrics linked again.');
					}
				}
			: undefined
	);

	// A request that no longer names a section has nothing to review.
	$effect(() => {
		if (request && !model) controller.closeLinking();
	});

	async function restoreFocus(): Promise<void> {
		// The browser returns focus to whatever opened the dialog. Where that was
		// an overview button the answer just removed, the lyrics take it instead.
		await tick();
		const active = document.activeElement;
		if (active && active !== document.body) return;
		const heading = document.querySelector<HTMLElement>('[data-linking-heading]');
		if (heading?.checkVisibility?.()) {
			heading.focus();
			return;
		}
		// A phone never raises the keyboard as a side effect: the control of the
		// view that is showing takes focus, as every other phone handoff does.
		const view = matchMedia(PHONE_LAYOUT_QUERY).matches
			? document.querySelector<HTMLElement>('.mobile-navigation [aria-pressed="true"]')
			: null;
		if (view) view.focus({ preventScroll: true });
		else controller.editor.focus();
	}

	function apply(plan: ReviewPlan, outcome: string): void {
		// The answer was read from these lyrics and links, so it is held to them.
		const done = commitLinkReview(controller, plan, outcome, {
			text: parsed.text,
			links: JSON.stringify(links)
		});
		controller.closeLinking();
		if (done) void restoreFocus();
	}
</script>

{#if model && request}
	{#key `${controller.draftId}:${request.headerFrom}`}
		<LinkReviewDialog
			{model}
			{sectionOnly}
			{connections}
			onApply={apply}
			onClose={() => controller.closeLinking()}
		/>
	{/key}
{/if}
