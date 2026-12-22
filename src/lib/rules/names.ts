// Shared rule names have no dependency on reference-page derivation or its corpora.
/**
 * Index group names, keyed by ID prefix. The lookup throws on a prefix it does
 * not know so a rule family cannot ship with its raw prefix as a heading. Prerendering every page is part of the build, which makes this a build error
 * rather than a runtime one.
 *
 * `ruleName` also falls back to it for an ID with no name of its own, such as a
 * retired check in an old draft's ignored list.
 */
const groupTitles = new Map<string, string>([
	['mxm', 'Musixmatch'],
	['syntax', 'Syntax and markup'],
	['language', 'Language selection'],
	['section', 'Section headers'],
	['performer', 'Performer attribution'],
	['spelling', 'Spelling'],
	['quotes', 'Quotation marks'],
	['contraction', 'Contractions'],
	['grammar', 'Grammar'],
	['symbols', 'Symbols and special characters'],
	['text', 'Text spacing and invisible characters'],
	['unknown', 'Unknown lyrics'],
	['repeat', 'Repeated sections'],
	['sound-effect', 'Sound effects'],
	['censored', 'Censored words'],
	['adlib', 'Ad-libs'],
	['capitalization', 'Capitalization'],
	['punctuation', 'Punctuation'],
	['line', 'Line length'],
	['numbers', 'Numbers']
]);

/**
 * What each check is called, word for word its title in the guide
 * (`RulePolicyCase.title`), so the toast, the ignored list and the guide page
 * share one name. Kept here because the policy cases carry every reviewed
 * example, which the workbench does not load; `reference.test.ts` compares them.
 */
const readableNames = new Map<string, string>([
	// Harper's findings have no guide page.
	['spelling.harper', 'Spelling'],
	['grammar.harper', 'Grammar'],
	['style.harper', 'Wording'],
	['syntax.unbalanced-brackets', 'A header bracket left open'],
	['syntax.unbalanced-parentheses', 'A parenthesis left open in a lyric'],
	['syntax.unsupported-voice-markup', 'A tag that is not italic or bold'],
	['language.selection-mismatch', 'Lyrics not in the selected language'],
	['section.header-missing', 'A section with no header'],
	['section.header-empty', 'Brackets with no song part in them'],
	['section.header-prose', 'A header written as a plain line'],
	['text.invisible-characters', 'Spaces and characters you cannot see'],
	['text.multiple-spaces', 'More than one space between words'],
	['section.header-spacing', 'No blank line above a header'],
	['section.extra-blank-lines', 'More than one blank line between parts'],
	['section.deprecated-hook', '[Hook], which Genius has retired'],
	['section.immediate-repeat-spacing', 'An immediate repeat split in two'],
	['section.unlinked-repeat', 'Repeated parts that are not linked'],
	['section.verse-numbering', 'Section numbers that are missing or wrong'],
	['section.header-language', 'A header from another language'],
	['section.localized-header-preference', 'A header outside Norwegian conventions'],
	['section.header-unrecognized', 'A header LyricLint does not know'],
	['performer.header-required', 'Italic or bold with no names in the header'],
	['performer.style-order', 'Header voices formatted in the wrong order'],
	['performer.redundant-markup', 'Italic or bold split into pieces'],
	['performer.parenthetical-boundary', 'Formatting wrapped around the parentheses'],
	['performer.unused-legend-slot', 'A name in the header with no lyrics'],
	['performer.inline-mismatch', 'An italic or bold voice with no name'],
	['performer.too-many-groups', 'More voices than there are text styles'],
	['performer.line-label-forbidden', 'A performer named on the lyric line'],
	['performer.collective-identifier', 'Both or All standing in for artist names'],
	['spelling.standardized', 'A spelling the guide standardizes'],
	['spelling.language-variant', 'A spelling from the other English'],
	['spelling.texting-shorthand', 'Texting shorthand in a sung line'],
	['quotes.typewriter', 'A quote or apostrophe in the wrong style'],
	['contraction.apostrophe', 'A contraction missing its apostrophe'],
	['grammar.english-pronoun-i', 'A lowercase “i” for the pronoun'],
	['spelling.english-common', 'A common English misspelling'],
	['spelling.norwegian-common', 'A common Norwegian misspelling'],
	['spelling.german-common', 'A common German misspelling'],
	['grammar.spanish-contractions', '“a el” where Spanish wants “al”'],
	['spelling.spanish-common', 'A common Spanish misspelling'],
	['spelling.french-common', 'A common French misspelling'],
	['spelling.arabic-common', 'A non-standard Arabic spelling'],
	['spelling.japanese-common', 'A non-standard Japanese spelling'],
	['spelling.korean-common', 'A non-standard Korean spelling'],
	['symbols.special-characters', 'A symbol standing in for a word'],
	['unknown.marker', 'A different mark where [?] belongs'],
	['unknown.improvised-marker', 'A run of question marks for a lyric'],
	['repeat.placeholder', 'A repeat that is not written out'],
	['sound-effect.asterisks', 'A sound effect not wrapped in stars'],
	['censored.mask', 'A censored word with letters left in'],
	['adlib.parentheses', 'A lowercase ad-lib in parentheses'],
	['adlib.separator', 'Two ad-libs run together'],
	['capitalization.line-start', 'A line starting in lowercase'],
	['capitalization.title-case', 'A line capitalized like a title'],
	['punctuation.line-ending', 'A comma or period at the end of a line'],
	['punctuation.question', 'A question with no question mark'],
	['punctuation.doubled-exclamation', 'More than one exclamation mark'],
	['punctuation.dropped-word-dash', 'The wrong dash for a cut-off word'],
	['punctuation.parenthesis-spacing', 'A parenthesis with no space beside it'],
	['line.prose-density', 'A line that reads like prose'],
	['numbers.spell-out', 'A digit where the word is sung'],
	['numbers.decade-apostrophe', 'An apostrophe on the wrong side of a decade'],
	['mxm.transcription.labels', 'A label in the lyric text'],
	['mxm.transcription.repeat-placeholder', 'A repeat count without the lyrics'],
	['mxm.transcription.censor-mask', 'A censored word hidden by asterisks'],
	['mxm.transcription.sound-description', 'A sound effect or something sung'],
	['mxm.transcription.unknown', 'A word that is not written out yet'],
	['mxm.format.stanza-length', 'More than ten lines in a lyric block'],
	['mxm.format.line-initial', 'A lowercase line beginning'],
	['mxm.format.sentence-case', 'A lowercase sentence beginning'],
	['mxm.format.expressive-case', 'Too many capital letters in a line'],
	['mxm.format.parenthetical-case', 'Capitalized backing vocals'],
	['mxm.punctuation.line-ending', 'A comma or period that ends a line'],
	['mxm.punctuation.repeated-marks', 'Several question or exclamation marks'],
	['mxm.punctuation.interruption', 'A line that breaks off'],
	['mxm.numbers.context', 'A number as a word or as digits'],
	['mxm.spelling.standardized', 'A slang word Musixmatch spells differently'],
	['mxm.punctuation.direct-speech', 'Punctuation before a quotation'],
	['mxm.structure.instrumental', 'An instrumental break to check'],
	['mxm.vocals.spanish-placement', 'Spanish backing-vocal placement'],
	['mxm.spelling.spanish-acronym', 'A possible Spanish acronym'],
	['mxm.spelling.spanish-accents', 'A Spanish accent Musixmatch leaves out'],
	['mxm.format.line-length', 'A long Spanish lyric line'],
	['mxm.punctuation.french-marks', 'A mark Musixmatch leaves out in French'],
	['mxm.punctuation.french-question-space', 'A space before a French question mark'],
	['mxm.spelling.french-elision', 'An apostrophe in the French y a'],
	['mxm.punctuation.japanese-width', 'A Japanese mark in the wrong width'],
	['mxm.policy.language-coverage', 'A language with fewer Musixmatch checks']
]);

export function groupTitle(prefix: string): string {
	const title = groupTitles.get(prefix);
	if (!title) {
		throw new Error(`No reference group title for rule prefix "${prefix}"`);
	}
	return title;
}

/**
 * What a rule is called in front of a reader. `adlib.parentheses` is a
 * developer's handle, so every surface naming a rule to a user (the
 * ignored-rules footer, the ignore and restore announcements) comes through
 * here.
 *
 * The name is the check's guide title rather than the diagnostic message: a
 * message is written about the occurrence in front of the reader (“«definately»
 * is a common English spelling error”), and ignoring an occurrence does not
 * disable its rule. An ID with no name gets its group title and the rest of the
 * ID in words, and an unknown one falls back to itself, because a label is not
 * worth breaking a restore over.
 */
export function ruleName(id: string): string {
	const readable = readableNames.get(id);
	if (readable) return readable;
	const [prefix, ...rest] = id.split('.');
	const detail = rest.join(' ').replaceAll('-', ' ');
	const title = groupTitles.get(prefix);
	if (!title || !detail) return id;
	return `${title}: ${detail}`;
}
