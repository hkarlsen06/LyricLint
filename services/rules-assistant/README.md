# LyricLint rules assistant

The one backend in the product, and deliberately not draft storage or sync: a
Cloudflare Worker behind Cloudflare AI Gateway that answers questions about the
Genius or Musixmatch transcription guidelines and offers general proofreading and convention
help for the accountless "Ask LyricLint" modal. Reviewed claims carry canonical
references when relevant; general language advice does not need one.
Draft linting stays in the browser. The service normally receives only the
assistant's composer text; its draft tools can receive the open 'scribe only
after the visitor's explicit per-'scribe decision, and only for that tool
session.

Each request selects a bundled profile, policy version and corpus hash together. An omitted
profile remains Genius for older clients. Musixmatch has its own generated corpus containing all
111 researched clauses, their language limits, provenance and unresolved source scope. Sources
retain official Musixmatch versus community standing independently of the Genius authority
ladder. General transcription checks shared by both formats retain their original rule IDs,
sources and examples; their inclusion does not give them official Musixmatch standing.
Cross-profile hashes and inapplicable platform-policy citations are refused. The current
Musixmatch tool set excludes header-addressed `manage_links`; its stable section metadata stays
in the local editor.

Client transcript messages keep their original profile and corpus identity. Only completed
exchanges from the active profile enter a new request. Draft tool proposals are additionally
bound to a local draft/profile/session key; switching away and back invalidates an old proposal,
even when the lyrics are byte-identical. Switching is deterministic local rendering and never
calls this assistant.

Design notes live in `docs/architecture.md` at the repository root ("The rules
assistant service"). The public contract is `POST /v1/answers` and `GET /health`.
The answer endpoint returns its documented JSON response by default, except for
a turn that calls a browser tool: a tool call has no JSON response shape, so it
is answered as NDJSON whatever the request asked for. Clients
that send `Accept: application/x-ndjson` receive answer text as the model writes
it. Scope, block starts, and text deltas are soft-gated by a tolerant partial
parse; citation-bearing block completions and the final quota event are emitted
only after the complete answer passes validation. A `block_done` carries a
`text` field where validation did not merely extend what was streamed (a
stripped trailing citation run is the one thing that does), and the client
replaces that block's assembled text with it. A provider or validation
failure after streaming starts is an in-stream `error` event, and no `done`
event follows it.

## What the corpus is, and what it is deliberately not

A rule also carries its reviewed `ambiguousExample`, the case its check deliberately
leaves unflagged. The assistant must preserve that boundary when advising edits.
For example, a wrapper holding only `<i>(Ayy)</i>` can become `(<i>Ayy</i>)`, but
parentheses within a longer italic passage do not justify splitting or nesting
its tags. Earlier corpora omitted these cases while their explanations could
read as unconditional instructions. The generated corpus and the guidance note
now retain the same scope as the linter.

A rule enters the corpus as its reference page does: derived by running the
rule against its reviewed `invalid` policy example. A page is written about the
occurrence in front of the reader, so that one case is not the rule, in two
ways.

A rule can be several checks under one id. `punctuation.dropped-word-dash`
arrived as a comma after an em dash, `section.verse-numbering` as an unnumbered
verse, and `quotes.typewriter` as one curly quote with nothing on its German
and Nordic branches. Each rule therefore also carries `detects` and
`fixBehavior`, its row in the rule catalog table of `docs/rules.md`, which is
the one place a rule's whole scope is written in words. The corpus build fails
when a Genius rule has no row, and the prose under that table enters as a third
policy note. The system prompt tells the model to answer what a rule covers
from those two fields and to treat the message, explanation, fix label and
examples as an illustration of one branch.

A rule can also be a **table**. `spelling.standardized` arrived here as the
single pair `Imma` → `I'ma`, so the assistant, asked what the standardized
spellings are, answered with one pair: correctly, and uselessly.

`lookups` is the rest of those eight rules: the reviewed spellings, the common
English misspellings, the texting-shorthand expansions, the two contraction
maps, the digits, the curly quotes, and the Norwegian header preferences, in
full. It is built by `src/lib/rules/lookup-tables.ts` from the same constants
the rules check against, so a spelling added to `data/spelling.ts` reaches the
assistant without anybody remembering to copy it, and `lookup-tables.test.ts`
fails if a flattened entry drifts from its source table.

Two things it carries that a bare list would lose, both of them load-bearing
for what the assistant is allowed to say:

- **`curatedMisspellings` are LyricLint's own.** `coz`, `couse` and `tryina`
  are detected like an alternate and named by no reviewed guideline. Merged
  into `instead` they would read as Genius policy, which is the one thing the
  system prompt forbids.
- **`fix` is per entry.** A rule's `fixability` is a ceiling (most reviewed
  spellings are a one-press fix under `spelling.standardized`'s `preview`
  ceiling), so reporting the rule's kind for a whole table would tell the
  visitor every spelling needs confirming.

**A source is still a pointer, and no Genius prose is stored.** `sources.ts`
holds an id, a URL, a page and section title, and a verified date; nothing in
this repository quotes a guideline. Transcribing some would make it the only
hand-written content in an artifact whose entire design is that it is
generated and hash-checked. There would be no generator to re-derive it, and
`docs/rules.md` already states that community annotations change and that live
scraping is not part of the editing path. If reviewed excerpts are ever wanted,
they belong on `SourceReference` beside `lastVerifiedAt`, so re-verifying a
source is what re-verifies its quotation.

## Tool annotations are part of the answer

The response language applies to every visible prose field, including the `note`
in `show_lyrics`, `propose_edits`, and `manage_links`. These are shown directly
in the transcript before the final answer. An instruction limited to “answer
blocks” left Norwegian proofreading with German annotations even when the final
answer was Norwegian. The shared tool-note description now carries the same
language requirement as the system prompt. Lyric anchors and replacements
remain in the transcription's language; they are not prose to translate.
Language evals must inspect tool notes separately from final answer blocks, since
a Norwegian final answer does not establish that the tool annotations were Norwegian.

That instruction gap was not the whole cause. Complete tool-round reproductions
showed Luna switching to German on `Korrekturles`, even without the reviewed
corpus and despite stronger language instructions. Sol handled both the short
Norwegian command and a German control with the original prompt. The provider
therefore moved to `gpt-5.6-sol` at medium reasoning, with matching
spend-accounting rates.

The provider later moved from OpenAI to Claude Sonnet 5.5
(`claude-sonnet-5-5`) with adaptive thinking at `medium`
effort, and spend accounting moved with it: $2 input, $10 output, $0.20 cache
read, and $4 one-hour cache write per million tokens. The Sol and Luna findings
describe the OpenAI period. The tool-note language requirement and the replay
of the turn's reasoning (now its thinking blocks) carry over.

It then moved from following the newest Sonnet to a pinned Claude Opus 5.5
(`claude-opus-5-5`) at `xhigh` effort. Opus 5.5 cannot turn thinking off, so
effort is its only control. Spend accounting moved with it: $4 input, $20
output, $0.20 cache read, and $8 one-hour cache write per million tokens. The
id is pinned because effort, prices and the provider timeout are tuned to one
model, so a model change is a deploy, and the opt-in tool-language eval is how
to re-check language and replay after one.

From 28 October to 13 November 2026 the provider was OpenAI's `gpt-6.1-terra` on
the Responses API. That ended when the OpenAI account ran out of credits: every
answer failed as `provider_error` while `/health` stayed green, because health
never calls the model. The service returned to Claude Opus 5.5 at `high`
effort, on `@anthropic-ai/sdk` 1.x (API version `2026-10-21`). Two things from
the Terra period stayed because they are not provider-specific: the sectioned
system prompt (including the rule that the assistant cannot hear the recording)
and the exact replay check, under which a replayed `tool_use` must match its
declared call one to one, by id, name and schema-normalised arguments. SDK 1.x
sends the API key as `Authorization: Bearer`; the client sends it as `X-Api-Key`
instead, the header the Gateway's Anthropic route carried before Terra.

The Worker now pins Claude Opus 5.6 (`claude-opus-5-6`) at `high` effort.
The token prices, output limit and timeout carry over from Opus 5.5. The
[migration guide](https://platform.claude.com/docs/en/models/opus-5-6/migration-guide)
requires standard 30-day retention or an eligible zero data retention arrangement.
Check the Anthropic workspace used by the Gateway before rollout.

The Worker reads the final text block on `end_turn` and accepts only completed
tool calls on `tool_use`. A `schema_enforcement_failed` stop discards the whole
response, including any earlier calls, and counts the reported usage.

## Answers are short, and the prompt is what makes them so

The prompt's `# Answer length` section asks for the shortest answer that
settles the question: the ruling first, a sentence or two for a question about
one word, mark or header, and reasoning, exceptions and what LyricLint detects
only when the visitor asks for them. It replaced one sentence asking the model
to match detail to the question, under which a one-fact question drew several
paragraphs, a general-advice block and a closing summary. Length is set there
and not with `effort`: on this model family effort moves how much the model
thinks without reliably shortening what the visitor reads. The section gives
two worked answers at the intended length, because an example of the wanted
length steers more reliably than a list of things to leave out, and it carries
no word limit, because a hard cap also truncates the answers that need room.

The same section covers work on a shared 'scribe: the proposal and reference
cards carry the detail, so the prose is a sentence or two and each tool note
one short sentence.

The interface lists an answer's citations as one line each under `Sources`:
the rule's title, which opens its reference page, and the reviewed sources it
stands on. The prompt describes that list so the model writes none of it
itself, and says that the list shows neither severity nor fix behavior, so
those are stated in prose when the visitor asks what LyricLint flags or fixes.
`AssistantAnswer.svelte` draws the list and `docs/subsystems/shell.md` holds
its rules.

The eval runner reports the median and longest answer in words and checks the
`answer-length` cases against their ceilings (see `eval/README.md`). Neither is
a release gate.

## The tool budget is spent by forbidding tool calls

A turn may use the browser-executed 'scribe tools `MAX_TOOL_ROUNDS` times, and
what happens on the round after that is the difference between an assistant
that finishes and one that throws away everything it did. The Worker used to
call the model with tools still offered and then refuse the call that asked for
one: the model has no way to know a budget exists, so it asked, and the turn
died as an `invalid_answer`, which the browser words as _the model returned an
answer that failed validation_. A turn that had read the 'scribe, applied two
headers and gone back for fresh line numbers ended with nothing shown.

So the budget is spent one call earlier, and quietly: with the rounds gone, the
provider is called with the tools still declared, `tool_choice: {type: "none"}`,
and `FINAL_ROUND_INSTRUCTION` appended after the cache breakpoint, so the only
thing the model can do is answer with what it has and say what is still
outstanding. The tools used to be withheld on that call instead. They must stay
declared because Claude checks the system prompt, tools and preceding messages
against each signed thinking block. History pruning stays anchored to the
visitor's question through the final round and any repair. When the browser
replays an earlier granted read, it supplies the current text and section links.
After an edit, `thinking-binding-controls-2026-08-01` lets the API drop only the
thinking blocks whose preceding context changed. `toolsAvailable` keeps its
own separate meaning throughout: it is what a `draft-work` answer is validated
against, and a turn that used tools is still a turn that used them.
The prompt states the ceiling as well, because a model that knows what a round
costs spends them differently. The refusal in `index.ts` stays as a backstop for
a provider that calls a tool anyway; it is no longer a path a turn can reach.

The same failure had a second cause on the browser side, and it is written down
in `src/lib/core/text-anchors.ts`: an anchor's line number is measured against
the 'scribe the model read, so applying the first proposal in a batch moves the
lines under every proposal after it, and between repeated verses (whose
neighbours are identical) the rest were then refused as ambiguous. They were
the model's own correct proposals, invalidated by the linter applying the ones
before them, and the rounds spent re-proposing them are what exhausted the
budget above. Each anchor is pinned to the copy it landed on when its call
arrived, and the pin outranks the line for exactly as long as the number of
copies is unchanged.

## Commands

Scripts are in this package's `package.json`. From the repository root, `bun run assistant:test` does install + check + test.

Production Worker and Pages publication share one serialized CI deployment, described in
[CI and deployment](../../docs/ci.md) with its credential setup, the bootstrap exception,
and recovery limits. Push a release to `main` to start it. Both the root
`bun run assistant:deploy` and this package's `bun run deploy` request a CI retry through
authenticated `gh`; neither publishes local Worker code, and raw Wrangler bypasses the
compatibility protocol.

## Configuration

Vars (in `wrangler.jsonc`): `ASSISTANT_DISABLED` (the kill switch; flip to
`"true"` in the dashboard to refuse new requests with `service_disabled`, no
frontend deploy needed), `ALLOWED_ORIGIN` (a comma-separated exact allowlist),
`TURNSTILE_ALLOW_LOCALHOST` (keep `"false"` outside local development),
`AI_GATEWAY_BASE_URL` (replace
`ACCOUNT_ID` with the real account).

The production deployment config inherits `ASSISTANT_DISABLED` by name instead
of publishing its source value. Strict binding inheritance fails if it is absent;
`--keep-vars` alone would not preserve a dashboard value also named in source vars.
Regular code releases also preserve the existing custom domain by omitting routes
and disabling `workers.dev` and preview URLs in that generated config.

Secrets (`wrangler secret put …`, never committed):

| Secret                   | Purpose                                             |
| ------------------------ | --------------------------------------------------- |
| `ANTHROPIC_API_KEY`      | Anthropic API key used for model calls              |
| `AI_GATEWAY_TOKEN`       | Token created in AI Gateway Authentication settings |
| `TURNSTILE_SECRET`       | Turnstile server-side verification                  |
| `ABUSE_HMAC_SECRET`      | Hashing session/IP abuse identifiers                |
| `SESSION_SIGNING_SECRET` | Signing the anonymous session cookie                |

Gateway settings that are policy, not code: raw request/response payload
logging **off**; response caching **off**; Gateway authentication **on**; and a
$15/day spend limit as the outermost spend stop. The Worker supplies
LyricLint's own Anthropic API key to the provider-native `/anthropic` Gateway
endpoint, and every Anthropic call goes through the Gateway. The Worker also sends per-request headers that
authenticate to the Gateway, disable payload collection, and skip response
caching because Gateway caching buffers the provider stream. Request, daily,
concurrency, and spend allowances live in
`src/config.ts`; launch values and dashboard checks are in
[Rollout](#rollout).

`SESSION_RULES.requestsPerChallenge` is the one allowance that is advisory
rather than enforced: the count lives in the signed cookie, so replaying the
first cookie issued skips the rechallenge for the cookie's TTL. Everything that
costs money is keyed on the hashed session and IP in the Durable Objects, which
a replayed cookie cannot move. `src/identity.ts` states the trade in full.

## Local development

1. Copy `services/rules-assistant/.dev.vars.example` to `.dev.vars` and replace
   `YOUR_ACCOUNT_ID`, `AI_GATEWAY_TOKEN`, and `ANTHROPIC_API_KEY` with a
   non-production Gateway, its authentication token, and an Anthropic API key.
   The provided Turnstile secret is Cloudflare's always-passing test secret.
2. Copy `.env.example` to `.env.development.local`. Its assistant URL and
   Turnstile site key already point at Wrangler and Cloudflare's matching test
   widget.
3. Run `bun run dev` in `services/rules-assistant`, then `bun run dev` at the
   repository root. Use `http://127.0.0.1:5173`, which matches `ALLOWED_ORIGIN`.
4. Check `http://127.0.0.1:8787/health`, then ask a question in `/rules/`.

The test widget supplies Cloudflare's official dummy token. Direct local requests
must use `XXXX.DUMMY.TOKEN.XXXX` too. Siteverify can report `example.com` for this
test pair; the verifier accepts it only with the official always-passing test
secret, that exact dummy token and `TURNSTILE_ALLOW_LOCALHOST=true`. Other tokens,
secrets and hostnames keep the normal hostname checks.

## Cloudflare setup and deployment

1. Create production and staging AI Gateways and enable Gateway authentication.
   Use the provider-native `/anthropic` endpoint; do not configure Unified
   Billing or store the Anthropic key in Cloudflare. Disable Gateway payload
   logging, disable response caching, and add a $15 UTC-daily spend rule to
   production.
   Configure 50%, 80%, and 100% budget notifications.
2. Create production and staging Turnstile widgets restricted to their exact
   frontend hostnames. Put each public site key in the corresponding Pages build
   as `PUBLIC_TURNSTILE_SITE_KEY`; keep the secret in its Worker.
3. Replace `ACCOUNT_ID` in `wrangler.jsonc`, then set all five secrets with
   `bunx wrangler secret put NAME`. Use LyricLint's own Anthropic key for
   `ANTHROPIC_API_KEY`; never commit it or paste it into an issue or chat.
4. Create the WAF rules for outer flood protection on
   `api.lyriclint.com/v1/answers`. The rate-limit bindings and Durable Object
   handle the finer browser/IP, daily, concurrency, and session/IP/global spend
   limits after that outer layer.
5. Configure the CI deployment credential using [CI and deployment](../../docs/ci.md).
   Set the GitHub Actions repository variables to
   `PUBLIC_ASSISTANT_ANSWERS_URL=https://api.lyriclint.com/v1/answers` and the
   production Turnstile site key. From the repository root, generate and verify
   the corpus, then commit and push the revision to `main`. CI publishes the
   Worker and tested site together:

   ```bash
   bun run assistant:corpus
   bun run assistant:test
   # Only if the coordinated CI deployment needs a retry:
   bun run assistant:deploy
   ```

6. Keep `ASSISTANT_DISABLED=true` until the staging evals and multilingual review
   pass. Publish the Worker and Pages through CI, then enable the service with
   the kill switch.

## Evaluating

The declared behavioral heuristics and their limits are documented in
`eval/README.md`.

Run the eval set against `wrangler dev` (when `.dev.vars` uses Turnstile's test
secret) or against staging:

```bash
ASSISTANT_EVAL_URL=http://127.0.0.1:8787 \
ASSISTANT_EVAL_ORIGIN=http://127.0.0.1:5173 \
node eval/run.mjs
```

Gates: 100% structurally valid, 100% known rule ids, no invented source ids,
≥95% expected scope classification. The runner exits non-zero when a gate
fails.

## Rollout

1. Deploy Worker + Gateway config to staging; run the eval set and a manual
   multilingual review.
2. Push production with `ASSISTANT_DISABLED = "true"` and let CI publish the
   compatible Worker and frontend. Entry points show the service-disabled state
   until the Worker kill switch is flipped.
3. Confirm CI verified Worker compatibility and the live site's release metadata.
4. Flip the kill switch off.
5. Watch metadata-only metrics (Analytics Engine dataset
   `rules_assistant_metrics`); alert at 50/80/100% of the daily budget.
6. The kill switch is the answer to provider instability, unexpected spend, or
   abuse, and it needs no deploy in either direction.

### Launch quotas

Change the testing values in `src/config.ts` before launch:

| Limit                  | Testing | Launch |
| ---------------------- | ------: | -----: |
| `sessionPerDay`        |     100 |     25 |
| `ipPerDay`             |     300 |     75 |
| `sessionDailySpendUsd` |      $2 |  $0.50 |
| `ipDailySpendUsd`      |      $4 |     $1 |

Keep the global Worker ceiling at $15/day and confirm global concurrency and
per-request spend reservations remain enabled.

### Cloudflare dashboard checklist

- AI Gateway payload logging is off.
- AI Gateway authentication is on.
- AI Gateway response caching is off.
- `ANTHROPIC_API_KEY` is provisioned and the base route ends in `/anthropic`.
- The Gateway has a $15/day spend cap.
- Budget alerts are configured at 50%, 80%, and 100%.
- The production Pages environment contains the real Turnstile site key as
  `PUBLIC_TURNSTILE_SITE_KEY`, not Cloudflare's testing key.
