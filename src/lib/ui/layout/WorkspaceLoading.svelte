<script lang="ts">
	// What the workbench page is until its scripts arrive. It is prerendered, so
	// it needs none of them: on a slow phone connection they take seconds, and a
	// file that never arrives used to leave an empty window for good.
	//
	// It is not a splash. It draws the frame and the bare sheet where the
	// workspace will draw them, so nothing flashes, moves or fades when the
	// workspace takes over. The sheet stays empty on purpose: placeholder lyrics
	// here would tell a returning writer that their work is gone.
	import { resolve } from '$app/paths';
</script>

<div class="workspace-loading">
	<div class="workspace-loading__sheet">
		<div class="workspace-loading__late">
			<p>LyricLint is taking a long time to load.</p>
			<a class="button" href={resolve('workbench/')} data-sveltekit-reload>Reload</a>
		</div>
	</div>
</div>

<style>
	/* The columns, insets and rows are the workspace's own (`Workspace.svelte`),
	   and `e2e/workbench-navigation.spec.ts` holds the two sheets together. */
	.workspace-loading {
		position: fixed;
		inset: 0;
		display: grid;
		grid-template-columns: minmax(44rem, 1fr) minmax(21rem, min(26rem, calc(100% - 44rem)));
		grid-template-rows: var(--header-height) minmax(0, 1fr);
		background: var(--color-chrome);
	}

	.workspace-loading__sheet {
		display: grid;
		grid-row: 2;
		margin: 0 0 var(--space-4) var(--space-4);
		padding: var(--space-5);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-sheet);
		background: var(--color-surface);
		place-content: center;
	}

	/* A still state change after a wait, not motion, so it holds under reduced
	   motion too. Script cannot time it: the script is what has not arrived. */
	.workspace-loading__late {
		display: grid;
		gap: var(--space-3);
		justify-items: center;
		text-align: center;
		color: var(--color-text-muted);
		visibility: hidden;
		animation: workspace-loading-late 1ms 8s forwards;
	}

	.workspace-loading__late p {
		margin: 0;
	}

	.workspace-loading__late .button {
		text-decoration: none;
	}

	@keyframes workspace-loading-late {
		to {
			visibility: visible;
		}
	}

	@media (min-width: 78rem) {
		.workspace-loading {
			grid-template-columns: minmax(44rem, 1fr) minmax(24rem, min(30rem, calc(100% - 44rem)));
		}
	}

	@media (max-width: 68rem) {
		.workspace-loading {
			grid-template-columns: 100%;
			grid-template-rows: var(--header-height) minmax(0, 3fr) minmax(0, 2fr);
		}

		.workspace-loading__sheet {
			margin: 0 var(--space-2) var(--space-2);
		}
	}

	/* A phone's sheet runs down to the view switcher. */
	@media (pointer: coarse) and (max-width: 68rem) {
		.workspace-loading {
			grid-template-rows:
				var(--header-height) minmax(0, 1fr)
				calc(
					var(--control-height-touch) + 2 * var(--space-0-5) + var(--space-1) +
						max(var(--space-1), env(safe-area-inset-bottom))
				);
			padding-inline: env(safe-area-inset-left) env(safe-area-inset-right);
		}
	}
</style>
