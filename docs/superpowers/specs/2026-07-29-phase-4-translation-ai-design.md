# LexiViet Phase 4: Translation and AI insight design

## Purpose

Phase 4 gives a learner an explicit way to turn a captured English entry into
Vietnamese. Two independent enrichment sources are offered: a Google-compatible
translation that needs no credential, and a bring-your-own-key AI request that
returns a Vietnamese translation together with a structured explanation of the
entry in the context it was read in.

Phase 4 is the first phase that makes a network request. Every earlier phase held
the invariant that LexiViet contains no network code at all. That invariant is
replaced here, deliberately and narrowly: one module may call `fetch`, only a
learner click may cause it, and the host must already be granted as an optional
permission.

Local data remains authoritative. Both enrichments are optional annotations on
an entry. Neither replaces the captured English, and neither touches a learner's
own note or tags.

## Scope

- Translate a captured word, phrase, or sentence to Vietnamese through an
  explicit click, using the Google-compatible `translate_a/single` endpoint.
- Request an AI annotation through an explicit click, using a learner-supplied
  API key against one of three registered OpenAI-compatible providers.
- Store each result in its own write-once slot on the entry, with provenance.
- Let a learner clear a slot and request again.
- Request host permission at the moment of first use, from the dashboard.
- Add a Settings tab owning AI provider, model, and credential.
- Show already-filled slots read-only during review.

## Non-goals

- Automatic translation or AI calls of any kind: not at capture, not at review,
  not on a schedule, not on a timer.
- Bulk enrichment. There is no "translate all" and no queue.
- Streaming responses, multi-turn conversation, or follow-up questions.
- Token or cost accounting, spend dashboards, and budget alarms.
- Reverse Vietnamese-to-English generation.
- A native Anthropic Messages API adapter. Claude is reachable through
  OpenRouter in the OpenAI-compatible format at no extra adapter cost.
- A user-supplied provider base URL, and any local-model provider.
- Replacing the Phase 2 imported dictionary. Dictionary lookup stays offline and
  stays the default explanation path.
- Export, backup, and sync, which remain Phase 5 and Phase 6.

## Constraints

- `src/lib/net.ts` is the only module that calls `fetch`. It owns request
  timeout, abort, and the mapping from transport and HTTP outcomes to LexiViet
  error codes. No other module performs I/O against the network.
- `src/lib/entry-store.ts` remains the sole module that accesses
  `chrome.storage.local`. Every slot write, settings write, and credential write
  passes through its serialized `enqueue` tail.
- Only background request handlers initiate a network request or a persisted
  write. The single exception is `chrome.permissions.request()`, described below.
- Source English is never rewritten. `entry.text` remains immutable.
- No enrichment write touches `entry.updatedAt`. `patchEntry` remains its only
  writer, matching the Phase 3 rule.
- A rejected or failed request writes nothing. Validation and slot-occupancy
  checks run before the network call, so a refused request also spends nothing.
- Phase 4 adds no entry to the required `permissions` array. It adds four
  entries to `optional_host_permissions`, all fixed origins, no wildcards.
- Translation and AI output are untrusted text. They are rendered only as
  ordinary React text nodes, exactly as Phase 2 renders imported dictionary
  data. No `dangerouslySetInnerHTML`, no Markdown renderer, no linkification,
  no URL navigation.
- All Phase 4 visible strings are English. Vietnamese localization stays a later
  phase.
- Response parsing and validation are pure functions. Only background-side code
  reads the clock.

## Dependencies

Phase 4 adds no runtime dependency. Both providers are reached with `fetch` and
`JSON.parse`. No provider SDK is installed, so the runtime dependency set stays
`react`, `react-dom`, and `ts-fsrs`.

## Permissions

The required permission array is unchanged:

```
['activeTab', 'contextMenus', 'scripting', 'storage', 'tts']
```

Phase 4 introduces optional host permissions:

```ts
optional_host_permissions: [
  'https://api.deepseek.com/*',
  'https://api.openai.com/*',
  'https://openrouter.ai/*',
  'https://translate.googleapis.com/*',
]
```

Every origin is fixed and enumerable. There is no wildcard pattern and no
runtime-computed origin, because the provider origin always comes from the
registry and never from learner input.

A fetch from the background service worker to a host present in
`host_permissions` is not subject to CORS, so no provider needs to cooperate
with a browser preflight.

### Permission request is the one privileged UI action

`chrome.permissions.request()` requires a user gesture and cannot be called from
a service worker. The dashboard therefore calls it directly, on click, and only
then messages the background to perform the request.

This is a real exception to "UI code owns nothing," and it is recorded here so
it does not read as an oversight. It does not weaken the mutation boundary: a
permission grant is browser state, not persisted learner data, and the dashboard
still cannot write an entry, a slot, or a credential.

If the learner declines the prompt, the dashboard reports
`HOST_PERMISSION_DENIED` and no request is issued.

## Data owned in Phase 4

Both enrichments are optional fields on existing entries, matching the Phase 1
migration model and the Phase 3 treatment of review state. No stored entry is
rewritten when Phase 4 ships.

```ts
type AiProviderId = 'openai' | 'deepseek' | 'openrouter';

interface GoogleTranslation {
  text: string;                    // Vietnamese
  detectedSourceLanguage: string;  // '' when the reply omits it
  requestedAt: number;
}

interface AiInsight {
  meaning: string;             // Vietnamese
  partOfSpeech: string;        // '' when absent
  usage: string;               // nuance or usage note, Vietnamese
  example: string;             // English
  exampleTranslation: string;  // Vietnamese
}

interface AiAnnotation {
  translation: string;          // Vietnamese
  insight: AiInsight | null;    // null when the reply did not yield valid JSON
  rawText: string;              // populated only when insight is null
  provider: AiProviderId;
  model: string;
  requestedAt: number;
}
```

`WordEntry` and `SentenceEntry` each gain `googleTranslation?: GoogleTranslation`
and `aiAnnotation?: AiAnnotation`. All timestamps are epoch milliseconds.

The two slots are independent. A Google translation can never overwrite an AI
translation and the reverse cannot happen either, which is the phased design's
separate-write-once-slots requirement.

`provider` and `model` are stored on purpose. With three providers and a
learner-editable model field, provenance is the only way to tell whether a
disappointing insight came from the feature or from the model that produced it.

Two storage keys are added, both owned by the entry store:

```ts
interface AiSettings {
  provider: AiProviderId;
  model: string;
}
```

- `aiSettings` holds the chosen provider and model. A missing or malformed
  record falls back to the first registry entry and its seed model.
- `aiCredential` holds the API key as a single string under its own key, so that
  Phase 5 and Phase 6 can exclude it structurally.

The credential is never returned by any read path. `ai-settings` returns
`keyConfigured: boolean` and never the value.

## Module boundaries

| Module | Responsibility |
| --- | --- |
| `src/shared/enrichment.ts` | Slot, settings, provider-registry, request, and result types, plus the numeric limits. |
| `src/lib/net.ts` | Sole `fetch` caller: timeout, abort, and transport/HTTP to error-code mapping. |
| `src/lib/translate.ts` | Google request construction and defensive response parsing. |
| `src/lib/ai.ts` | OpenAI-compatible request building, reply extraction, and insight validation. |
| `src/lib/entry-store.ts` | Serialized slot writes and clears, settings, and credential storage. |
| `entrypoints/background.ts` | Typed translation, AI, settings, and credential request routing; the in-flight guard; reads the clock. |
| `entrypoints/dashboard/EnrichmentPanel.tsx` | Per-entry actions, slot rendering, and per-slot clear. |
| `entrypoints/dashboard/SettingsView.tsx` | Provider selection, model field, and credential entry. |

`net.ts` as the only `fetch` caller is the network analogue of the entry store's
storage rule. It makes "does this phase reach the network where it should not?"
answerable by reading one file, and it gives tests a single seam.

## Provider registry

```ts
interface AiProviderDescriptor {
  id: AiProviderId;
  label: string;
  origin: string;     // contributes exactly one optional host permission
  endpoint: string;   // path appended to origin
  seedModel: string;  // convenience default, editable by the learner
}

const aiProviders: AiProviderDescriptor[] = [
  { id: 'openai',     label: 'OpenAI',     origin: 'https://api.openai.com',
    endpoint: '/v1/chat/completions',     seedModel: 'gpt-5.6-luna' },
  { id: 'deepseek',   label: 'DeepSeek',   origin: 'https://api.deepseek.com',
    endpoint: '/chat/completions',        seedModel: 'deepseek-v4-flash' },
  { id: 'openrouter', label: 'OpenRouter', origin: 'https://openrouter.ai',
    endpoint: '/api/v1/chat/completions', seedModel: 'openai/gpt-5.6-luna' },
];
```

All three speak the same OpenAI Chat Completions wire format, so the registry
sits over one request builder and one response parser. Adding a provider later
is a registry entry plus one manifest origin, with no new parsing code. The
endpoint path differs per provider, which is why it is a descriptor field rather
than a constant.

`seedModel` is a convenience value and is not load-bearing. Vendor model
identifiers change faster than an extension ships, so the model is a
learner-editable string. A stale seed surfaces as `PROVIDER_REJECTED`, which the
learner resolves by editing the field; it cannot corrupt stored data.

Numeric limits, all in `src/shared/enrichment.ts`:

```ts
const maxTranslationInputLength = 1500;
const maxAiInputLength = 2000;   // entry text plus source context
const aiMaxOutputTokens = 1000;
const networkTimeoutMs = 30_000;
```

## Translation behaviour

`{ type: 'translate-entry', entryId }` is accepted only when the entry exists,
its `googleTranslation` slot is empty, its text is within
`maxTranslationInputLength`, the `translate.googleapis.com` host permission is
granted, and no request for that entry is already in flight.

The request is a `GET` to
`https://translate.googleapis.com/translate_a/single` with
`client=gtx`, `sl=en`, `tl=vi`, `dt=t`, and the entry text as `q`.

The reply is an untyped nested array. The parser must concatenate the translated
chunk of **every** segment in `body[0]`, not only the first: long text is
returned split across segments, and reading `body[0][0][0]` alone silently
truncates a captured sentence to its first clause. `body[2]` supplies the
detected source language when present and yields `''` otherwise.

Every level is checked with `Array.isArray` and a string test. Anything
unrecognised, including the HTML error page the endpoint returns when it is
unhappy, produces `RESPONSE_UNREADABLE` and writes nothing.

An accepted result fills `googleTranslation` with the concatenated text, the
detected source language, and the current timestamp. The entry's text, note,
tags, occurrences, `updatedAt`, review state, and AI slot are unchanged.

## AI behaviour

`{ type: 'ai-annotate-entry', entryId }` is accepted only when the entry exists,
its `aiAnnotation` slot is empty, the combined prompt input is within
`maxAiInputLength`, a credential is configured, the selected provider's host
permission is granted, and no request for that entry is already in flight.

The request is a `POST` to the descriptor's origin and endpoint with
`Authorization: Bearer <key>` and `Content-Type: application/json`. The body
carries the configured `model`, a system message and a user message, and
`max_tokens: aiMaxOutputTokens`. It does **not** set `temperature`: some models
reject it and it buys nothing for this task.

**The prompt includes the captured source context**, not only the entry text.
Explaining a word as it appeared in the sentence the learner actually read is
the reason `surrounding` has been stored since Phase 1; a bare-word gloss is
what the Phase 2 dictionary already provides. For a word entry the context is
its first occurrence's `surrounding`; for a sentence entry it is the sentence's
own `surrounding`.

The system message asks for Vietnamese output as a JSON object with the keys
`translation`, `meaning`, `partOfSpeech`, `usage`, `example`, and
`exampleTranslation`.

The reply is read from `choices[0].message.content`. Because
`response_format: { type: 'json_object' }` is not uniformly honoured across the
registry — OpenRouter forwards it to whichever underlying model the learner
selected, and support varies — the design does not depend on it. Instead:

1. Extract the content string, rejecting a reply whose shape does not provide
   one as `RESPONSE_UNREADABLE`.
2. Strip a surrounding fenced code block if present.
3. Attempt `JSON.parse` and validate each field with a type guard.
4. On successful validation, store `insight` and take `translation` from the
   parsed object; leave `rawText` empty.
5. On failed parse or validation with non-empty content, store `insight: null`
   and put the content in `rawText`, with `translation` empty.
6. On empty content, return `RESPONSE_UNREADABLE` and write nothing.

Step 5 is what keeps the feature honest about a three-provider registry with
three degrees of JSON discipline. A provider that ignores the instruction
degrades to a readable paragraph instead of writing nothing.

An accepted result fills `aiAnnotation` with the translation, the insight or its
raw fallback, the provider id, the model string, and the current timestamp.

## Clearing a slot

`{ type: 'clear-enrichment', entryId, slot }` removes the named slot from the
entry. It is rejected as `SLOT_EMPTY` when the slot is already absent, and as
`ENTRY_NOT_FOUND` when the entry is gone. Clearing touches nothing else on the
entry, including `updatedAt`.

Write-once therefore means a request never overwrites an occupied slot, and
clearing is a separate deliberate act. Permanently immutable slots were
rejected: they would strand a learner with a poor result from a cheap model with
no way back.

## Spend guards

Money is spent only by the AI path, but both paths share the same guards:

- No automatic calls exist anywhere in the codebase.
- An occupied slot is refused **before** the network call, so a stray
  double-click cannot bill.
- The background holds an in-flight set keyed by entry id and slot, and rejects
  a concurrent duplicate as `REQUEST_IN_FLIGHT`. The set entry is released on
  every outcome, success or failure.
- Input length and output tokens are both bounded.
- There is no bulk action. A control that spends money proportional to
  collection size is one misclick from an unpleasant invoice.

## Settings and credential handling

The dashboard gains a fourth tab, Settings, holding provider selection, the
model field, and credential entry. Configuration is not collection data, and
Phase 5 backup and Phase 6 sync will need the same home.

`DictionaryPanel` stays in the Collection view. Moving it would be unrelated
churn, and the existing dashboard tests continuing to pass is the evidence that
Phase 4 changed no Phase 2 behaviour.

The credential surface is write-only. It shows `Key configured` or
`No key configured` with Replace and Remove actions, and never renders the
stored value, so the key cannot be read out of the dashboard or captured in a
screenshot. The key never appears in a log line, an error message, or any read
response.

`{ type: 'update-ai-settings', provider, model }` rejects an unknown provider id
and an empty or whitespace-only model as `INVALID_AI_SETTING`, writing nothing.

## Review integration

## Collection search

The Collection view's text search is extended to cover
`googleTranslation.text`, `aiAnnotation.translation`, and, when present,
`aiAnnotation.insight.meaning`. A learner who remembers the Vietnamese meaning
but not the English word can then find the entry, which is the more common
direction for this audience. Raw fallback text is deliberately excluded: it is
unstructured provider output of unknown language and would add noise without a
predictable payoff.

Search remains a pure client-side filter over the already-loaded entry list, so
this adds no request and no stored index.

## Review integration

The Review view shows filled slots read-only when a card is revealed, alongside
the existing Phase 2 dictionary lookup and pronunciation actions. It offers no
request buttons and issues no network call.

That keeps a study session fast and free while making enrichment done earlier
pay off exactly when recall is being tested. A learner who wants a card enriched
does it in the Collection view.

## Error handling

Phase 4 adds these recoverable codes:

`HOST_PERMISSION_DENIED`, `AI_KEY_MISSING`, `AI_KEY_REJECTED`,
`PROVIDER_RATE_LIMITED`, `PROVIDER_REJECTED`, `PROVIDER_UNAVAILABLE`,
`NETWORK_FAILED`, `RESPONSE_UNREADABLE`, `TEXT_TOO_LONG`, `SLOT_OCCUPIED`,
`SLOT_EMPTY`, `REQUEST_IN_FLIGHT`, and `INVALID_AI_SETTING`. The existing
`ENTRY_NOT_FOUND` is reused.

`net.ts` maps outcomes to codes: 401 and 403 to `AI_KEY_REJECTED`, 429 to
`PROVIDER_RATE_LIMITED`, other 4xx to `PROVIDER_REJECTED`, 5xx to
`PROVIDER_UNAVAILABLE`, and a timeout, abort, or transport failure to
`NETWORK_FAILED`.

Rejected keys and rate limits are split out from generic failure deliberately.
"Your key was rejected" and "rate limited, try shortly" lead to different
learner actions, and collapsing them yields the useless "something went wrong."

Every failing path writes nothing and leaves the entry, both slots, settings,
and the credential unchanged. Each failure surfaces as concise English feedback
rather than a crash.

A structurally invalid stored slot, whether hand-edited or written by a future
format, never throws: occupancy is a truthiness test, and rendering a malformed
annotation degrades to incomplete labels rather than crashing the view. It is
treated as **occupied**, not absent, so a fresh request is refused with
`SLOT_OCCUPIED` until the learner clears the slot. Clearing is the recovery path
and it always succeeds.

This is a deliberate correction to an earlier draft of this design, which
claimed such a slot would be treated as absent and silently overwritten. It is
not, and no `isGoogleTranslation` / `isAiAnnotation` guard exists. Overwriting
would have been the more convenient behaviour but a worse one: it would let a
malformed slot be replaced without the learner ever learning it existed, and it
would need a validating guard on every read. Refuse-and-let-them-clear keeps the
write-once rule honest with no new validation surface. Nothing about this path
alters source text, notes, tags, occurrences, or review state.

An entry with no enrichment, a learner with no key, and an ungranted host
permission are all normal states, not errors.

## Testing and acceptance criteria

Unit tests cover `net.ts` for timeout and abort behaviour and for the full
status-to-code mapping; `translate.ts` for multi-segment concatenation, detected
language extraction, a non-array body, a segment whose first element is not a
string, and an HTML error body; and `ai.ts` for per-provider request shape
including origin, path, and headers, fenced-JSON stripping, a valid insight,
each missing and wrong-typed field, a non-JSON reply falling back to `rawText`,
and empty content yielding `RESPONSE_UNREADABLE`.

Entry-store tests cover slot writes, write-once refusal, clearing, `SLOT_EMPTY`,
settings read and write with malformed-record fallback, credential set and
clear, serialization of a slot write against a concurrent capture, and that no
enrichment write alters text, note, tags, occurrences, `updatedAt`, or review
state.

Background tests cover every new request together with each rejection path, the
in-flight guard rejecting a duplicate and releasing on both success and failure,
that a refused request performs no fetch at all, and that no read path returns
the credential.

Component tests cover the request buttons staying enabled when no key or no host
permission is present — a disabled control with no explanation is worse than a
click that answers "Add an API key in Settings first", so the actionable error is
the intended behaviour rather than a missing guard — feedback for each error
code, the clear flow, structured insight
rendering, the `rawText` fallback rendering, the write-only credential surface,
model validation, search matching a Vietnamese translation and meaning while
ignoring raw fallback text, and the Review view showing slots without request
controls.

Configuration tests assert the required permission array is unchanged and that
`optional_host_permissions` is exactly the four expected origins with no
wildcard.

Phase 4 is accepted when a captured word, phrase, or sentence can be translated
and AI-annotated by explicit click; the two slots are independent and neither
overwrites the other, a learner note, or the source English; an occupied slot is
refused without a network call; clearing a slot permits a fresh request; a
declined or ungranted host permission, a missing key, a rejected key, a rate
limit, a transport failure, and an unreadable reply each surface recoverably and
write nothing; a provider that ignores the JSON instruction still produces
readable output; no code path issues a network request without a learner click;
the credential is never readable through any message; and `npm run typecheck`,
`npm run test:run`, and `npm run build` pass.

## Recorded decisions and limits

Each item below is a deliberate choice that a reader could otherwise mistake for
an oversight.

**The Google endpoint is unofficial, and this was chosen knowingly.**
`translate_a/single` with `client=gtx` is undocumented, carries no key or quota
agreement, and its use runs against Google's API terms. It is rate-limited by IP
and has no support channel, so it can start returning HTML or 429 without
notice. It also creates real Chrome Web Store review exposure: the manifest must
declare a Google-owned origin next to a Translate button, which is exactly the
shape that draws a manual review, and Google reviewing use of a Google endpoint
is not a neutral arrangement. Enforcement has historically been inconsistent and
many extensions use this endpoint, but the risk is non-zero and concentrates at
initial review and at popularity. The mitigation is structural rather than
behavioural: the provider seam is one module and one manifest origin, so
switching to Cloud Translation v2 with a key is a contained change rather than a
redesign.

**The API key is plaintext in `chrome.storage.local`.** Extension local storage
is not encrypted at rest, so anything with read access to the Chrome profile
directory can recover the key. This is true of every bring-your-own-key
extension, and local malware with profile access has already won by that point.
`chrome.storage.session` was rejected: it would force key re-entry every browser
session, which for a feature used a few times a day is the kind of friction that
gets the feature abandoned.

**Phase 5 and Phase 6 must exclude `aiCredential` by explicit allowlist.**
Backup and export serialize stored data; sync copies it to a folder. If either
serializes `chrome.storage.local` wholesale, the API key lands in a plaintext
file that a learner may share or sync. The credential lives under its own
storage key precisely so those phases can exclude it structurally. This is an
inherited obligation, not a suggestion, and an allowlist is required rather than
a denylist so that a future key added by a later phase is excluded by default.

**Captured page context is untrusted input to the model.** The prompt includes
`surrounding`, which came from an arbitrary web page, so a hostile page can
attempt to shape the reply. The blast radius is bounded to misleading stored
text: model output is rendered only as plain React text nodes, so it cannot
execute, link, or navigate, exactly as Phase 2 treats imported dictionary data.
The alternative — omitting context — would remove the feature's main advantage
over the offline dictionary. Accepted with the rendering constraint as the
control.

**One AI request fills both AI slots.** Translation and explanation overlap
heavily, and two separate calls would bill a learner twice for one intent. The
roadmap's requirement is that Google and AI translations not overwrite each
other, which independent `googleTranslation` and `aiAnnotation` fields satisfy;
it does not require the AI translation and AI insight to be separately
clearable.

**No enrichment write touches `updatedAt`.** Consistent with the Phase 3 rule
that `patchEntry` is its sole writer. Translating an entry must not reorder a
recently-edited view. The consequence to know: filling or clearing a slot will
not surface its entry in any list sorted on `updatedAt`.

**No bulk enrichment and no automatic calls.** Both are absent by design. A
"translate all" control and any capture-time or review-time call are the two
ways this phase could spend a learner's money without an explicit decision.

**`response_format` is not used.** It is supported by OpenAI and DeepSeek but
forwarded by OpenRouter to a learner-selected model with varying support.
Relying on it would make the worst experience land on OpenRouter users, so JSON
is requested in the prompt and the reply is validated with a fallback instead.

**Model identifiers are learner-editable strings, not an enum.** Vendor model
IDs change faster than an extension ships. The registry seeds are convenience
values only; a stale seed produces a recoverable `PROVIDER_REJECTED` that the
learner fixes in the field, and cannot corrupt stored data.

**`chrome.permissions.request()` runs in the dashboard, not the background.** It
requires a user gesture and is unavailable to a service worker. This is the only
privileged action UI code performs in the codebase, and it does not weaken the
mutation boundary because a permission grant is browser state rather than
persisted learner data.
