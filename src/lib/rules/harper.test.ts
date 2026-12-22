import { HarperInitializationCanceled } from './harper-cancellation.js';
import { describe, expect, it, vi } from 'vitest';
import { parseDocument } from '#lib/core/parser.js';
import type { Diagnostic, PerformerRecord } from '#lib/core/types.js';
import {
	createHarperDiagnosticProvider,
	createWorkerEngine,
	mergeHarperDiagnostics,
	projectLyricsForHarper
} from './harper.js';
import { isTypingSlip, lyricHarperLints } from './harper-lints.js';
import { spellingTextingShorthandRule } from './catalog/spelling-texting-shorthand.js';
import { checkRule } from './rule-test-utils.js';

function lintAt(
	text: string,
	problem: string,
	options: {
		kind?: string;
		replacement?: string;
		replacements?: string[];
		suggestionKind?: number;
		message?: string;
	} = {}
) {
	const from = text.indexOf(problem);
	const start = from;
	const replacements =
		options.replacements ?? (options.replacement === undefined ? [] : [options.replacement]);
	return {
		lint_kind: () => options.kind ?? 'Grammar',
		message: () =>
			options.message ??
			(options.kind === 'Spelling'
				? `Did you mean to spell \`${problem}\` this way?`
				: `Review \`${problem}\`.`),
		span: () => ({ start, end: start + problem.length }),
		suggestions: () =>
			replacements.map((replacement) => ({
				get_replacement_text: () => replacement,
				kind: () => options.suggestionKind ?? 0
			}))
	};
}

function engineReturning(
	makeLints: (
		text: string,
		options: { language: 'plaintext'; dedup: boolean }
	) => ReturnType<typeof lintAt>[]
) {
	return {
		lint: vi.fn(async (text: string, options: { language: 'plaintext'; dedup: boolean }) =>
			makeLints(text, options)
		),
		getDefaultLintConfig: vi.fn(async (): Promise<Record<string, boolean | null>> => ({
			SpellCheck: null,
			AvoidCurses: null
		})),
		setLintConfig: vi.fn(async (config: Record<string, boolean>) => {
			void config;
		}),
		clearWords: vi.fn(async () => {}),
		importWords: vi.fn(async (words: string[]) => {
			void words;
		}),
		dispose: vi.fn(async () => {})
	};
}

describe('Harper lyric projection', () => {
	it('keeps literal Musixmatch brackets and tags in the grammar input', () => {
		const source = "[I has a lantern]\n<i>I has a map</i>\n'90s Argentina";
		const projection = projectLyricsForHarper(parseDocument(source), {
			profile: 'musixmatch',
			language: 'en'
		});
		expect(projection.text).toBe(source);
		expect(projection.originalOffsets).toEqual(
			Array.from({ length: source.length + 1 }, (_, i) => i)
		);
	});

	it('masks headers and performer markup while retaining projected-to-original UTF-16 offsets', () => {
		const source = `[Verse: 🎤]\n<i>I dont</i>\nA 😀 example`;
		const projection = projectLyricsForHarper(parseDocument(source));

		expect(projection.text).toBe(`          \n   I dont    \nA 😀 example`);
		const projectedExample = projection.text.indexOf('example');
		expect(projection.originalOffsets[projectedExample]).toBe(source.indexOf('example'));
	});

	// Harper tokenizes `'90s` as a number followed by a one-letter word and
	// spell-checks the `s` into `so`, `as` and `is` (a fix preview reading
	// `'90s` → `'90so`), and its decade lint on `90's` would stand where
	// `numbers.decade-apostrophe`'s reviewed finding belongs. Every
	// decade-shaped token with an apostrophe is therefore masked, right or
	// wrong, curly or straight; the bare `90s` is a clean token and stays.
	it('masks decade tokens with apostrophes so Harper never tokenizes the trailing s', () => {
		const source = "[Intro]\n'90s Argentina in the 90's and the ’80s\nStill in my 20s";
		const projection = projectLyricsForHarper(parseDocument(source));

		expect(projection.text).toBe(
			'       \n     Argentina in the      and the     \nStill in my 20s'
		);
		expect([...projection.text].length).toBe([...source].length);
	});
});

describe('isTypingSlip', () => {
	it.each([
		['freind', 'friend'],
		['tonigth', 'tonight'],
		['goverment', 'government'],
		['tommorow', 'tomorrow'],
		['dissapeared', 'disappeared'],
		['truely', 'truly'],
		['seperate', 'separate'],
		['dont', "don't"],
		['thats', "that's"],
		['walkin', 'walking'],
		['december', 'December']
	])('reads %s as a slip for %s', (typed, known) => {
		expect(isTypingSlip(typed, known)).toBe(true);
	});

	it.each([
		['greazy', 'greasy'],
		['hustla', 'hustle'],
		['steppa', 'steppe'],
		['spitter', 'sitter'],
		['repping', 'rapping'],
		['soo', 'so'],
		['looove', 'love'],
		['sleeeping', 'sleeping'],
		['bruh', 'brush'],
		['waps', "wasp's"],
		['jane', 'Jane']
	])('leaves %s alone though %s is close', (typed, known) => {
		expect(isTypingSlip(typed, known)).toBe(false);
	});
});

describe('Harper diagnostic provider', () => {
	it('keeps spelling suggestions on words while refusing a numeric-token letter fragment', async () => {
		const text = "'90s dont";
		const engine = engineReturning((projected) => [
			lintAt(projected, 's', { kind: 'Spelling', replacement: 'so' }),
			lintAt(projected, 'dont', { kind: 'Spelling', replacement: "don't" })
		]);
		const provider = createHarperDiagnosticProvider(async () => engine);
		try {
			const findings = await provider.lint({
				text,
				document: parseDocument(text),
				profile: 'musixmatch',
				language: 'en',
				performers: [],
				revision: 1
			});
			expect(engine.lint.mock.calls[0]?.[0]).toBe(text);
			expect(findings.map((finding) => text.slice(finding.from, finding.to))).toEqual(['dont']);
		} finally {
			await provider.dispose();
		}
	});

	it('does not load the English engine for another selected language', async () => {
		const createEngine = vi.fn(async () => engineReturning(() => []));
		const provider = createHarperDiagnosticProvider(createEngine);
		const text = '[Vers]\nDette er riktig';

		await expect(
			provider.lint({
				text,
				document: parseDocument(text),
				language: 'no',
				performers: [],
				revision: 2
			})
		).resolves.toEqual([]);
		expect(createEngine).not.toHaveBeenCalled();
	});

	it('maps UTF-16 spans after emoji to preview-only UTF-16 fixes', async () => {
		const text = '[Verse]\n😀 This are wrong';
		const engine = engineReturning((projected) => [
			lintAt(projected, 'are', {
				replacement: 'is',
				message: 'Use `is` here.'
			})
		]);
		const provider = createHarperDiagnosticProvider(async () => engine);
		const performers: PerformerRecord[] = [
			{
				id: 'renee',
				displayName: 'Renée Vale',
				normalizedKey: 'renee vale',
				aliases: ['R. Vale'],
				colorId: 'violet',
				order: 0
			}
		];

		const diagnostics = await provider.lint({
			text,
			document: parseDocument(text),
			language: 'en-US',
			performers,
			revision: 7
		});

		expect(diagnostics).toHaveLength(1);
		expect(diagnostics[0]).toMatchObject({
			from: text.indexOf('are'),
			to: text.indexOf('are') + 3,
			ruleId: 'grammar.harper',
			severity: 'suggestion',
			message: 'Did you mean “is”?',
			sourceIds: ['T-HARPER'],
			fixes: [
				{
					kind: 'preview',
					label: 'Replace with is',
					edit: {
						baseRevision: 7,
						edits: [{ from: text.indexOf('are'), to: text.indexOf('are') + 3, insert: 'is' }]
					}
				}
			]
		});
		expect(engine.importWords).toHaveBeenCalledWith(
			expect.arrayContaining(['ayy', 'R', 'Renée', 'Vale'])
		);
	});

	it('teaches Harper the reviewed Genius-standard spellings', async () => {
		const imported = new Set<string>();
		const engine = engineReturning((projected) =>
			imported.has('ayy')
				? []
				: [
						lintAt(projected, 'Ayy', {
							kind: 'Spelling',
							replacement: 'Any'
						})
					]
		);
		engine.importWords.mockImplementation(async (words: string[]) => {
			for (const word of words) imported.add(word);
		});
		const provider = createHarperDiagnosticProvider(async () => engine);
		const text = '[Verse]\nAyy, we made it';

		await expect(
			provider.lint({
				text,
				document: parseDocument(text),
				language: 'en',
				performers: [],
				revision: 1
			})
		).resolves.toEqual([]);
		expect(engine.importWords).toHaveBeenCalledWith(expect.arrayContaining(['ayy']));
	});

	it('changes its accepted spelling dictionary with the active profile', async () => {
		const engine = engineReturning(() => []);
		const provider = createHarperDiagnosticProvider(async () => engine);
		const text = 'I have a lantern';
		try {
			for (const profile of ['genius', 'musixmatch', 'genius'] as const) {
				await provider.lint({
					text,
					document: parseDocument(text),
					profile,
					language: 'en',
					performers: [],
					revision: 1
				});
			}
			expect(engine.importWords.mock.calls[0]?.[0]).toContain('ayy');
			expect(engine.importWords.mock.calls[1]?.[0]).not.toContain('ayy');
			expect(engine.importWords.mock.calls[1]?.[0]).toContain("I'ma");
			expect(engine.importWords.mock.calls[2]?.[0]).toEqual(engine.importWords.mock.calls[0]?.[0]);
			expect(engine.clearWords).toHaveBeenCalledTimes(3);
		} finally {
			await provider.dispose();
		}
	});

	it('does not mix dictionaries when a new-profile request overlaps the previous request', async () => {
		const accepted = new Set<string>();
		const seen: { text: string; acceptsGeniusOnlySpelling: boolean }[] = [];
		const engine = engineReturning(() => []);
		engine.clearWords.mockImplementation(async () => {
			accepted.clear();
		});
		engine.importWords.mockImplementation(async (words) => {
			for (const word of words) accepted.add(word);
		});
		engine.lint.mockImplementation(async (text) => {
			seen.push({ text, acceptsGeniusOnlySpelling: accepted.has('ayy') });
			return [];
		});
		const provider = createHarperDiagnosticProvider(async () => engine);
		try {
			await Promise.all(
				(['genius', 'musixmatch'] as const).map((profile) =>
					provider.lint({
						text: profile,
						document: parseDocument(profile),
						profile,
						language: 'en',
						performers: [],
						revision: 1
					})
				)
			);
			expect(seen).toEqual([
				{ text: 'genius', acceptsGeniusOnlySpelling: true },
				{ text: 'musixmatch', acceptsGeniusOnlySpelling: false }
			]);
		} finally {
			await provider.dispose();
		}
	});

	it('drops a spelling guess whose token joined with its edge apostrophe is a taught word', async () => {
		// Harper tokenizes edge apostrophes as punctuation, so the already-correct
		// `lil'` reaches it as bare `lil` and its dictionary offers `lil'` back,
		// a fix that appends a second apostrophe and re-creates the finding
		// forever. The curly form and the leading-apostrophe form (`'til`) take
		// the same path; a token with no adjacent apostrophe must still pass.
		const text = "[Verse]\nStay 'til my lil' homie ’cause my freind";
		const engine = engineReturning((projected) => [
			lintAt(projected, 'til', { kind: 'Spelling', replacement: "'til" }),
			lintAt(projected, 'lil', { kind: 'Spelling', replacement: "lil'" }),
			lintAt(projected, 'cause', { kind: 'Spelling', replacement: 'because' }),
			lintAt(projected, 'freind', { kind: 'Spelling', replacement: 'friend' })
		]);
		const provider = createHarperDiagnosticProvider(async () => engine);

		const diagnostics = await provider.lint({
			text,
			document: parseDocument(text),
			language: 'en',
			performers: [],
			revision: 1
		});

		expect(diagnostics).toHaveLength(1);
		expect(diagnostics[0]).toMatchObject({
			from: text.indexOf('freind'),
			ruleId: 'spelling.harper'
		});
	});

	it('runs only the listed lints, chosen once before the first lint', async () => {
		const engine = engineReturning(() => []);
		const provider = createHarperDiagnosticProvider(async () => engine);
		const text = '[Verse]\nClean line';
		const request = {
			text,
			document: parseDocument(text),
			language: 'en',
			performers: [],
			revision: 1
		};

		await provider.lint(request);
		await provider.lint(request);

		expect(engine.setLintConfig).toHaveBeenCalledOnce();
		expect(engine.setLintConfig).toHaveBeenCalledWith({ SpellCheck: true, AvoidCurses: false });
		expect(engine.setLintConfig.mock.invocationCallOrder[0]).toBeLessThan(
			engine.lint.mock.invocationCallOrder[0]
		);
	});

	it('drops a spelling guess at a g-drop the transcription marks with an apostrophe', async () => {
		// `Runnin'` is the as-spoken form; Harper's dictionary sees bare `Runnin`
		// and guesses. The unmarked `somethin` must still come through. With no
		// elision apostrophe it is a misspelling Harper is right to question.
		const text = "[Verse]\nRunnin' from somethin real";
		const engine = engineReturning((projected) => [
			lintAt(projected, 'Runnin', { kind: 'Spelling', replacement: 'Running' }),
			lintAt(projected, 'somethin', { kind: 'Spelling', replacement: 'something' })
		]);
		const provider = createHarperDiagnosticProvider(async () => engine);

		const diagnostics = await provider.lint({
			text,
			document: parseDocument(text),
			language: 'en',
			performers: [],
			revision: 1
		});

		expect(diagnostics).toHaveLength(1);
		expect(diagnostics[0]).toMatchObject({
			from: text.indexOf('somethin'),
			ruleId: 'spelling.harper'
		});
	});

	it("leads a bare g-drop with the elision mark Harper's own -ing form vouches for", async () => {
		// `Killin` typed without its apostrophe used to offer only dictionary
		// guesses (`Killing`, `Kill's`, `Kelvin`) when the transcription-first
		// repair is the mark: `Killin'`. The `-ing` form in Harper's own list is
		// what proves the token is a g-drop, so the synthesized fix leads, the
		// `-ing` form stays second, and the nearest-word noise goes.
		const text = '[Verse]\nKillin the game';
		const engine = engineReturning((projected) => [
			lintAt(projected, 'Killin', {
				kind: 'Spelling',
				replacements: ['Killing', "Kill's", 'Kelvin']
			})
		]);
		const provider = createHarperDiagnosticProvider(async () => engine);

		const diagnostics = await provider.lint({
			text,
			document: parseDocument(text),
			language: 'en',
			performers: [],
			revision: 6
		});

		const from = text.indexOf('Killin');
		expect(diagnostics).toHaveLength(1);
		expect(diagnostics[0]?.fixes?.map((fix) => fix.label)).toEqual([
			"Replace with Killin'",
			'Replace with Killing'
		]);
		expect(diagnostics[0]?.fixes?.[0]?.edit.edits).toEqual([
			{ from, to: from + 'Killin'.length, insert: "Killin'" }
		]);
	});

	it('keeps ordinary fixes for a flagged token the dictionary endorses no -ing form of', async () => {
		// `chillin` comes back from real Harper as `chill in` with no `chilling`
		// beside it, so there is no endorsement to synthesize from, and a guess of
		// ours would be the automatic-anchor mistake, plausible and unverifiable.
		const text = '[Verse]\nchillin all day';
		const engine = engineReturning((projected) => [
			lintAt(projected, 'chillin', { kind: 'Typo', replacement: 'chill in' })
		]);
		const provider = createHarperDiagnosticProvider(async () => engine);

		const diagnostics = await provider.lint({
			text,
			document: parseDocument(text),
			language: 'en',
			performers: [],
			revision: 6
		});

		expect(diagnostics[0]?.fixes?.map((fix) => fix.label)).toEqual(['Replace with chill in']);
	});

	it('drops findings that touch masked document structure', async () => {
		const text = '[Verse]\nClean line';
		const engine = engineReturning((projected) => [
			lintAt(projected, '       ', { replacement: 'Header' })
		]);
		const provider = createHarperDiagnosticProvider(async () => engine);

		await expect(
			provider.lint({
				text,
				document: parseDocument(text),
				language: 'en',
				performers: [],
				revision: 1
			})
		).resolves.toEqual([]);
	});

	it('asks about the better text in plain words, whatever Harper calls the mistake', async () => {
		const text = '[Verse]\nMy freind found the the harbor\nEvery body left there coats';
		const [{ LocalLinter }, { binary }] = await Promise.all([
			import('harper.js'),
			import('harper.js/binary')
		]);
		const provider = createHarperDiagnosticProvider(async () => new LocalLinter({ binary }));

		try {
			const diagnostics = await provider.lint({
				text,
				document: parseDocument(text),
				language: 'en',
				performers: [],
				revision: 9
			});
			expect(diagnostics.map(({ message }) => message)).toEqual([
				'“freind” may be misspelled.',
				'“the the” repeats a word.',
				'Did you mean “Everybody”?',
				'Did you mean “their”?'
			]);
		} finally {
			await provider.dispose();
		}
	});

	it('keeps `I has` past the document-wide readability threshold', async () => {
		const text = `[Verse]
I has counted every streetlight
You said we drive all night
And the quiet part was never quiet
We let the engine hum instead
The map you drew was a coffee ring
I keep it folded in the door
I heard it calling through the wall`;
		const [{ LocalLinter }, { binary }] = await Promise.all([
			import('harper.js'),
			import('harper.js/binary')
		]);
		const provider = createHarperDiagnosticProvider(async () => new LocalLinter({ binary }));

		try {
			const diagnostics = await provider.lint({
				text,
				document: parseDocument(text),
				language: 'en',
				performers: [],
				revision: 9
			});

			expect(text.length).toBeGreaterThan(200);
			expect(diagnostics).toHaveLength(1);
			expect(diagnostics[0]).toMatchObject({
				from: text.indexOf('has'),
				to: text.indexOf('has') + 3,
				ruleId: 'grammar.harper',
				message: 'Did you mean “have”?'
			});
		} finally {
			await provider.dispose();
		}
	});

	it('does not re-flag a reviewed apostrophe-edged spelling the document already uses', async () => {
		// The state every user lands in after accepting `Replace with lil'` from
		// the native rule. Real Harper reads `lil'` as bare `lil` plus
		// punctuation and offered `lil'` back, which appended an apostrophe per
		// press forever; the stub test above pins the filter, this one pins the
		// tokenization it exists for.
		const text = "[Verse]\nRollin' with my lil' homie";
		const [{ LocalLinter }, { binary }] = await Promise.all([
			import('harper.js'),
			import('harper.js/binary')
		]);
		const provider = createHarperDiagnosticProvider(async () => new LocalLinter({ binary }));

		try {
			const diagnostics = await provider.lint({
				text,
				document: parseDocument(text),
				language: 'en',
				performers: [],
				revision: 3
			});

			const lilFrom = text.indexOf('lil');
			expect(
				diagnostics.filter((diagnostic) => diagnostic.from < lilFrom + 3 && diagnostic.to > lilFrom)
			).toEqual([]);
		} finally {
			await provider.dispose();
		}
	});

	// The reported failure verbatim: over `'90s Argentina`, real Harper offered
	// to respell the `s` of a correctly written decade. Driven through the real
	// WASM because the bug lives in Harper's tokenizer, which no stub reproduces.
	it.each(['genius', 'musixmatch'] as const)(
		'has nothing to say about a correctly written decade in %s',
		async (profile) => {
			const text = profile === 'genius' ? "[Intro]\n'90s Argentina" : "'90s Argentina";
			const [{ LocalLinter }, { binary }] = await Promise.all([
				import('harper.js'),
				import('harper.js/binary')
			]);
			const provider = createHarperDiagnosticProvider(async () => new LocalLinter({ binary }));

			try {
				const diagnostics = await provider.lint({
					text,
					document: parseDocument(text),
					profile,
					language: 'en',
					performers: [],
					revision: 9
				});

				expect(diagnostics).toEqual([]);
			} finally {
				await provider.dispose();
			}
		}
	);

	it('keeps quiet about lyrics transcribed exactly as performed', async () => {
		// Every line here drew a finding from the default engine, measured before
		// the audit: `fuck` → `****`/`fudge` (AvoidCurses), `Runnin`/`lovin` →
		// `Running`/`Loin` (dictionary guesses at marked g-drops), `Cause it is` →
		// `Because it is` on the reviewed-preferred `'Cause` (CauseItIsBecause),
		// `5'2"` → prime symbols (FootInchMinuteSecondSymbols), `Fed up of` →
		// `with` (FedUpWith), and `Have a look` → `Take` (Regionalism kind).
		// Transcription follows the performance, so the answer to all of it is
		// silence.
		const text = `[Verse]
I don't give a fuck tonight
Runnin' and lovin' through the lights
'Cause it is what it is
She's 5'2" with an attitude
Fed up of all the lies
Have a look at my heart`;
		const [{ LocalLinter }, { binary }] = await Promise.all([
			import('harper.js'),
			import('harper.js/binary')
		]);
		const provider = createHarperDiagnosticProvider(async () => new LocalLinter({ binary }));

		try {
			await expect(
				provider.lint({
					text,
					document: parseDocument(text),
					language: 'en',
					performers: [],
					revision: 5
				})
			).resolves.toEqual([]);
		} finally {
			await provider.dispose();
		}
	});

	it.each([
		[
			'a word repeated across a line break',
			'[Verse]\nI can see the harbor, yeah\nYeah, the harbor',
			[]
		],
		[
			'a word joined across a line break',
			'[Verse]\nTurn the lanterns way up\nTurn them all around',
			[]
		],
		['a cut-off word', '[Verse]\nWell, f- the weather\nTell the whole neighborh\u2014', []],
		['a marked elision', "[Verse]\nWe gon' dance, so hol' up", []],
		['a word repeated inside a line', '[Verse]\nWe found the the harbor', ['the the']],
		['a sung syllable run', '[Verse]\nDo-dily-di, da-da-day', []],
		['slang and respellings', '[Verse]\nThe hustla in a greazy bando, holla at the mandem', []],
		['names', '[Verse]\nRiding out with Zaytoven and DeNiro', []],
		["the singer's grammar", "[Verse]\nShe don't know, he pull up in a hour", []],
		["the singer's style", '[Verse]\nAll of the lanterns, red or blue, uh', []],
		['a marked possessive that is right', "[Verse]\nYou know it's time, it's light", []],
		[
			'a slip of the keys',
			'[Verse]\nMy freind will remeber tommorow',
			['freind', 'remeber', 'tommorow']
		],
		['a missing capital', '[Verse]\nWe flew to london in december', ['london', 'december']],
		['a missing apostrophe', '[Verse]\nThey arent dancin tonight', ['arent', 'dancin']],
		['a sound-alike', '[Verse]\nWe left there coats, we should of stayed', ['there', 'should of']]
	])('judges %s with the real engine', async (_case, text, expected) => {
		const [{ LocalLinter }, { binary }] = await Promise.all([
			import('harper.js'),
			import('harper.js/binary')
		]);
		const provider = createHarperDiagnosticProvider(async () => new LocalLinter({ binary }));

		try {
			const diagnostics = await provider.lint({
				text,
				document: parseDocument(text),
				language: 'en',
				performers: [],
				revision: 9
			});
			expect(diagnostics.map(({ from, to }) => text.slice(from, to))).toEqual(expected);
		} finally {
			await provider.dispose();
		}
	});

	it('offers the elision mark first against the real dictionary', async () => {
		// The stub test above pins the synthesis; this one pins the endorsement
		// it reads: real Harper answering `Killin` with `Killing` in its list.
		const text = '[Verse]\nKillin the game';
		const [{ LocalLinter }, { binary }] = await Promise.all([
			import('harper.js'),
			import('harper.js/binary')
		]);
		const provider = createHarperDiagnosticProvider(async () => new LocalLinter({ binary }));

		try {
			const diagnostics = await provider.lint({
				text,
				document: parseDocument(text),
				language: 'en',
				performers: [],
				revision: 8
			});

			expect(diagnostics).toHaveLength(1);
			expect(diagnostics[0]?.fixes?.map((fix) => fix.label)).toEqual([
				"Replace with Killin'",
				'Replace with Killing'
			]);
		} finally {
			await provider.dispose();
		}
	});

	it('names only lints the real engine has', async () => {
		const [{ LocalLinter }, { binary }] = await Promise.all([
			import('harper.js'),
			import('harper.js/binary')
		]);
		const config = await new LocalLinter({ binary }).getDefaultLintConfig();

		expect(lyricHarperLints.filter((name) => !(name in config))).toEqual([]);
		expect(new Set(lyricHarperLints).size).toBe(lyricHarperLints.length);
	});

	it('still keeps only the first of applicable overlapping findings', async () => {
		const text = '[Verse]\nThis are wrong';
		const engine = engineReturning((projected) => [
			lintAt(projected, 'are', { kind: 'Agreement', message: 'Agreement finding.' }),
			lintAt(projected, 'are', { kind: 'Grammar', message: 'Overlapping grammar finding.' })
		]);
		const provider = createHarperDiagnosticProvider(async () => engine);

		const diagnostics = await provider.lint({
			text,
			document: parseDocument(text),
			language: 'en',
			performers: [],
			revision: 1
		});

		expect(diagnostics).toHaveLength(1);
		expect(diagnostics[0]?.message).toBe('Agreement finding.');
	});

	it('translates insertion suggestions into zero-width document edits', async () => {
		const text = '[Verse]\nThis needs word';
		const engine = engineReturning((projected) => [
			lintAt(projected, 'needs', {
				replacement: ' another',
				suggestionKind: 2
			})
		]);
		const provider = createHarperDiagnosticProvider(async () => engine);

		const [diagnostic] = await provider.lint({
			text,
			document: parseDocument(text),
			language: 'en',
			performers: [],
			revision: 4
		});

		const to = text.indexOf('needs') + 'needs'.length;
		expect(diagnostic?.fixes?.[0]).toMatchObject({
			label: 'Insert  another',
			edit: {
				baseRevision: 4,
				edits: [{ from: to, to, insert: ' another' }]
			}
		});
	});

	it('disposes an engine that was actually loaded', async () => {
		const engine = engineReturning(() => []);
		const provider = createHarperDiagnosticProvider(async () => engine);
		const text = '[Verse]\nClean line';

		await provider.lint({
			text,
			document: parseDocument(text),
			language: 'en',
			performers: [],
			revision: 1
		});
		await provider.dispose();

		expect(engine.dispose).toHaveBeenCalledOnce();
	});
});

describe('Harper diagnostic merging', () => {
	it('keeps a reviewed native finding when Harper reports the same range', () => {
		const native: Diagnostic = {
			from: 10,
			to: 14,
			ruleId: 'spelling.english-common',
			severity: 'suggestion',
			message: 'Use the standard spelling.',
			explanation: 'Reviewed spelling.',
			sourceIds: ['L-EN-COMMON']
		};
		const harper: Diagnostic = {
			...native,
			ruleId: 'spelling.harper',
			message: 'Did you mean to spell this this way?',
			explanation: 'Harper spelling.',
			sourceIds: ['T-HARPER']
		};

		expect(mergeHarperDiagnostics([native], [harper])).toEqual([native]);
	});

	// Equality was too narrow for what this merge has always promised. Several
	// reviewed rules report a whole line (`capitalization.title-case` and
	// `section.header-prose` among them) and Harper stops on one word inside it,
	// so the two cards stood side by side arguing about the same words. Only
	// containment in this direction is dropped: a Harper finding *wider* than a
	// native one is a claim about a span no reviewed rule made.
	it('drops a Harper finding inside the range a native rule already covers', () => {
		const line: Diagnostic = {
			from: 8,
			to: 31,
			ruleId: 'capitalization.title-case',
			severity: 'suggestion',
			message: 'This line may be capitalized like a title.',
			explanation: 'Reviewed capitalization.',
			sourceIds: ['G-CAPS']
		};
		const inside: Diagnostic = {
			from: 16,
			to: 19,
			ruleId: 'spelling.harper',
			severity: 'suggestion',
			message: 'Did you mean to spell this this way?',
			explanation: 'Harper spelling.',
			sourceIds: ['T-HARPER']
		};
		const around: Diagnostic = { ...inside, from: 4, to: 40 };

		expect(mergeHarperDiagnostics([line], [inside])).toEqual([line]);
		expect(mergeHarperDiagnostics([line], [around])).toEqual([around, line]);
	});

	// Harper's dictionary has no idea what «Idk» is, so it offers «Id», «Ids» and
	// «Ilk», three replacements that are not words the vocal could be singing,
	// under a card asking whether the spelling was meant. That is the failure this
	// merge exists to prevent, and the repair is a native rule claiming the token
	// rather than a list of words Harper is told to skip: the reviewed rule then
	// says what the shorthand stands for, and Harper's guess never reaches the
	// panel. Driven through the real rule, because a hand-written span would pass
	// whether or not the rule still covers that token.
	it("drops Harper's guess at a token a reviewed rule already claims", () => {
		const text = '[Verse]\nIdk what to tell you';
		const native = checkRule(spellingTextingShorthandRule, text);
		const harper: Diagnostic[] = native.map((finding) => ({
			from: finding.from,
			to: finding.to,
			ruleId: 'spelling.harper',
			severity: 'suggestion',
			message: 'Did you mean to spell Idk this way?',
			explanation: 'Spelling detected by Harper.',
			sourceIds: ['T-HARPER']
		}));

		expect(native).toHaveLength(1);
		expect(mergeHarperDiagnostics(native, harper)).toEqual(native);
	});

	// The mixed-findings lyrics leave exactly one mistake for Harper, `I has`.
	// The rest of what Harper notices there (`dont`, `Definately`, the lowercase
	// `i`) is claimed by native rules, which win their shared ranges in this
	// merge. Real WASM, beside the other real-WASM pins, so a Harper upgrade
	// that starts or stops claiming those lines fails here.
	it.each(['genius', 'musixmatch'] as const)(
		'keeps exactly one Harper finding on the %s mixed-findings lyrics',
		async (profile) => {
			const [{ mixedFindingsText }, { loadStatisticalLanguageDetector }] = await Promise.all([
				import('./lint-fixture.js'),
				import('#lib/languages/detect.js')
			]);
			const { currentRuleSet, runRules, sourceRegistry } = await import('./index.js');
			await loadStatisticalLanguageDetector();

			const { importDocument, renderProfile, parseProjection } =
				await import('#lib/conversion/index.js');
			const imported = importDocument({
				text: mixedFindingsText,
				profile: 'genius',
				language: 'en'
			});
			if (!imported.ok) throw new Error(imported.refusal.message);
			const projected = renderProfile(imported.value, profile);
			if (!projected.ok) throw new Error(projected.refusal.message);
			const text = projected.value.text;
			const document = parseProjection(imported.value, projected.value);
			const native = runRules(document, {
				profile,
				language: 'en',
				performers: [],
				sources: sourceRegistry,
				ruleSetVersion: currentRuleSet.version,
				revision: 0
			});
			const [{ LocalLinter }, { binary }] = await Promise.all([
				import('harper.js'),
				import('harper.js/binary')
			]);
			const provider = createHarperDiagnosticProvider(async () => new LocalLinter({ binary }));

			try {
				const harper = await provider.lint({
					text,
					document,
					profile,
					language: 'en',
					performers: [],
					revision: 0
				});
				const surviving = mergeHarperDiagnostics(native, harper).filter((diagnostic) =>
					diagnostic.ruleId.endsWith('.harper')
				);

				expect(surviving).toHaveLength(1);
				expect(surviving[0]).toMatchObject({
					ruleId: 'grammar.harper',
					from: text.indexOf('has'),
					to: text.indexOf('has') + 3
				});
			} finally {
				await provider.dispose();
			}
		}
	);
});

describe('Harper initialization lifetime', () => {
	it.each([false, true])(
		'keeps initialization failures observable unless navigation canceled it (%s)',
		async (leaving) => {
			const browserWindow = new EventTarget();
			vi.stubGlobal('window', browserWindow);
			const loading = Promise.withResolvers<() => ReturnType<typeof engineReturning>>();
			const failure = new Error('WASM setup failed');
			try {
				const pending = createWorkerEngine(new AbortController().signal, () => loading.promise);
				if (leaving) browserWindow.dispatchEvent(new Event('beforeunload'));
				loading.reject(failure);
				if (leaving) expect(await pending).toBeUndefined();
				else await expect(pending).rejects.toBe(failure);
			} finally {
				vi.unstubAllGlobals();
			}
		}
	);

	it.each(['beforeunload', 'dispose'] as const)(
		'does not construct a worker when %s overtakes its imports',
		async (stop) => {
			const browserWindow = new EventTarget();
			vi.stubGlobal('window', browserWindow);
			const engine = engineReturning(() => []);
			const construct = vi.fn(function () {
				return engine;
			});
			const importing = Promise.withResolvers<void>();
			const ready = Promise.withResolvers<void>();
			const loadWorker = async () => {
				importing.resolve();
				await ready.promise;
				return construct;
			};
			const provider = createHarperDiagnosticProvider((signal) =>
				createWorkerEngine(signal, loadWorker)
			);
			const text = '[Verse]\nAfter reset';
			const request = {
				text,
				document: parseDocument(text),
				language: 'en',
				performers: [],
				revision: 1
			};
			try {
				const pending = expect(provider.lint(request)).rejects.toBeInstanceOf(
					HarperInitializationCanceled
				);
				await importing.promise;
				const disposing = stop === 'dispose' ? provider.dispose() : undefined;
				if (stop === 'beforeunload') browserWindow.dispatchEvent(new Event('beforeunload'));
				ready.resolve();
				await pending;
				await disposing;
				expect(construct).not.toHaveBeenCalled();
				if (stop === 'beforeunload') {
					// A canceled navigation must leave future grammar requests usable.
					await provider.lint(request);
					expect(construct).toHaveBeenCalledOnce();
					expect(engine.setLintConfig).toHaveBeenCalledOnce();
					expect(engine.lint).toHaveBeenCalledOnce();
				}
			} finally {
				ready.resolve();
				await provider.dispose();
				vi.unstubAllGlobals();
			}
		}
	);
});
