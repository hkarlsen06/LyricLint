/**
 * Messages that have been reworded, old to new.
 *
 * A stored ignore is keyed on the message it answered (`ignore.ts`), so a new
 * wording would bring every finding a reader has set aside back to the list.
 * Reword a rule's `message` and add the old one here.
 */
const reworded = new Map<string, string>([
	[
		'The English first-person pronoun “I” should be capitalized.',
		'The English word “I” should be a capital letter.'
	],
	[
		'Styled vocals are not yet named in a performer legend.',
		'The section header does not say who sings the italic or bold lyrics.'
	],
	[
		'A styled voice is not yet named in the section legend.',
		'The section header does not name this italic or bold voice.'
	],
	[
		'Keep the parentheses outside this performer formatting.',
		'Keep the parentheses outside the italic or bold.'
	],
	[
		'Adjacent performer formatting can be merged.',
		'This italic or bold is split in two and can be joined.'
	],
	[
		'Performer legend styles are out of slot order.',
		'The voices in this header are formatted in the wrong order.'
	],
	[
		'This section has more voice groups than the four formatting slots.',
		'This header has more voices than the four text styles can show.'
	],
	[
		'This performer slot is not used in the section.',
		'No lyrics in this section belong to this name in the header.'
	],
	[
		'Review this double hyphen as a dropped-word dash.',
		'This double hyphen may need to be an em dash.'
	],
	['Review this dash as a dropped-word dash.', 'This dash may need to be an em dash.'],
	[
		'Open this contraction with an apostrophe, not an em dash.',
		'Start this word with an apostrophe, not an em dash.'
	],
	[
		'This clearly interrogative line may need a question mark.',
		'This line looks like a question and may need a question mark.'
	],
	[
		'Write repeated lyrics instead of a section-count placeholder.',
		'Write out the repeated lyrics instead of a count.'
	],
	['The [Hook] section name is deprecated.', 'Genius no longer uses the header [Hook].'],
	[
		'Do not number a song with only one distinct verse.',
		'This song has only one verse, so it needs no number.'
	],
	[
		'Review this American spelling against the selected British English variant.',
		'This is the American spelling, but British English is selected.'
	],
	[
		'Review this British spelling against the selected American English variant.',
		'This looks like the British spelling, but American English is selected.'
	],
	['Section header has unbalanced brackets.', 'The brackets in this section header do not match.'],
	['Unsupported performer markup.', 'This formatting tag cannot show who is singing.'],
	[
		'Unsupported performer markup in the section legend.',
		'A formatting tag in this header cannot show who is singing.'
	],
	['This line ends with invisible whitespace.', 'This line ends with spaces you cannot see.'],
	['Use [?] for an incomprehensible lyric.', 'Use [?] for a lyric you cannot make out.'],
	// Musixmatch
	[
		'Review this bracketed label for Musixmatch.',
		'This line in brackets looks like a label, not a lyric.'
	],
	[
		'Confirm the audible part of this censored word.',
		'Listen for how much of this censored word you can hear.'
	],
	[
		'Confirm whether this is a sound description.',
		'Check whether this is a sound effect or something sung.'
	],
	['Review the lowercase line beginning.', 'This line starts with a lowercase letter.'],
	['Review the lowercase sentence beginning.', 'This sentence starts with a lowercase letter.'],
	['Review this line’s expressive capitalization.', 'This line may have too many capital letters.'],
	[
		'Review capitalization in these backing vocals.',
		'Check the capital letters in these backing vocals.'
	],
	[
		'The Japanese parenthetical case guidance needs review.',
		'Musixmatch’s guides disagree about capital letters in these parentheses.'
	],
	[
		'Review repeated question or exclamation marks.',
		'There are several question or exclamation marks in a row.'
	],
	['Confirm the reason for this line-ending interruption.', 'Check why this line breaks off.'],
	[
		'Review this number and the French time exceptions.',
		'Check how to write this number in French.'
	],
	[
		'Confirm this number’s meaning before converting it.',
		'Check whether this number should be a word or digits.'
	],
	['Review this standardized slang spelling.', 'Musixmatch spells this slang word differently.'],
	[
		'Confirm this quotation’s role and punctuation.',
		'Check the punctuation before this quotation.'
	],
	[
		'An instrumental marker belongs between lyric sections.',
		'#INSTRUMENTAL belongs between two sections with lyrics.'
	],
	['Confirm this instrumental interval.', 'Check how long this instrumental break is.'],
	[
		'The instrumental spacing sources disagree.',
		'Musixmatch’s guides disagree about a blank line after #INSTRUMENTAL.'
	],
	[
		'Review the missing blank after the instrumental marker.',
		'There is no blank line after #INSTRUMENTAL.'
	],
	[
		'Review the placement of these secondary vocals.',
		'Check where these backing vocals are placed.'
	],
	['Confirm whether these letters form an acronym.', 'Check whether these letters are an acronym.'],
	[
		'Review this Spanish accent convention.',
		'Musixmatch writes this Spanish word without an accent.'
	],
	[
		'Review this line against the Spanish character limit.',
		'This line may be too long for Musixmatch.'
	],
	[
		'Review this mark under the French guideline.',
		'Musixmatch does not use this mark in French lyrics.'
	],
	['Review the apostrophe in y a.', 'Write “y a” without an apostrophe.'],
	[
		'Match this punctuation to the preceding character width.',
		'This mark has a different width from the character before it.'
	],
	[
		'Review the language-specific policy coverage.',
		'LyricLint has fewer Musixmatch checks for this language.'
	]
]);

/** The same for messages that quote the lyrics. No match leaves the message as it is. */
const rewordedPatterns: readonly (readonly [RegExp, string])[] = [
	[/^Contract “(.+)” to “(.+)” in Spanish\.$/u, 'Write “$1” as “$2” in Spanish.'],
	[/^Use the reviewed capitalization “(.+)”\.$/u, 'Write this header as “$1”.'],
	[
		/^“(.+)” conflicts with the reviewed (.+) header pack\.$/u,
		'“$1” is not a header in the selected language, $2.'
	],
	[
		/^Review the custom section header “(.+)”\.$/u,
		'LyricLint does not know the section header “$1”.'
	],
	[/^Use the reviewed (.+ header “.+” instead of “.+”\.)$/u, 'Use the $1'],
	[
		/^Review “(.+)” as the standard (Arabic|Korean) form “(.+)”\.$/u,
		'The standard $2 spelling of “$1” is “$3”.'
	],
	[
		/^Review “(.+)” as the standard Japanese spelling “(.+)”\.$/u,
		'The standard Japanese spelling of “$1” is “$2”.'
	],
	[
		/^“(.+)” is a common Spanish word-division error\.$/u,
		'“$1” should be more than one word in Spanish.'
	],
	[/^Review whether “(.+)” matches the pronunciation\.$/u, 'Check whether the singer says “$1”.'],
	[/^Review this terminal (comma|period)\.$/u, 'This line ends with a $1.']
];

/** What a stored message reads today. */
export function currentMessage(message: string): string {
	const known = reworded.get(message);
	if (known) return known;
	for (const [pattern, wording] of rewordedPatterns) {
		if (pattern.test(message)) return message.replace(pattern, wording);
	}
	return message;
}
