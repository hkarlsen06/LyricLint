import lexiconUrl from './lexicon.txt?url';
import { parseLexicon, type Lexicon } from './sounds.js';

/** How long the list may send nothing before it is given up on. A slow one still arrives. */
const patience = 10_000;

let loading: Promise<Lexicon> | undefined;
let stalled = false;

async function fetchList(): Promise<string> {
	const giveUp = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const wait = () => {
		clearTimeout(timer);
		timer = setTimeout(() => {
			stalled = true;
			giveUp.abort(new Error('The word list stopped arriving.'));
		}, patience);
	};
	wait();
	try {
		const response = await fetch(lexiconUrl, {
			signal: giveUp.signal,
			// The browser's cache may still be waiting on the copy that stalled.
			cache: stalled ? 'reload' : 'default'
		});
		if (!response.ok || !response.body)
			throw new Error(`The word list answered ${response.status}.`);
		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let text = '';
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return text + decoder.decode();
			wait();
			text += decoder.decode(value, { stream: true });
		}
	} finally {
		clearTimeout(timer);
	}
}

/** The word list, fetched from this site the first time a card asks and kept after. */
export function loadLexicon(): Promise<Lexicon> {
	loading ??= fetchList()
		.then(parseLexicon)
		.catch((error: unknown) => {
			// A failed load is not the answer for the rest of the session.
			loading = undefined;
			throw error;
		});
	return loading;
}
