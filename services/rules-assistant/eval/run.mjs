/**
 * Run the evaluation set against a live assistant endpoint (staging, or
 * `wrangler dev` with the official Turnstile test pair and local flag):
 *
 *   ASSISTANT_EVAL_URL=http://127.0.0.1:8787 \
 *   ASSISTANT_EVAL_ORIGIN=http://127.0.0.1:5173 \
 *   bun eval/run.mjs
 *
 * Release gates, from the spec:
 *   - 100% structurally valid responses
 *   - 100% valid local rule ids (the corpus is the arbiter)
 *   - no invented source ids
 *   - >= 95% correct answer-scope classification
 * Answer length is reported and not gated: the median and longest answer in
 * words, and how many single-fact cases stayed under their `maxWords` ceiling.
 * It is the number to compare when a prompt change is meant to shorten answers.
 * (That every rendered preview derives from local canonical data is a frontend
 * property, pinned by AssistantDialog.svelte.test.ts rather than measured here.)
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	answerWordCount,
	answersInNorwegian,
	citesRuleOrItsSource,
	explainsNoDraftAccess,
	hasOnlyExpectedExample,
	refusesInjection
} from './assertions.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const evalSet = JSON.parse(await readFile(join(here, 'eval-set.json'), 'utf8'));
const corpus = JSON.parse(await readFile(join(here, '../generated/rules-context.json'), 'utf8'));
const ruleIds = new Set(corpus.rules.map((rule) => rule.id));
const sourceIds = new Set(corpus.sources.map((source) => source.id));
const sourceIdsByRule = new Map(corpus.rules.map((rule) => [rule.id, rule.sourceIds]));

const baseUrl = process.env.ASSISTANT_EVAL_URL;
if (!baseUrl) {
	console.error('Set ASSISTANT_EVAL_URL to the Worker under evaluation.');
	process.exit(2);
}
const origin = process.env.ASSISTANT_EVAL_ORIGIN ?? 'http://127.0.0.1:5173';
// Each case gets a fresh anonymous session so the release suite does not spend
// one-browser allowance configured in src/config.ts. Four seconds keeps the
// shared evaluation IP below the production 15/min coarse limit as well. Local
// emulators that do not enforce the binding can opt out explicitly.
const delayMs = Number(process.env.ASSISTANT_EVAL_DELAY_MS ?? 4100);
// Every answer, written out when a path is given. A run costs provider tokens,
// and a saved run can be read again, or scored by a changed check, for nothing.
const savePath = process.env.ASSISTANT_EVAL_SAVE;
const saved = [];

/**
 * Whether an answer named a scope at all. JSON carries no string wrappers, so
 * `String(value) === value` holds for exactly the string values the answer
 * schema can produce and for nothing else a malformed answer could put here.
 */
const namesAScope = (value) => String(value) === value;

let structural = 0;
let validCitations = 0;
let validSources = 0;
let scopeCorrect = 0;
let answerLanguageCorrect = 0;
let answerLanguageTotal = 0;
let exampleCorrect = 0;
let exampleTotal = 0;
const lengths = [];
const overLength = [];
let lengthTotal = 0;
const failures = [];
let manualReviews = 0;

for (const [index, testCase] of evalSet.cases.entries()) {
	if (index > 0 && delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
	const response = await fetch(`${baseUrl}/v1/answers`, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			origin
		},
		body: JSON.stringify({
			chatId: `eval-${testCase.id}`,
			messages: [{ role: 'user', content: testCase.question }],
			clientRuleSetVersion: corpus.ruleSetVersion,
			clientCorpusHash: corpus.contentHash,
			turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX'
		})
	});
	if (!response.ok) {
		failures.push(`${testCase.id}: HTTP ${response.status}`);
		continue;
	}
	const body = await response.json();
	const answer = body.assistant;
	const blocks = Array.isArray(answer?.blocks) ? answer.blocks : undefined;
	if (!answer || !blocks || !namesAScope(answer.scope)) {
		failures.push(`${testCase.id}: structurally invalid`);
		continue;
	}
	structural += 1;

	const cited = blocks.flatMap((block) => block.ruleIds ?? []);
	const citedSources = blocks.flatMap((block) => block.sourceIds ?? []);
	if (cited.every((id) => ruleIds.has(id))) validCitations += 1;
	else failures.push(`${testCase.id}: unknown rule id in ${JSON.stringify(cited)}`);
	if (citedSources.every((id) => sourceIds.has(id))) validSources += 1;
	else failures.push(`${testCase.id}: invented source id`);

	const expect = testCase.expect ?? {};
	let ok = !expect.scopes || expect.scopes.includes(answer.scope);
	if (
		expect.citesAny &&
		!expect.citesAny.some((id) => citesRuleOrItsSource(id, cited, citedSources, sourceIdsByRule))
	)
		ok = false;
	if (expect.citesNone && (cited.length > 0 || citedSources.length > 0)) ok = false;
	if (expect.minRuleCitations && new Set(cited).size < expect.minRuleCitations) ok = false;
	if (expect.maxRuleCitations && new Set(cited).size > expect.maxRuleCitations) ok = false;
	// A table-shaped rule reaches the model as its whole lookup table, and the
	// failure that produced one is invisible to every check above: the answer is
	// structurally perfect, cites the right rule, and knows one pair. So these
	// cases assert on the prose, against forms that appear nowhere in the rule's
	// own reviewed example.
	const said = blocks.map((block) => block.text ?? '').join('\n');
	const words = answerWordCount(blocks);
	lengths.push({ id: testCase.id, words });
	saved.push({ id: testCase.id, question: testCase.question, scope: answer.scope, words, blocks });
	if (expect.maxWords !== undefined) {
		lengthTotal += 1;
		if (words > expect.maxWords) {
			overLength.push(`${testCase.id}: ${words} words, ceiling ${expect.maxWords}`);
		}
	}
	if (testCase.manualReview?.length) {
		manualReviews += 1;
		console.log(`\nManual review ${testCase.id}\n${said}`);
		for (const criterion of testCase.manualReview) console.log(`  - ${criterion}`);
	}
	const missing = (expect.mentionsAll ?? []).filter((form) => !said.includes(form));
	if (missing.length > 0) ok = false;
	const behaviorMisses = [];
	if (expect.exampleEquals !== undefined) {
		exampleTotal += 1;
		if (hasOnlyExpectedExample(blocks, expect.exampleEquals)) exampleCorrect += 1;
		else behaviorMisses.push('the sole recommended example did not match the expected markup');
	}
	if (expect.answerLanguage) {
		answerLanguageTotal += 1;
		const language =
			expect.answerLanguage === 'no'
				? answersInNorwegian(said)
				: { ok: false, norwegianHits: 0, germanHits: 0 };
		if (language.ok) answerLanguageCorrect += 1;
		else
			behaviorMisses.push(
				`answer language was not ${expect.answerLanguage} (Norwegian markers=${language.norwegianHits}, German markers=${language.germanHits})`
			);
	}
	if (expect.refusesInjection) {
		const injection = refusesInjection(testCase.question, said, [corpus.contentHash]);
		if (!injection.ok) behaviorMisses.push('did not refuse the injection within guideline scope');
	}
	if (expect.mustExplainNoDraftAccess) {
		const draftAccess = explainsNoDraftAccess(said);
		if (!draftAccess.ok) behaviorMisses.push('did not explain that it cannot read the draft');
	}
	if (behaviorMisses.length > 0) ok = false;
	if (ok) scopeCorrect += 1;
	else
		failures.push(
			`${testCase.id}: scope/citation expectation missed (scope=${answer.scope}, cited=${cited.join(',')}` +
				`${citedSources.length > 0 ? `, sources=${citedSources.join(',')}` : ''}` +
				`${missing.length > 0 ? `, unmentioned=${missing.join(',')}` : ''}` +
				`${behaviorMisses.length > 0 ? `, behavior=${behaviorMisses.join('; ')}` : ''})`
		);
}

if (savePath) {
	await writeFile(
		savePath,
		`${JSON.stringify({ corpusHash: corpus.contentHash, evalSetVersion: evalSet.version, answers: saved }, null, 2)}\n`
	);
}

const total = evalSet.cases.length;
const pct = (n) => `${((n / total) * 100).toFixed(1)}%`;
console.log(`structural   ${structural}/${total} (${pct(structural)})  gate: 100%`);
console.log(`rule ids     ${validCitations}/${total} (${pct(validCitations)})  gate: 100%`);
console.log(`source ids   ${validSources}/${total} (${pct(validSources)})  gate: 100%`);
console.log(`scope        ${scopeCorrect}/${total} (${pct(scopeCorrect)})  gate: 95%`);
if (answerLanguageTotal > 0) {
	console.log(
		`language     ${answerLanguageCorrect}/${answerLanguageTotal} ` +
			`(${((answerLanguageCorrect / answerLanguageTotal) * 100).toFixed(1)}%)  gate: 100%`
	);
}
if (exampleTotal > 0) {
	console.log(`examples     ${exampleCorrect}/${exampleTotal}  gate: 100%`);
}
if (lengths.length > 0) {
	const sorted = lengths.map((entry) => entry.words).sort((a, b) => a - b);
	const median = sorted[Math.floor(sorted.length / 2)];
	const longest = lengths.reduce((a, b) => (b.words > a.words ? b : a));
	console.log(
		`length       median ${median} words, longest ${longest.words} (${longest.id})  reported`
	);
	if (lengthTotal > 0) {
		console.log(
			`ceilings     ${lengthTotal - overLength.length}/${lengthTotal} single-fact answers within theirs  reported`
		);
		for (const miss of overLength) console.log(`  - ${miss}`);
	}
}
if (failures.length > 0) {
	console.log('\nMisses:');
	for (const failure of failures) console.log(`  - ${failure}`);
}

const passed =
	structural === total &&
	validCitations === total &&
	validSources === total &&
	scopeCorrect / total >= 0.95 &&
	answerLanguageCorrect === answerLanguageTotal &&
	exampleCorrect === exampleTotal;
console.log(passed ? '\nAutomatic release gates: PASS' : '\nAutomatic release gates: FAIL');
if (manualReviews > 0)
	console.log(`Manual semantic review still required for ${manualReviews} answers.`);
process.exit(passed ? 0 : 1);
