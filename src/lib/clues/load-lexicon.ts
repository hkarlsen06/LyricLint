import lexiconUrl from './lexicon.txt?url';
import { parseLexicon, type Lexicon } from './sounds.js';

let loading: Promise<Lexicon> | undefined;

/** The word list, fetched from this site the first time a card asks and kept after. */
export function loadLexicon(): Promise<Lexicon> {
	loading ??= fetch(lexiconUrl)
		.then((response) => {
			if (!response.ok) throw new Error(`The word list answered ${response.status}.`);
			return response.text();
		})
		.then(parseLexicon)
		.catch((error: unknown) => {
			// A failed load is not the answer for the rest of the session.
			loading = undefined;
			throw error;
		});
	return loading;
}
