/**
 * One reviewed example triple per enabled rule: text the rule must flag, text
 * it must accept, and text close enough to the line that flagging it would be
 * a false positive.
 *
 * Two consumers keep each other honest. `catalog-policy.test.ts` runs every
 * case against its rule, so an example that stops tripping (or starts
 * over-tripping) fails CI. `reference.ts` derives the public rule pages from
 * the same cases: the `invalid` example is what produces each page's message,
 * explanation, and fix label. Splitting the data would let the published
 * example drift from the tested one, which is exactly the drift the reference
 * exists to rule out.
 */
export interface RulePolicyCase {
	id: string;
	/**
	 * What the rule is called in front of a reader, and the one thing here that
	 * is written rather than derived.
	 *
	 * Everything else a reference page says comes from running the rule, and that
	 * is the right default, because a hand-written copy of an explanation would drift
	 * from the rule inside a release. A title is the exception because there is
	 * nothing to copy: a rule has no name of its own, and the two candidates for
	 * standing in for one both fail. The diagnostic `message` is written about
	 * the occurrence in front of the reader (“«definately» is a common English
	 * spelling error”), so a list of fifty-two of them reads as a dump of linter
	 * output rather than as a reference; and a name derived from the ID reads as
	 * the ID (“Spelling: english common”). The workbench calls the rule by this
	 * title too, through the copy in `rules/names.ts`.
	 *
	 * It lives on the policy case rather than in a map of its own so that the
	 * type is what enforces it: a rule ships with a reviewed example or it does
	 * not ship, and now the same object is where its name has to be. A map keyed
	 * by ID would let a new rule arrive with no title and fall back to something.
	 *
	 * **It names what the rule catches, not the convention it enforces**, and
	 * that is a correction with a measurable cause. Written as statements of the
	 * convention, the eleven section-header titles read `Every song part has a
	 * header`, `Name every section header`, `Song part names go in brackets`:
	 * eleven paraphrases of one instruction, carrying the same three nouns, in
	 * three different grammatical moods. To anybody who did not already know the
	 * rules they were indistinguishable, which made the index unusable for the
	 * one reader who needs it most: somebody arriving from the landing page to
	 * find out what the conventions are.
	 *
	 * Named by the failure (`A section with no header`, `Brackets with no song
	 * part in them`, `A header written as a plain line`), the same eleven are
	 * distinct at a glance, because what actually separates these rules is what
	 * each one finds. This is the workbench's own idiom: a diagnostic card leads
	 * with what is wrong, not with the rule's name.
	 *
	 * The register is the middle one of three. The `message` is too specific,
	 * because it is about the occurrence in front of the reader, and a name
	 * derived from the ID is too generic. `reference.test.ts` pins that a title is
	 * distinct from its message, unique, and short enough to stay one line in a
	 * column beside the rule being read.
	 */
	title: string;
	/**
	 * The convention this rule is one language's copy of, where it is one.
	 *
	 * Eight of the eleven rules in the Spelling family are the same rule
	 * instantiated per language pack: `A common English misspelling`, `A common
	 * Norwegian misspelling`, and six more. They look alike in the index because
	 * they *are* alike, and no amount of retitling fixes that: a transcriber
	 * works in one language, so seven of those eight rows are noise to every
	 * reader who ever sees them.
	 *
	 * The engine needs them separate (different data, different citations, a
	 * different `check`), and the reader does not. Publishing the registry's
	 * decomposition one-for-one is the same mistake `groupOrder` was making when
	 * it was registry order: an implementation detail deciding what is on the
	 * reader's first screen. So the index draws one row per `family` with its
	 * `language`s as the links, while `groupedRuleReferences()` stays exhaustive,
	 * so the sitemap, the prerender entries, the structured data and the search
	 * all still see all 60.
	 *
	 * `family` is the collapsed row's own title and `language` is what the reader
	 * picks from. Both are written here rather than derived from the rule ID,
	 * because `spelling.arabic-common` is not a *common misspelling* rule in the
	 * sense the other five are and its title says so; what makes the eight one
	 * family is editorial, exactly as `groupOrder` is.
	 */
	variant?: { family: string; language: string };
	invalid: string;
	valid: string;
	ambiguous: string;
	language?: string;
	performers?: string[];
}

export const policyCases: readonly RulePolicyCase[] = [
	{
		id: 'syntax.unbalanced-brackets',
		title: 'A header bracket left open',
		invalid: '[Verse\nLine',
		valid: '[Verse]\nLine',
		ambiguous: '[Verse]\nA bracket [ in a lyric'
	},
	{
		id: 'syntax.unbalanced-parentheses',
		title: 'A parenthesis left open in a lyric',
		invalid: '[Verse]\nHold me close (Yeah',
		valid: '[Verse]\nHold me close (Yeah)',
		// Nested marks are unusual and still balanced, so nothing is stray.
		ambiguous: '[Verse]\nHold me (so (very) close)'
	},
	{
		id: 'syntax.unsupported-voice-markup',
		title: 'A tag that is not italic or bold',
		invalid: '[Verse]\n<u>Voice</u>',
		valid: '[Verse: A & <i>B</i>]\n<i>Voice</i>',
		ambiguous: '[Verse]\nAT&T'
	},
	{
		id: 'language.selection-mismatch',
		title: 'Lyrics not in the selected language',
		invalid: '[Verse]\nJe regarde la lumière du matin\nEt je sais que tu resteras avec moi ce soir',
		valid:
			'[Verse]\nI see the morning light through every shadow\nAnd I know that you will stay with me tonight',
		ambiguous: '[Verse]\nOh yeah'
	},
	{
		id: 'section.header-missing',
		title: 'A section with no header',
		invalid: 'A lyric',
		valid: '[Verse]\nA lyric',
		ambiguous: '   '
	},
	{
		id: 'section.header-empty',
		title: 'Brackets with no song part in them',
		invalid: '[]\nA lyric',
		valid: '[Verse]\nA lyric',
		// A header still being typed has no closing bracket yet, and that line
		// belongs to `syntax.unbalanced-brackets`. Flagging it here would put two
		// cards on one line for most of the keystrokes it takes to write a header.
		ambiguous: '[\nA lyric'
	},
	{
		id: 'section.header-prose',
		title: 'A header written as a plain line',
		invalid: 'Verse 1:\nA lyric',
		valid: '[Verse 1]\nA lyric',
		// A one-word lyric that happens to name a song part, with none of the
		// three marks a written-out label carries.
		ambiguous: '[Verse]\nChorus'
	},
	{
		id: 'text.invisible-characters',
		title: 'Spaces and characters you cannot see',
		invalid: '[Verse]\nA lyric ',
		valid: '[Verse]\nA lyric',
		// A right-to-left mark is invisible and deliberately preserved.
		ambiguous: `[Verse]\nA lyric${String.fromCodePoint(0x200f)}`
	},
	{
		id: 'text.multiple-spaces',
		title: 'More than one space between words',
		invalid: '[Verse]\nTwo  words',
		valid: '[Verse]\nTwo words',
		ambiguous: '[Verse]\n  An indented line'
	},
	{
		id: 'section.header-spacing',
		title: 'No blank line above a header',
		invalid: '[Verse]\nFirst\n[Chorus]\nSecond',
		valid: '[Verse]\nFirst\n\n[Chorus]\nSecond',
		ambiguous: '[Chorus]\nAgain\n[Chorus]\nAgain'
	},
	{
		id: 'section.extra-blank-lines',
		title: 'More than one blank line between parts',
		invalid: '[Verse]\nFirst\n\n\n[Chorus]\nSecond',
		valid: '[Verse]\nFirst\n\n[Chorus]\nSecond',
		// An exact repeat split apart belongs under one header, so the gap goes
		// entirely, as `section.immediate-repeat-spacing`'s finding rather than this
		// one, however many blank lines are in it.
		ambiguous: '[Chorus]\nAgain\n\n\n[Chorus]\nAgain'
	},
	{
		id: 'section.deprecated-hook',
		title: '[Hook], which Genius has retired',
		invalid: '[Hook]\nSing it',
		valid: '[Chorus]\nSing it',
		ambiguous: '[Verse]\nHook me with the melody'
	},
	{
		id: 'section.immediate-repeat-spacing',
		title: 'An immediate repeat split in two',
		invalid: '[Chorus]\nAgain\nTonight\n\n[Chorus]\nAgain\nTonight',
		valid: '[Chorus]\nAgain\nTonight\nAgain\nTonight',
		ambiguous: '[Chorus]\nAgain\nTonight\n\n[Chorus]\nAgain\nTomorrow'
	},
	{
		id: 'section.unlinked-repeat',
		title: 'Repeated parts that are not linked',
		invalid: '[Chorus]\nHold the line\n\n[Verse 1]\nA lyric\n\n[Chorus]\nHold the line',
		// A song part sung once. Two copies that *differ* used to be the valid case
		// here, and are now a finding: linking keeps whatever the copies disagree
		// on, so there is nothing left for the suggestion to endanger and no reason
		// for it to stay quiet on the shape it was quietest about.
		valid: '[Chorus]\nHold the line\n\n[Verse 1]\nA lyric',
		// Two identical choruses with nothing between them belong under one
		// header, which is `section.immediate-repeat-spacing`'s finding rather
		// than this one.
		ambiguous: '[Chorus]\nHold the line\n\n[Chorus]\nHold the line'
	},
	{
		id: 'section.verse-numbering',
		title: 'Section numbers that are missing or wrong',
		invalid: '[Verse]\nFirst\n\n[Verse]\nSecond',
		valid: '[Verse 1]\nFirst\n\n[Verse 2]\nSecond',
		// One distinct verse, sung twice. Genius leaves that unnumbered, so the
		// missing numbers here are correct rather than an omission.
		ambiguous: '[Verse]\nFirst\n\n[Chorus]\nHold\n\n[Verse]\nFirst'
	},
	{
		id: 'section.header-language',
		title: 'A header from another language',
		invalid: '[Verse]\nEn natt',
		valid: '[Vers]\nEn natt',
		ambiguous: '[Eget parti]\nEn natt',
		language: 'no'
	},
	{
		id: 'section.localized-header-preference',
		title: 'A header outside Norwegian conventions',
		invalid: '[Bridge]\nEn natt',
		valid: '[Bro]\nEn natt',
		ambiguous: '[Eget parti]\nEn natt',
		language: 'no'
	},
	{
		id: 'section.header-unrecognized',
		title: 'A header LyricLint does not know',
		invalid: '[Chor]\nEn natt',
		valid: '[Refreng]\nEn natt',
		ambiguous: 'En natt',
		language: 'no'
	},
	{
		id: 'performer.header-required',
		title: 'Italic or bold with no names in the header',
		invalid: '[Verse]\n<i>Second voice</i>',
		valid: '[Verse: A & <i>B</i>]\n<i>Second voice</i>',
		ambiguous: '[Verse]\n<i>Only voice</i>',
		performers: ['A', 'B']
	},
	{
		id: 'performer.style-order',
		title: 'Header voices formatted in the wrong order',
		invalid: '[Chorus: A, <b>B</b> & <i>C</i>]\nLine',
		valid: '[Chorus: A, <i>B</i> & <b>C</b>]\nLine',
		ambiguous: '[Chorus: A, <i>B</i>, <b>C</b>, <i><b>D</b></i> & E]\nLine'
	},
	{
		id: 'performer.redundant-markup',
		title: 'Italic or bold split into pieces',
		invalid: '[Verse: A & <i>B</i>]\n<i>First</i>\n<i>Second</i>',
		valid: '[Verse: A & <i>B</i>]\n<i>First\nSecond</i>',
		ambiguous: '[Verse: A & <i>B</i>]\n<i>First</i>\nPlain\n<i>Second</i>'
	},
	{
		id: 'performer.parenthetical-boundary',
		title: 'Formatting wrapped around the parentheses',
		invalid: '[Verse: A & <i>B</i>]\nA <i>(Second voice)</i>',
		valid: '[Verse: A & <i>B</i>]\nA (<i>Second voice</i>)',
		ambiguous: '[Verse: A & <i>B</i>]\n<i>Sung words (echo) in one passage</i>'
	},
	{
		id: 'performer.unused-legend-slot',
		title: 'A name in the header with no lyrics',
		invalid: '[Verse: A & <i>B</i>]\nOnly A sings',
		valid: '[Verse: A & <i>B</i>]\nA sings\n<i>B sings</i>',
		ambiguous: '[Verse: A & <i>B</i>]\n<u>Unknown markup</u>'
	},
	{
		id: 'performer.inline-mismatch',
		title: 'An italic or bold voice with no name',
		invalid: '[Verse: A]\n<i>Voice</i>',
		valid: '[Verse: A & <i>B</i>]\n<i>Voice</i>',
		ambiguous: '[Verse: A]\n<u>Unknown markup</u>',
		performers: ['A', 'B']
	},
	{
		id: 'performer.too-many-groups',
		title: 'More voices than there are text styles',
		invalid: '[Verse: A, <i>B</i>, <b>C</b>, <i><b>D</b></i> & E]\nLine',
		valid: '[Verse: A, <i>B</i>, <b>C</b> & <i><b>D</b></i>]\nLine',
		ambiguous: '[Verse: A & B, <i>C</i>]\nLine'
	},
	{
		id: 'performer.line-label-forbidden',
		title: 'A performer named on the lyric line',
		invalid: '[Verse: Avery]\n[Avery] A line',
		valid: '[Verse: Avery]\nA line',
		ambiguous: '[Verse: Avery]\n[Maybe] A line',
		performers: ['Avery']
	},
	{
		id: 'performer.collective-identifier',
		title: 'Both or All standing in for artist names',
		invalid: '[Chorus: A, <i>B</i> & <b>Both</b>]\nLine',
		valid: '[Chorus: A, <i>B</i>, <b>A & B</b>]\nLine',
		ambiguous: '[Chorus: All Time Low]\nLine'
	},
	{
		id: 'spelling.standardized',
		title: 'A spelling the guide standardizes',
		invalid: '[Verse]\nImma go',
		valid: "[Verse]\nI'ma go",
		ambiguous: '[Verse]\nMy cuz came'
	},
	{
		id: 'spelling.language-variant',
		title: 'A spelling from the other English',
		invalid: "[Verse]\nStay 'til dawn",
		valid: '[Verse]\nStay till dawn',
		ambiguous: '[Verse]\nCoins fill the till',
		language: 'en-GB'
	},
	{
		id: 'spelling.texting-shorthand',
		title: 'Texting shorthand in a sung line',
		invalid: '[Verse]\nIdk what to tell you',
		valid: "[Verse]\nI don't know what to tell you",
		// An initialism people say aloud is the letters being sung, not a
		// spelling of words that were. Expanding one would put words in a
		// singer's mouth, which is the whole boundary this rule holds.
		ambiguous: '[Verse]\nCall me ASAP'
	},
	{
		id: 'quotes.typewriter',
		title: 'A quote or apostrophe in the wrong style',
		invalid: '[Verse]\n“Hello”',
		valid: '[Verse]\n"Hello"',
		ambiguous: '[Verse]\n<u>“Hello”</u>'
	},
	{
		id: 'contraction.apostrophe',
		title: 'A contraction missing its apostrophe',
		invalid: '[Verse]\nDont go',
		valid: "[Verse]\nDon't go",
		ambiguous: '[Verse]\nIll will fades'
	},
	{
		id: 'grammar.english-pronoun-i',
		title: 'A lowercase “i” for the pronoun',
		invalid: '[Verse]\nyou and i',
		valid: '[Verse]\nyou and I',
		ambiguous: '[Verse]\niPhone lights glow',
		language: 'en-US'
	},
	{
		id: 'spelling.english-common',
		title: 'A common English misspelling',
		variant: { family: 'Spellings the reviewed guides correct', language: 'English' },
		invalid: '[Verse]\nI will definately stay',
		valid: '[Verse]\nI will definitely stay',
		ambiguous: '[Verse]\nA weird separate friend',
		language: 'en'
	},
	{
		id: 'spelling.norwegian-common',
		title: 'A common Norwegian misspelling',
		variant: { family: 'Spellings the reviewed guides correct', language: 'Norwegian' },
		invalid: '[Vers]\nDet er desverre sant',
		valid: '[Vers]\nDet er dessverre sant',
		ambiguous: '[Vers]\nVæret er verre',
		language: 'no'
	},
	{
		id: 'spelling.german-common',
		title: 'A common German misspelling',
		variant: { family: 'Spellings the reviewed guides correct', language: 'German' },
		invalid: '[Strophe]\nDas ist garnicht wahr',
		valid: '[Strophe]\nDas ist gar nicht wahr',
		ambiguous: '[Strophe]\nGar nichts bleibt',
		language: 'de'
	},
	{
		id: 'grammar.spanish-contractions',
		title: '“a el” where Spanish wants “al”',
		invalid: '[Verso]\nVoy a el mar',
		valid: '[Verso]\nVoy al mar',
		ambiguous: '[Verso]\nVoy a El Salvador',
		language: 'es'
	},
	{
		id: 'spelling.spanish-common',
		title: 'A common Spanish misspelling',
		variant: { family: 'Spellings the reviewed guides correct', language: 'Spanish' },
		invalid: '[Verso]\nPorfavor ven',
		valid: '[Verso]\nPor favor ven',
		ambiguous: '[Verso]\nUn favor más',
		language: 'es'
	},
	{
		id: 'spelling.french-common',
		title: 'A common French misspelling',
		variant: { family: 'Spellings the reviewed guides correct', language: 'French' },
		invalid: '[Couplet]\nJe sais, sa va',
		valid: '[Couplet]\nJe sais, ça va',
		ambiguous: '[Couplet]\nSa chanson va loin',
		language: 'fr'
	},
	{
		id: 'spelling.arabic-common',
		title: 'A non-standard Arabic spelling',
		variant: { family: 'Spellings the reviewed guides correct', language: 'Arabic' },
		invalid: '[المقطع]\nلاكن أحبك',
		valid: '[المقطع]\nلكن أحبك',
		ambiguous: '[المقطع]\nمكان هذا',
		language: 'ar'
	},
	{
		id: 'spelling.japanese-common',
		title: 'A non-standard Japanese spelling',
		variant: { family: 'Spellings the reviewed guides correct', language: 'Japanese' },
		invalid: '[Verse]\nこんにちわ',
		valid: '[Verse]\nこんにちは',
		ambiguous: '[Verse]\nわたしはここ',
		language: 'ja'
	},
	{
		id: 'spelling.korean-common',
		title: 'A non-standard Korean spelling',
		variant: { family: 'Spellings the reviewed guides correct', language: 'Korean' },
		invalid: '[벌스]\n됬어',
		valid: '[벌스]\n됐어',
		ambiguous: '[벌스]\n되어 간다',
		language: 'ko'
	},
	{
		id: 'symbols.special-characters',
		title: 'A symbol standing in for a word',
		invalid: '[Verse]\nYou & me',
		valid: '[Verse]\nYou and me',
		ambiguous: '[Verse]\nH&M on my shirt',
		language: 'en'
	},
	{
		id: 'unknown.marker',
		title: 'A different mark where [?] belongs',
		invalid: '[Verse]\nI heard (?)',
		valid: '[Verse]\nI heard [?]',
		ambiguous: '[Verse]\nI heard ???'
	},
	{
		id: 'unknown.improvised-marker',
		title: 'A run of question marks for a lyric',
		invalid: '[Verse]\nI heard ??? tonight',
		valid: '[Verse]\nI heard [?] tonight',
		// Attached to the word it punctuates, so it is punctuation rather than a
		// placeholder standing in for words nobody could make out.
		ambiguous: '[Verse]\nAre you serious???'
	},
	{
		id: 'repeat.placeholder',
		title: 'A repeat that is not written out',
		invalid: '[Chorus x2]\nWords',
		valid: '[Chorus]\nWords again',
		ambiguous: '[Verse]\nI repeat chorus melodies'
	},
	{
		id: 'sound-effect.asterisks',
		title: 'A sound effect not wrapped in stars',
		invalid: '[Verse]\n{laughs}',
		valid: '[Verse]\n*laughs*',
		ambiguous: '[Verse]\n{roses}'
	},
	{
		id: 'censored.mask',
		title: 'A censored word with letters left in',
		invalid: '[Verse]\nf*** this',
		valid: '[Verse]\n**** this',
		ambiguous: '[Verse]\n***'
	},
	{
		id: 'adlib.parentheses',
		title: 'A lowercase ad-lib in parentheses',
		invalid: '[Verse]\n(yeah)',
		valid: '[Verse]\n(Yeah)',
		// A lowercase trailing ad-lib is the lead's own line at least as often
		// as a backing vocal, and only the transcriber can hear which, so the rule
		// speaks up only when a stray capital proves the form wrong either way.
		ambiguous: '[Verse]\nWe run, yeah'
	},
	{
		id: 'adlib.separator',
		title: 'Two ad-libs run together',
		invalid: '[Verse]\n(Yeah yeah yeah)',
		valid: '[Verse]\n(Yeah, yeah, yeah)',
		// One ad-lib among ordinary words is `adlib.parentheses`'s business; this
		// rule needs two of them side by side.
		ambiguous: '[Verse]\nOh baby oh baby'
	},
	{
		id: 'capitalization.line-start',
		title: 'A line starting in lowercase',
		invalid: '[Verse]\nthe night is young',
		valid: '[Verse]\nThe night is young',
		ambiguous: '[Verse]\niPhone lights glow'
	},
	{
		id: 'capitalization.title-case',
		title: 'A line capitalized like a title',
		invalid: '[Verse]\nThis Is The Way We Live\nEvery Single Word Starts Uppercase',
		valid: '[Verse]\nThis is the way we live\nEvery single word starts normally',
		ambiguous: '[Verse]\nThis Is One Deliberate Title'
	},
	{
		id: 'punctuation.line-ending',
		title: 'A comma or period at the end of a line',
		invalid: '[Verse]\nA lyric line.',
		valid: '[Verse]\nA lyric line!',
		ambiguous: '[Verse]\nA lyric trails off...'
	},
	{
		id: 'punctuation.question',
		title: 'A question with no question mark',
		invalid: '[Verse]\nWhere are you',
		valid: '[Verse]\n<i>Where are you?</i>',
		ambiguous: '[Verse]\nI wonder why'
	},
	{
		id: 'punctuation.doubled-exclamation',
		title: 'More than one exclamation mark',
		invalid: '[Verse]\nTurn it up!!',
		valid: '[Verse]\nTurn it up!',
		// A run with no word in front of it can be a name.
		ambiguous: '[Verse]\nWe saw !!! last night'
	},
	{
		id: 'punctuation.dropped-word-dash',
		title: 'The wrong dash for a cut-off word',
		invalid: '[Verse]\nA word—, then silence',
		valid: '[Verse]\nA word—then silence',
		ambiguous: '[Verse]\nA well--being note'
	},
	{
		id: 'punctuation.parenthesis-spacing',
		title: 'A parenthesis with no space beside it',
		invalid: '[Verse]\nHold me close(Yeah)',
		valid: '[Verse]\nHold me close (Yeah)',
		// A stray mark beside a letter is likely a typo for its other half, so it
		// belongs to `syntax.unbalanced-parentheses` and this rule stays quiet.
		ambiguous: '[Verse]\nHold me close(Yeah'
	},
	{
		id: 'line.prose-density',
		title: 'A line that reads like prose',
		invalid:
			'[Verse]\nI walked into the room, and everyone was talking; the lights were fading, while another story started and nobody stopped to breathe before the ending arrived.',
		valid: '[Verse]\nA short lyric line',
		ambiguous:
			'[Verse]\nOne two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twentyone twentytwo twentythree twentyfour'
	},
	{
		id: 'numbers.spell-out',
		title: 'A digit where the word is sung',
		invalid: '[Verse]\nI need 5 reasons',
		valid: '[Verse]\nI need five reasons',
		ambiguous: '[Verse]\nMeet at 5:30 with $5'
	},
	{
		id: 'numbers.decade-apostrophe',
		title: 'An apostrophe on the wrong side of a decade',
		invalid: "[Verse]\nBack in the 90's we had it all",
		valid: "[Verse]\nParty like it's the '90s",
		// `45's` is somebody's records or somebody's jersey, so the possessive is
		// as likely as the plural, so a non-decade number is left alone.
		ambiguous: "[Verse]\nSpinning 45's all night"
	}
];
