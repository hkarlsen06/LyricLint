<script lang="ts">
	// Rules: docs/subsystems/section-links.md.
	import { tick } from 'svelte';
	import { renderProfile } from '#lib/conversion/index.js';
	import { linkStanzas } from '#lib/conversion/link-discovery.js';
	import { PHONE_LAYOUT_QUERY } from '#lib/interaction/phone-layout.js';
	import type { WorkbenchController } from '#lib/ui/state/workbench.svelte.js';
	import LinkReviewDialog from './LinkReviewDialog.svelte';
	import { changedLineStarts, undoLinkOutcome } from './commit.js';
	import type { ReviewPlan } from './review.js';
	import { stanzaReviewModel } from './stanza-links.js';

	/**
	 * The link review for a Musixmatch draft, mounted once at the workspace root.
	 *
	 * The same dialog a Genius draft opens, fed from tagged stanzas. It is asked
	 * for from a section's rule, a Review finding and the Linking overview, and
	 * only one of those has the panel open, so it sits beside the Genius host.
	 * One press answers it: wording, membership and the link are one decision,
	 * one transaction and one undo step.
	 */
	let { controller }: { controller: WorkbenchController } = $props();

	const request = $derived(
		controller.profile === 'musixmatch' ? controller.linkReview?.section : undefined
	);
	const source = $derived(controller.snapshot.conversion?.model);
	const stanzas = $derived.by(() => {
		if (!request || !source) return undefined;
		const projection = renderProfile(source, 'musixmatch');
		return projection.ok ? linkStanzas(source, projection.value) : undefined;
	});
	const opened = $derived(stanzas?.find((stanza) => stanza.sectionId === request?.id));
	const model = $derived.by(() => {
		if (!request || !stanzas || !opened) return undefined;
		const add = (request.add ?? []).flatMap(
			(id) => stanzas.find((stanza) => stanza.sectionId === id)?.id ?? []
		);
		return stanzaReviewModel(stanzas, { id: opened.id, add });
	});
	const sectionOnly = $derived.by(() => {
		if (!request || !opened || opened.group === undefined || controller.linkReview?.fromOverview)
			return undefined;
		const id = request.id;
		return {
			name: opened.name,
			active: controller.isConversionSectionLocal(id),
			onToggle: () => {
				if (controller.toggleConversionSectionLocal(id)) return;
				const message = 'This section is no longer linked. Open its link again.';
				controller.feedback.announce(message);
				controller.feedback.addToast({ message });
				controller.closeLinking();
			}
		};
	});

	// A request that no longer names a drawn section has nothing to review.
	$effect(() => {
		if (request && !model) controller.closeLinking();
	});

	async function restoreFocus(sectionId: string, fromOverview: boolean): Promise<void> {
		// The browser returns focus to whatever opened the dialog. Where the
		// answer replaced that control (a rule's `Link repeats` becomes its link
		// glyph, an overview row leaves), the section's own control takes it.
		await tick();
		const active = document.activeElement;
		if (active && active !== document.body) return;
		const heading = document.querySelector<HTMLElement>('[data-linking-heading]');
		const review = document.querySelector<HTMLElement>('[data-retained-heading]');
		const control = [...document.querySelectorAll<HTMLElement>('[data-section-link]')].find(
			(element) => element.dataset.sectionLink === sectionId
		);
		// Back to the surface that asked: a list (Linking, or Review's finding)
		// gets its heading, the lyrics get the section's own control. A phone
		// never raises the keyboard as a side effect, so there the showing view's
		// control takes it instead of anything in the lyrics.
		const phone = matchMedia(PHONE_LAYOUT_QUERY).matches;
		for (const target of fromOverview ? [heading, review] : phone ? [] : [control, heading]) {
			if (!target?.checkVisibility?.()) continue;
			target.focus({ preventScroll: true });
			return;
		}
		const view = phone
			? document.querySelector<HTMLElement>('.mobile-navigation [aria-pressed="true"]')
			: null;
		if (view) view.focus({ preventScroll: true });
		else controller.editor.focus();
	}

	function apply(plan: ReviewPlan, outcome: string): void {
		const current = controller.editor.getSnapshot().conversion?.model;
		const from = request;
		if (!from || !source) return;
		const fromOverview = controller.linkReview?.fromOverview ?? false;
		// The answer was read from this document, so it is held to it.
		if (JSON.stringify(current) !== JSON.stringify(source)) {
			const message = 'The lyrics or links changed. Review the sections again before applying.';
			controller.feedback.announce(message);
			controller.feedback.addToast({ message });
			controller.closeLinking();
			return;
		}
		const before = controller.editor.getSnapshot().text;
		const done = controller.applyConversionAction({
			kind: 'reviewLinks',
			sectionIds: source.sections.map((section) => section.id),
			plan: { headers: plan.headers, unify: plan.unify, fills: plan.fills, unlink: plan.unlink }
		});
		controller.closeLinking();
		if (!done) return;
		const after = controller.editor.getSnapshot().text;
		controller.feedback.announce(outcome);
		if (after === before) controller.setLinkOutcome(undefined);
		else {
			// Where lyrics changed, the lines and an Undo stay in Linking as well
			// as in a toast, so the change does not depend on having watched it.
			controller.setLinkOutcome({
				message: outcome,
				lines: changedLineStarts(before, after),
				text: after,
				depth: controller.editor.getUndoDepth?.()
			});
			controller.feedback.addToast({
				message: outcome,
				actionLabel: 'Undo',
				action: () => undoLinkOutcome(controller)
			});
		}
		void restoreFocus(from.id, fromOverview);
	}
</script>

{#if model && request}
	{#key `${controller.draftId}:${request.id}`}
		<LinkReviewDialog
			{model}
			{sectionOnly}
			onApply={apply}
			onClose={() => controller.closeLinking()}
		/>
	{/key}
{/if}
