import { describe, expect, it } from 'vitest';
import { parseDocument } from '#lib/core/parser.js';
import type { RuleContext } from '#lib/core/types.js';
import { profileSourceRegistry } from '#lib/profiles/sources.js';
import { sourceRegistry } from './data/sources.js';
import { runRules } from './engine.js';
import { performerRecords } from './rule-test-utils.js';

/**
 * Invented lyrics that follow the reviewed guidelines, and so must draw no
 * finding at all. A false alarm costs more trust than a missed mistake, so a
 * pattern that was ever flagged wrongly belongs here as a made-up line.
 */
const correctLyrics: readonly {
	name: string;
	language: string;
	performers?: string[];
	text: string;
}[] = [
	{
		name: 'an English pop song',
		language: 'en',
		text: `[Intro]
*car door slams* Here we go again
Ooh, ooh

[Verse 1]
You're the cause of every light I leave on
What is mine is yours and what is gone is gone
Were it not for you, I'd never call it home
Do it again, do it your way
Can I come in? The porch is made of stone
She said, "Leave the kettle on"

[Pre-Chorus]
Do you remember when we used to run
Barefoot to the edge of the U.S.?
It was 9 a.m.

[Chorus]
Hold the paper boat above the rain ('Cause I know)
Hold it like the native birds hold the plain
Hold it for a good cause, hold it all the same
Hold it for a righteous cause I would not trade

[Verse 2]
Nadia, Omar, Priya, Ingrid
Marble, Marble, Marble, Marble
All those clichés about the choppers and the sea
Trina drives a Comet 5 back from D.C.
Back when the '90s cost 200 BC

[Outro]
Should you leave, I'll keep the kettle on
Should you leave, I'll be the kettle's song`
	},
	{
		name: 'an American rap song with two voices',
		language: 'en-US',
		performers: ['Avery', 'Blair'],
		text: `[Verse 1: Avery]
Pull up with the nine mm in the glovebox, I'm done with it
Got three phones ringin', I ain't talkin' to none of 'em (Brr, brr)
I was up 24/7 with a 5-0 on the corner
Paid $5 for the coffee, left at 6 o'clock sharp
Y'all been sayin' that since '08, look at y'all now

[Chorus: Avery, <i>Blair</i> & <b>Avery & Blair</b>]
Run it up, run it up (<i>Run it up</i>)
<i>'Til the lights come on, we tryna run it up</i>
<b>'Cause we never slept, I'ma run it up</b>

[Verse 2: Blair]
I told her, "Don't call me **** in the morning"
Woah, I kept the [?] in the drawer
Okay, I never learned how to count it`
	},
	{
		name: 'a Norwegian song',
		language: 'no',
		text: `[Vers 1]
Hun sa «kom hit» og lukka døra bak seg
Ei jente fra Bodø med en koffert full av regn
Klokka var fem over halv sju
Og jeg har aldri sett så mye hav

[Refreng]
Vi går hjem, vi går hjem
Gjennom gatene som ikke sover
Vi går hjem

[Vers 2]
Han ropte «vent på meg
Jeg har glemt nøklene igjen»
Og du lo så hele blokka våkna

[Bro]
La det regne, la det regne på oss nå`
	},
	{
		name: 'a Swedish song',
		language: 'sv',
		text: `[Vers 1]
Imma på rutan och en buss som aldrig kom
Ey, vänta på mig vid torget
Du sa «ses vi i morgon»

[Refräng]
Vi dansar genom hela natten
Tills gatlyktorna har slocknat

[Vers 2]
Jag skrev ditt namn på en biljett
Och glömde den i jackan`
	},
	{
		name: 'a Danish song',
		language: 'da',
		text: `[Vers 1]
Jeg cyklede hjem langs havnen i går
Og du sagde «bliv lidt endnu»
Der var ingen der spurgte hvorfor

[Omkvæd]
Vi er vågne når byen sover
Vi er vågne hele natten

[Vers 2]
Min nabo spiller klaver klokken tre
Og jeg kender hver en tone`
	},
	{
		name: 'a German rap song',
		language: 'de',
		text: `[Part 1]
Ey, ich steh' seit gestern an der Haltestelle
Sie sagt: „Komm rein, der Kaffee wird schon kalt“
Mama, Papa, Oma, Opa, alle warten
Ei, ei, ei, was für ein Tag

[Hook]
Wir fahren durch die Nacht und keiner fragt
Wir fahren, bis der Tank am Morgen leer ist

[Part 2]
Alte Fotos, neue Schuhe, kein Bereuen
Und das Fenster steht die ganze Woche offen`
	},
	{
		name: 'a Spanish reggaeton song',
		language: 'es',
		text: `[Verso 1]
Ey, dime qué hacemos esta noche, ey
Lima, Bogotá, Quito, Caracas
La vi bailando sola en el balcón

[Coro]
Ay, qué bonito cuando llueve
Y nadie quiere irse todavía

[Verso 2]
Guardé tu carta en el cajón del medio
Por si algún día vuelves a leerla`
	},
	{
		name: 'a French song',
		language: 'fr',
		text: `[Couplet 1]
On va choper le dernier métro à cause de toi
Elle est naïve et la lune aussi
Une bougie sur la table, ça bouge un peu

[Refrain]
Reste encore, il est à peine minuit
Reste encore, la ville est à nous

[Couplet 2]
J'ai laissé ton manteau sur la chaise
Et la radio jouait pour personne`
	},
	{
		name: 'a Brazilian song',
		language: 'pt',
		text: `[Verso 1]
Ei, menina, vem ver o mar comigo
Eu sei que é clichê falar de saudade
Mas a rua ficou vazia sem você

[Refrão]
Fica mais um pouco, deixa a chuva passar
Fica mais um pouco, a noite é nossa

[Verso 2]
Guardei o seu chapéu atrás da porta
E o samba continuou até de manhã`
	},
	{
		name: 'an Italian song',
		language: 'it',
		text: `[Strofa 1]
Non so cos'è, ma questa notte brilla
Ho lasciato le chiavi sotto il vaso
E tu ridevi piano sulle scale

[Ritornello]
Resta qui, che domani è lontano
Resta qui, che la strada è di tutti

[Strofa 2]
Il treno delle otto non è mai arrivato
E noi abbiamo cantato lo stesso`
	},
	{
		name: 'a Japanese song',
		language: 'ja',
		text: `[Verse 1]
窓を開けて朝の風を待っている
こんにちはと言えないまま
少しずつ街が目を覚ます

[Chorus]
走れ 走れ 海が見えるまで
君の声が聞こえるまで

[Verse 2]
古い切符をポケットに入れて
誰もいない駅で笑った`
	},
	{
		name: 'a Korean song',
		language: 'ko',
		text: `[Verse 1]
창문을 열면 아침이 들어와
왠지 오늘은 네가 올 것 같아
며칠째 비가 내리지 않아

[Chorus]
달려가 바다가 보일 때까지 (Yeah)
너의 목소리가 들릴 때까지

[Verse 2]
낡은 기차표를 주머니에 넣고
아무도 없는 역에서 웃었어`
	}
];

function flagged(text: string, context: Partial<RuleContext> & { language: string }): string[] {
	return runRules(parseDocument(text), {
		performers: [],
		sources: sourceRegistry,
		ruleSetVersion: 'correct-lyrics',
		revision: 1,
		...context
	}).map((finding) => `${finding.ruleId}: ${text.slice(finding.from, finding.to)}`);
}

describe('lyrics that already follow the guidelines', () => {
	it.each(correctLyrics)('$name draws no Genius finding', ({ language, performers, text }) => {
		expect(flagged(text, { language, performers: performerRecords(performers ?? []) })).toEqual([]);
	});

	// The lines the Musixmatch main page and French article print as correct,
	// reworded. Quantities above ten and closing ellipses are left out: those
	// checks ask the transcriber to confirm a meaning on purpose.
	it.each([
		['en', 'She told me, "Take the longer road"'],
		['en', '(Keep the lantern burning)'],
		['en', 'Where did it go? (Into the river)'],
		['en', 'Moved the piano to Oslo (Oslo)'],
		['en', 'We talked from 9 a.m. to 9:45 p.m.'],
		['en', 'The clock said 4:32'],
		['en', "Eleven o'clock and nobody home"],
		['en', 'Call me at 0900123450'],
		['en', 'MKR, MKR, MKR'],
		['en', 'Lima, Bogotá, Quito, Caracas'],
		['es', 'Me dijo: "Vuelve pronto"'],
		['no', 'Hun sa, "Kom hjem"'],
		['fr', 'Que veux-tu dire?']
	])('a correct Musixmatch line in %s draws no finding: %s', (language, text) => {
		expect(
			flagged(text, { language, profile: 'musixmatch', sources: profileSourceRegistry })
		).toEqual([]);
	});
});
