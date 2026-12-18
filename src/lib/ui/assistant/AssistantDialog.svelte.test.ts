import { fireEvent, screen, waitFor } from '@testing-library/dom';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, describe, expect, test, vi } from 'vitest';
import corpus from '../../../../services/rules-assistant/generated/rules-context.json';
import { cannedAnswer, memoryRepository } from '#lib/assistant/assistant-test-utils.js';
import { chatLockName } from '#lib/assistant/chat-lock.js';
import { createAssistantState, type AssistantDeps } from '#lib/assistant/assistant.svelte.js';
import { AssistantError, type StructuredAssistantAnswer } from '#lib/assistant/types.js';
import AssistantDialog from './AssistantDialog.svelte';

const RULE = corpus.rules.find((rule) => rule.id === 'syntax.unbalanced-brackets')!;
const EXAMPLE_RULE = corpus.rules.find((rule) => rule.id === 'unknown.improvised-marker')!;

function citedAnswer(): StructuredAssistantAnswer {
	return {
		scope: 'mixed',
		blocks: [
			{
				kind: 'prose',
				text: 'Genius wants every section header bracketed and closed.',
				ruleIds: [RULE.id],
				sourceIds: []
			},
			{
				// A rule cited only from an example block: its number has to be
				// drawn somewhere, or the card at the foot answers to nothing.
				kind: 'example',
				text: '[Verse\nI heard [?]',
				ruleIds: [EXAMPLE_RULE.id],
				sourceIds: []
			},
			{
				kind: 'general',
				text: 'More broadly, matching delimiters is a plain proofreading habit.',
				// The same rule cited twice, so the collected citations have a
				// duplicate to fold away.
				ruleIds: [RULE.id],
				sourceIds: []
			}
		]
	};
}

function makeAssistant(overrides: Partial<AssistantDeps> = {}) {
	const repository = memoryRepository();
	const ask = overrides.ask ?? vi.fn(async () => cannedAnswer(citedAnswer()));
	return createAssistantState({
		repository: async () => repository,
		ask,
		ruleSetVersion: corpus.ruleSetVersion,
		corpusHash: corpus.contentHash,
		...overrides
	});
}

afterEach(cleanup);

describe('the assistant dialog', () => {
	test('the header names the assistant, not one of the three doors into it', async () => {
		const assistant = makeAssistant();
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();

		// One modal, three entry points: the rule reference, the guidance
		// catalog and the workbench. So a title naming the rules alone was
		// false from two of them and argued with its own subtitle. The name
		// says who is being asked; the line under it says what they cover.
		const heading = container.querySelector('.assistant-dialog__heading')!;
		expect(heading.textContent?.trim()).toBe('Ask LyricLint');
		expect(container.querySelector('.assistant-dialog__title p')!.textContent?.trim()).toBe(
			'About the rules and transcription guidelines'
		);
		expect(container.textContent).not.toContain('Ask the rules');

		// The title is what names the dialog, so the heading and the accessible
		// name cannot drift apart.
		expect(screen.getByRole('dialog', { name: 'Ask LyricLint' })).not.toBeNull();
	});

	test('citations collect once at the foot of the answer, one quiet row each', async () => {
		const assistant = makeAssistant();
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();
		await assistant.send('Why does my header need a closing bracket?');

		await waitFor(() => {
			expect(container.querySelector('.assistant-citation')).not.toBeNull();
		});

		// A row is the rule's title and the reviewed sources it stands on, all
		// resolved from the local corpus, never from model output. The raw rule
		// id and the corpus explanation are the linter's voice, not an answer.
		// Severity and fix behavior are absent too: they described the rule's one
		// worked example (`Replace with I'ma` under a question about `'cause`).
		const row = container.querySelector('.assistant-citation')!;
		const rulePage = row.querySelector('a.assistant-citation__rule')!;
		expect(rulePage.childNodes[0]!.textContent?.trim()).toBe(RULE.title);
		expect(row.querySelector('.severity')).toBeNull();
		expect(row.textContent).not.toContain('Fixed automatically');
		expect(row.textContent).not.toContain(RULE.fixLabel);
		expect(row.textContent).not.toContain(RULE.id);
		expect(row.textContent).not.toContain(RULE.explanation);
		expect(row.querySelector('pre')).toBeNull();
		expect(rulePage.getAttribute('href')?.endsWith(`/${RULE.slug}/`)).toBe(true);
		expect(rulePage.getAttribute('target')).toBe('_blank');
		expect(rulePage.getAttribute('rel')).toBe('noopener noreferrer');
		expect(rulePage.querySelector('.sr-only')?.textContent).toBe('(opens in a new tab)');

		// The rule's reviewed source rides the same row through the citation
		// idiom the diagnostic card uses: a link, with the cited section and its
		// verified date as the link's description rather than text on the row.
		const sourceLink = row.querySelector('.source-citation a')!;
		expect(sourceLink.textContent).toContain('Use song part headers');
		const description = container.ownerDocument.getElementById(
			sourceLink.getAttribute('aria-describedby')!
		);
		expect(description?.textContent).toContain('Verified');

		// Two rules cited across three blocks, one of them twice, and the foot
		// draws each once, after the whole answer, under a label that names the
		// list it heads.
		const rows = container.querySelectorAll('.assistant-citation');
		expect(rows).toHaveLength(2);
		const list = container.querySelector('.assistant-citations__list')!;
		expect(
			container.ownerDocument.getElementById(list.getAttribute('aria-labelledby')!)?.textContent
		).toBe('Sources');
		const blocks = [...container.querySelectorAll('.assistant-block, .assistant-citation')];
		expect(blocks.map((node) => node.classList.contains('assistant-citation'))).toEqual([
			false,
			false,
			false,
			true,
			true
		]);

		// The tie between a passage and its rule is a superscript number. The
		// first and last blocks cite rule 1; the example block cites rule 2, and
		// its mark rides the example's own corner. Dropping example marks is how
		// a number went missing from a real answer.
		const refs = container.querySelectorAll('.assistant-block__refs');
		expect(refs).toHaveLength(3);
		expect(refs[0]!.textContent).toBe('1');
		expect(refs[1]!.textContent).toBe('2');
		expect(refs[2]!.textContent).toBe('1');
		expect(container.querySelector('.assistant-example .assistant-block__refs')).toBe(refs[1]);
		const rowNumbers = [...rows].map(
			(node) => node.querySelector('.assistant-citation-number')?.textContent
		);
		expect(rowNumbers).toEqual(['1', '2']);
	});

	test('a source tooltip opens against its own link inside the dialog', async () => {
		const assistant = makeAssistant();
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();
		await assistant.send('Why does my header need a closing bracket?');
		await waitFor(() => expect(container.querySelector('.source-citation a')).not.toBeNull());

		// The dialog is transformed and contained, so it captures `position:
		// fixed`: the tooltip was placed in viewport coordinates and drawn a
		// dialog's offset away from the link it describes.
		const dialog = container.querySelector<HTMLElement>('.assistant-dialog')!;
		expect(getComputedStyle(dialog).transform).not.toBe('none');

		const link = container.querySelector<HTMLElement>('.source-citation a')!;
		link.focus();
		await waitFor(() => expect(container.querySelector('.source-tooltip')).not.toBeNull());
		const tooltip = container.querySelector('.source-tooltip')!.getBoundingClientRect();
		const anchor = link.closest('.source-citation')!.getBoundingClientRect();
		const above = anchor.top >= 96;
		expect(
			Math.abs(tooltip.left - Math.max(8, Math.min(anchor.left, innerWidth - 268)))
		).toBeLessThan(1);
		expect(
			Math.abs(
				(above ? tooltip.bottom : tooltip.top) - (above ? anchor.top - 6 : anchor.bottom + 6)
			)
		).toBeLessThan(1);
	});

	test('a pending answer shows the shared loading mark, labelled Answering', async () => {
		let release!: (value: ReturnType<typeof cannedAnswer>) => void;
		const ask = vi.fn(
			() => new Promise<ReturnType<typeof cannedAnswer>>((resolve) => (release = resolve))
		);
		const assistant = makeAssistant({ ask });
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();
		const sending = assistant.send('Slow question?');
		await waitFor(() => expect(ask).toHaveBeenCalled());
		// The application's one wait-with-no-measurable-end indicator, not a second
		// one of this surface's own, which is also what keeps it moving under
		// `prefers-reduced-motion` rather than freezing into a drawing.
		await waitFor(() => expect(container.querySelector('.loading-mark')).not.toBeNull());
		expect(container.querySelector('.loading-mark [role="status"]')!.textContent).toBe('Answering');
		release(cannedAnswer(citedAnswer()));
		await sending;
	});

	test('the transcript is a log, and completion is announced by a region that was already mounted', async () => {
		const assistant = makeAssistant();
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();

		// `log`, not a bare div carrying an aria-label nothing reads.
		expect(container.querySelector('.assistant-transcript')!.getAttribute('role')).toBe('log');

		// Mounted empty and filled, never inserted already carrying its text: an
		// element born with content is an addition to the accessibility tree
		// rather than a change inside a live region.
		const status = container.querySelector('[data-testid="assistant-announcement"]')!;
		expect(status.getAttribute('role')).toBe('status');
		expect(status.textContent).toBe('');

		await assistant.send('Why does my header need a closing bracket?');
		await waitFor(() => expect(status.textContent).toBe('Answer ready'));
		// One channel per event: the transcript's own log does not also say this.
		expect(container.querySelector('.assistant-transcript')!.textContent).not.toContain(
			'Answer ready'
		);
	});

	test('the composer sends through the shared control tiers, not a fourth one', async () => {
		const assistant = makeAssistant();
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();

		// There are exactly three tiers, and the composer's one destination action
		// takes the top of them rather than a theme-inverting silhouette of its own.
		const send = container.querySelector('.assistant-composer__send')!;
		expect([...send.classList]).toEqual(
			expect.arrayContaining(['icon-button', 'button--contrast'])
		);
	});

	test('general guidance is labelled and never grows a rule preview', async () => {
		const assistant = makeAssistant({
			ask: vi.fn(async () =>
				cannedAnswer({
					scope: 'general',
					blocks: [{ kind: 'general', text: 'A broad grammar note.', ruleIds: [], sourceIds: [] }]
				})
			)
		});
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();
		await assistant.send('Is this grammatical?');
		await waitFor(() => {
			expect(container.textContent).toContain('General language guidance');
		});
		expect(container.querySelector('.assistant-citation')).toBeNull();
	});

	test('a direct reviewed-source citation resolves to local canonical metadata', async () => {
		const source = corpus.sources[0]!;
		const assistant = makeAssistant({
			ask: vi.fn(async () =>
				cannedAnswer({
					scope: 'reviewed',
					blocks: [
						{
							kind: 'prose',
							text: 'The reviewed source establishes this point.',
							ruleIds: [],
							sourceIds: [source.id]
						}
					]
				})
			)
		});
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();
		await assistant.send('What does the source say?');
		await waitFor(() => expect(container.querySelector('.assistant-citation')).not.toBeNull());
		// A source cited with no rule carrying it takes a numbered row of its
		// own, drawn by the same citation component as a rule's sources: the page
		// title is the link, and the section and verified date describe it.
		const citation = container.querySelector('.assistant-citation')!;
		expect(citation.querySelector('.assistant-citation-number')!.textContent).toBe('1');
		expect(citation.querySelector('.assistant-citation__rule')).toBeNull();
		const link = citation.querySelector('a')!;
		expect(link.textContent).toContain(source.pageTitle);
		expect(link.getAttribute('href')).toBe(source.url);
		const description = container.ownerDocument.getElementById(
			link.getAttribute('aria-describedby')!
		)!;
		expect(description.textContent).toContain(source.sectionTitle);
		expect(description.textContent).toContain(source.lastVerifiedAt);

		// A source is a lookup beside the answer being read, so it opens a tab,
		// and the note saying so rides the link's own name, as it does on every
		// other external link here.
		expect(link.getAttribute('target')).toBe('_blank');
		expect(link.querySelector('.sr-only')?.textContent).toBe('(opens in a new tab)');
	});

	test('a failed answer offers a retry that lands in place', async () => {
		const ask = vi
			.fn()
			.mockRejectedValueOnce(new AssistantError('provider_error'))
			.mockResolvedValue(cannedAnswer(citedAnswer()));
		const assistant = makeAssistant({ ask });
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();
		await assistant.send('Question?');
		await waitFor(() => {
			expect(container.textContent).toContain('did not get an answer');
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
		await waitFor(() => {
			expect(container.querySelector('.assistant-citation')).not.toBeNull();
		});
	});

	test('the composer sends through the form and disables while busy', async () => {
		const assistant = makeAssistant();
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();
		const textarea = screen.getByLabelText('Your question') as HTMLTextAreaElement;
		await fireEvent.input(textarea, { target: { value: 'How do I mark a chorus?' } });
		await fireEvent.submit(container.querySelector('form.assistant-composer')!);
		await waitFor(() => {
			expect(container.textContent).toContain('How do I mark a chorus?');
			expect(container.querySelector('.assistant-citation')).not.toBeNull();
		});
		expect((screen.getByRole('button', { name: 'Ask' }) as HTMLButtonElement).disabled).toBe(true);
	});

	test('a conversation held by another tab hands the question back to the composer', async () => {
		// The busy guard preserves the draft synchronously; the cross-tab refusal
		// is only discoverable after the lock probe, so the composer clears first
		// and has to restore itself when `send` reports nothing was consumed.
		const held = new Set<string>();
		const locks = {
			async request<T>(
				name: string,
				options: LockOptions,
				callback: LockGrantedCallback<T>
			): Promise<Awaited<T>> {
				if (held.has(name)) return await callback(null);
				held.add(name);
				try {
					return await callback({ name, mode: options.mode ?? 'exclusive' });
				} finally {
					held.delete(name);
				}
			}
		} as LockManager;
		const assistant = makeAssistant({ locks });
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();
		await assistant.send('First question?');
		await waitFor(() => expect(assistant.chats).toHaveLength(1));

		held.add(chatLockName(assistant.chats[0]!.id));
		const textarea = screen.getByLabelText('Your question') as HTMLTextAreaElement;
		await fireEvent.input(textarea, { target: { value: 'A second thought' } });
		await fireEvent.submit(container.querySelector('form.assistant-composer')!);

		await waitFor(() =>
			expect(container.textContent).toContain('This conversation is answering in another tab.')
		);
		expect(textarea.value).toBe('A second thought');
	});

	test('quota and offline states are stated in words', async () => {
		const assistant = makeAssistant({
			ask: vi
				.fn()
				.mockResolvedValueOnce(
					cannedAnswer(citedAnswer(), {
						browserRemaining: 2,
						ipRemaining: 70,
						resetsAt: '2026-08-02T00:00:00.000Z'
					})
				)
				.mockRejectedValue(new AssistantError('offline'))
		});
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();
		await assistant.send('First?');
		await waitFor(() => {
			expect(container.textContent).toContain('2 questions left today');
		});
		await assistant.send('Second?');
		await waitFor(() => {
			expect(container.textContent).toContain('You are offline');
		});
	});

	test('user turns are bubbles, assistant turns are prose, and no visible role captions remain', async () => {
		const assistant = makeAssistant();
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();
		await assistant.send('How do I mark a chorus?');
		await waitFor(() => {
			expect(container.querySelector('.assistant-citation')).not.toBeNull();
		});

		// Whose turn it is is carried by layout, not by a printed "You"/"Assistant"
		// caption; those stay sr-only for readers who cannot see the layout.
		const userTurn = container.querySelector('.assistant-turn[data-role="user"]')!;
		expect(userTurn.textContent).toContain('How do I mark a chorus?');
		expect(userTurn.querySelector('.sr-only')?.textContent).toContain('You');
		const assistantTurn = container.querySelector('.assistant-turn[data-role="assistant"]')!;
		expect(assistantTurn.querySelector('.sr-only')?.textContent).toContain('Assistant');
		expect(container.querySelector('.assistant-turn__meta')).toBeNull();
	});

	test('conversations live in a popover, and deleting one is a confirm in the row', async () => {
		const assistant = makeAssistant();
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();
		await assistant.send('First question?');
		await waitFor(() => expect(assistant.chats).toHaveLength(1));

		// The header carries no bare `Delete` acting on the whole conversation.
		expect(screen.queryByRole('button', { name: /^Delete chat/ })).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: 'Conversations' }));
		const row = container.querySelector('.assistant-chats__list .list-row')!;
		expect(row.textContent).toContain('First question?');

		// Two presses in one place: the trash arms a confirm that takes its slot.
		// The live region has to be the SAME node across the arming: a region
		// mounted already holding the question announces nothing.
		const liveRegion = row.querySelector('[aria-live]')!;
		expect(liveRegion.textContent?.trim()).toBe('');
		await fireEvent.click(screen.getByRole('button', { name: 'Delete First question?' }));
		expect(row.querySelector('[aria-live]')).toBe(liveRegion);
		expect(liveRegion.textContent).toContain('Delete First question?');
		expect([...row.querySelectorAll('button')].map((button) => button.textContent?.trim())).toEqual(
			['Cancel', 'Delete']
		);
		// The confirm carries the subject in its accessible name. Focus lands on
		// it the moment it is armed, and a bare "Delete" would point at nothing.
		await fireEvent.click(screen.getByRole('button', { name: 'Delete First question?' }));
		await waitFor(() => expect(assistant.chats).toHaveLength(0));
		expect(container.querySelector('.assistant-chats')).toBeNull();
		expect(container.textContent).toContain('What would you like to check?');
	});

	test('the transcript never contains draft text and the disclosure names the boundary', async () => {
		const assistant = makeAssistant();
		const { container } = await render(AssistantDialog, { assistant });
		await assistant.open();
		expect(container.querySelector('.assistant-conversation')).not.toBeNull();
		expect(container.textContent).toContain("cannot see your 'scribe");
		expect(container.querySelector('.assistant-empty .assistant-disclosure a')).not.toBeNull();
		expect(
			container.querySelector('.assistant-conversation__foot .assistant-disclosure')
		).toBeNull();
	});
});
