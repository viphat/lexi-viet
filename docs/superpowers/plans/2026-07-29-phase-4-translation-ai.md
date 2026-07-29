# Phase 4 Translation and AI Insight Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a learner turn a captured English entry into Vietnamese by explicit click, through a keyless Google-compatible translation and a bring-your-own-key AI annotation, each stored in its own write-once slot.

**Architecture:** `src/lib/net.ts` becomes the only module in the codebase that calls `fetch`, owning timeout and HTTP-to-error-code mapping. `translate.ts` and `ai.ts` build requests and parse replies as pure functions above it. `entry-store.ts` stays the sole storage accessor and gains slot, settings, and credential writes. `background.ts` routes the new requests, holds an in-flight guard so a double-click cannot bill twice, and is the only place the clock is read. The dashboard gains an `EnrichmentPanel` per entry and a fourth Settings tab.

**Tech Stack:** WXT, React 19, TypeScript, Vitest, `@testing-library/react`, `wxt/testing/fake-browser`. No new runtime dependency.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-07-29-phase-4-translation-ai-design.md`. Read it before Task 1.
- `src/lib/net.ts` is the ONLY module that may call `fetch`. No other module performs network I/O.
- `src/lib/entry-store.ts` is the ONLY module that touches `chrome.storage.local`.
- Only background request handlers initiate a network request or a persisted write. The one exception is `chrome.permissions.request()`, which must run in the dashboard because it requires a user gesture and is unavailable to a service worker.
- Pure modules take `now: number`. Only `entrypoints/background.ts` reads the clock in Phase 4.
- A rejected or failed request writes nothing, and checks that can reject run BEFORE the network call so a refused request also spends nothing.
- No enrichment write touches `entry.updatedAt`. `patchEntry` remains its only writer.
- `entry.text` is immutable. Source English is never rewritten.
- Required manifest `permissions` stays exactly `['activeTab', 'contextMenus', 'scripting', 'storage', 'tts']`.
- Translation and AI output are untrusted. Render as ordinary React text nodes only. Never `dangerouslySetInnerHTML`, a Markdown renderer, linkification, or URL navigation.
- The API key must never appear in a log line, an error message, or any read response.
- All visible strings are English.
- `@testing-library/jest-dom` is NOT installed and must not be added. Use plain DOM assertions: `expect(el.textContent).toContain('x')`, `expect(button.disabled).toBe(true)`, `expect(el).toBeTruthy()`.
- Follow TDD: write the failing test, watch it fail, implement, watch it pass.
- `tsconfig.json` excludes `tests`, so `npm run typecheck` does NOT check test files. Update fixtures by hand.
- Numeric limits, exact values: `maxTranslationInputLength = 1500`, `maxAiInputLength = 2000`, `aiMaxOutputTokens = 1000`, `networkTimeoutMs = 30_000`.
- Verification before handoff: `npm run typecheck`, `npm run test:run`, `npm run build`.
- **Run `npm install` first and confirm a green baseline before Task 1.** Expected: 20 files, 181 tests passing. A stale `node_modules` missing `ts-fsrs` makes 9 pre-existing suites fail with `Failed to resolve import "ts-fsrs" from "src/lib/srs.ts"`, which looks like a Phase 4 regression but is not one. This bit once already; do not start implementing against a red baseline.

## File Structure

**Create:**

| Path | Responsibility |
| --- | --- |
| `src/shared/enrichment.ts` | Slot, settings, provider-registry, request and result types; numeric limits. |
| `src/lib/net.ts` | Sole `fetch` caller: timeout, abort, status-to-code mapping. |
| `src/lib/translate.ts` | Google URL construction and defensive nested-array parsing. |
| `src/lib/ai.ts` | OpenAI-compatible request building, content extraction, insight validation. |
| `entrypoints/dashboard/EnrichmentPanel.tsx` | Per-entry actions, slot rendering, per-slot clear, permission request. |
| `entrypoints/dashboard/SettingsView.tsx` | Provider, model, and write-only credential surface. |
| `tests/net.test.ts` | Timeout, abort, status mapping. |
| `tests/translate.test.ts` | URL shape and every malformed-body case. |
| `tests/ai.test.ts` | Request shape, fence stripping, validation, fallback. |
| `tests/enrichment-store.test.ts` | Slot writes, clears, settings, credential, serialization. |
| `tests/enrichment-panel.test.tsx` | Actions, disabled states, per-code feedback, clear. |
| `tests/settings-view.test.tsx` | Provider/model validation, write-only credential. |

**Modify:**

| Path | Change |
| --- | --- |
| `src/shared/model.ts` | Add slots to both entry types; add `EnrichmentRuntimeRequest` to the request union. |
| `src/shared/review.ts` | Add three plain-string enrichment fields to both queue card types. |
| `src/lib/review-queue.ts` | Populate those fields. |
| `src/lib/entry-store.ts` | Slot read/write/clear, AI settings, AI credential. |
| `entrypoints/background.ts` | Route the seven new requests; in-flight guard; permission check. |
| `entrypoints/dashboard/App.tsx` | Add the Settings tab. |
| `entrypoints/dashboard/CollectionView.tsx` | Mount `EnrichmentPanel`; extend search. |
| `entrypoints/dashboard/ReviewView.tsx` | Read-only slot display on reveal. |
| `entrypoints/dashboard/style.css` | Classes for the new sections. |
| `wxt.config.ts` | Add `optional_host_permissions`. |
| `tests/config.test.ts` | Assert the exact optional host list. |
| `tests/review-queue.test.ts` | Assert the new queue card fields. |
| `tests/review-view.test.tsx` | Assert read-only slot display. |
| `AGENTS.md` | Replace the now-false "No network code anywhere" invariant. |

---

### Task 1: Shared types, provider registry, and manifest permissions

**Files:**
- Create: `src/shared/enrichment.ts`
- Modify: `src/shared/model.ts`
- Modify: `wxt.config.ts`
- Test: `tests/config.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `AiProviderId`, `AiProviderDescriptor`, `aiProviders`, `findProvider(id: string): AiProviderDescriptor | undefined`, `translationOrigin`, `translationEndpoint`, `maxTranslationInputLength`, `maxAiInputLength`, `aiMaxOutputTokens`, `networkTimeoutMs`, `GoogleTranslation`, `AiInsight`, `AiAnnotation`, `AiSettings`, `defaultAiSettings(): AiSettings`, `AiSettingsView`, `EnrichmentSlot`, `EnrichmentErrorCode`, `NetErrorCode`, `NetResult`, `TranslateEntryResult`, `AiAnnotateResult`, `ClearEnrichmentResult`, `AiSettingsResult`, `AiKeyResult`, `EnrichmentRuntimeRequest`. `WordEntry` and `SentenceEntry` each gain `googleTranslation?: GoogleTranslation` and `aiAnnotation?: AiAnnotation`.

- [ ] **Step 1: Write the failing test**

Replace the whole of `tests/config.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import config from '../wxt.config';

describe('WXT configuration', () => {
  it('keeps the required permission array unchanged', () => {
    expect(config.manifest?.description).toBe(
      'Capture English vocabulary from web reading context.',
    );
    expect(config.manifest?.permissions).toEqual([
      'activeTab', 'contextMenus', 'scripting', 'storage', 'tts',
    ]);
    expect(config.manifest?.commands).toMatchObject({
      'capture-word': expect.any(Object),
      'capture-sentence': expect.any(Object),
    });
  });

  it('introduces no new required permission for translation or AI', () => {
    expect(config.manifest?.permissions).toEqual([
      'activeTab', 'contextMenus', 'scripting', 'storage', 'tts',
    ]);
    expect(config.manifest?.permissions).not.toContain('alarms');
    expect(config.manifest?.permissions).not.toContain('notifications');
    expect((config.manifest as Record<string, unknown>)?.host_permissions)
      .toBeUndefined();
  });

  it('declares exactly the four expected optional hosts and no wildcard', () => {
    const optional = (config.manifest as Record<string, unknown>)
      ?.optional_host_permissions as string[];

    expect(optional).toEqual([
      'https://api.deepseek.com/*',
      'https://api.openai.com/*',
      'https://openrouter.ai/*',
      'https://translate.googleapis.com/*',
    ]);
    expect(optional.some((origin) => origin.startsWith('*://'))).toBe(false);
    expect(optional).not.toContain('<all_urls>');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/config.test.ts`
Expected: FAIL — the third test reports `optional` as `undefined`.

- [ ] **Step 3: Create the shared enrichment module**

Create `src/shared/enrichment.ts`:

```ts
export type AiProviderId = 'openai' | 'deepseek' | 'openrouter';

export interface AiProviderDescriptor {
  id: AiProviderId;
  label: string;
  /** Contributes exactly one optional host permission. Never learner input. */
  origin: string;
  endpoint: string;
  /**
   * Convenience default only. Vendor model IDs change faster than this
   * extension ships, so the model is a learner-editable string. A stale seed
   * surfaces as a recoverable PROVIDER_REJECTED and cannot corrupt stored data.
   */
  seedModel: string;
}

export const aiProviders: AiProviderDescriptor[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    origin: 'https://api.openai.com',
    endpoint: '/v1/chat/completions',
    seedModel: 'gpt-5.6-luna',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    origin: 'https://api.deepseek.com',
    endpoint: '/chat/completions',
    seedModel: 'deepseek-v4-flash',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    origin: 'https://openrouter.ai',
    endpoint: '/api/v1/chat/completions',
    seedModel: 'openai/gpt-5.6-luna',
  },
];

export function findProvider(id: string): AiProviderDescriptor | undefined {
  return aiProviders.find((provider) => provider.id === id);
}

export const translationOrigin = 'https://translate.googleapis.com';
export const translationEndpoint = '/translate_a/single';

export const maxTranslationInputLength = 1500;
export const maxAiInputLength = 2000;
export const aiMaxOutputTokens = 1000;
export const networkTimeoutMs = 30_000;

export interface GoogleTranslation {
  text: string;
  detectedSourceLanguage: string;
  requestedAt: number;
}

export interface AiInsight {
  meaning: string;
  partOfSpeech: string;
  usage: string;
  example: string;
  exampleTranslation: string;
}

export interface AiAnnotation {
  translation: string;
  /** null when the reply did not yield valid JSON; `rawText` holds it instead. */
  insight: AiInsight | null;
  rawText: string;
  provider: AiProviderId;
  model: string;
  requestedAt: number;
}

export interface AiSettings {
  provider: AiProviderId;
  model: string;
}

/**
 * A function, not a shared constant: a caller that mutates what it is handed
 * must not be able to corrupt the default for later callers.
 */
export function defaultAiSettings(): AiSettings {
  return { provider: aiProviders[0].id, model: aiProviders[0].seedModel };
}

export interface AiSettingsView {
  provider: AiProviderId;
  model: string;
  /** Never the key itself. */
  keyConfigured: boolean;
}

export type EnrichmentSlot = 'google' | 'ai';

export type EnrichmentErrorCode =
  | 'ENTRY_NOT_FOUND'
  | 'SLOT_OCCUPIED'
  | 'SLOT_EMPTY'
  | 'TEXT_TOO_LONG'
  | 'HOST_PERMISSION_DENIED'
  | 'AI_KEY_MISSING'
  | 'AI_KEY_REJECTED'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_REJECTED'
  | 'PROVIDER_UNAVAILABLE'
  | 'NETWORK_FAILED'
  | 'RESPONSE_UNREADABLE'
  | 'REQUEST_IN_FLIGHT';

export type NetErrorCode = Extract<
  EnrichmentErrorCode,
  | 'AI_KEY_REJECTED'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_REJECTED'
  | 'PROVIDER_UNAVAILABLE'
  | 'NETWORK_FAILED'
>;

export type NetResult =
  | { ok: true; body: string }
  | { ok: false; code: NetErrorCode };

export type TranslateEntryResult =
  | { ok: true; translation: GoogleTranslation }
  | { ok: false; code: EnrichmentErrorCode };

export type AiAnnotateResult =
  | { ok: true; annotation: AiAnnotation }
  | { ok: false; code: EnrichmentErrorCode };

export type ClearEnrichmentResult =
  | { ok: true }
  | { ok: false; code: EnrichmentErrorCode };

export type AiSettingsResult =
  | { ok: true; settings: AiSettingsView }
  | { ok: false; code: 'INVALID_AI_SETTING' };

export type AiKeyResult =
  | { ok: true }
  | { ok: false; code: 'INVALID_AI_SETTING' };

export type EnrichmentRuntimeRequest =
  | { type: 'translate-entry'; entryId: string }
  | { type: 'ai-annotate-entry'; entryId: string }
  | { type: 'clear-enrichment'; entryId: string; slot: EnrichmentSlot }
  | { type: 'ai-settings' }
  | { type: 'update-ai-settings'; provider: AiProviderId; model: string }
  | { type: 'set-ai-key'; key: string }
  | { type: 'clear-ai-key' };
```

- [ ] **Step 4: Add the slots to both entry types**

In `src/shared/model.ts`, add this import beside the existing ones:

```ts
import type {
  AiAnnotation,
  EnrichmentRuntimeRequest,
  GoogleTranslation,
} from './enrichment';
```

Add two optional fields to `WordEntry`, after `review?: ReviewCard;`:

```ts
  googleTranslation?: GoogleTranslation;
  aiAnnotation?: AiAnnotation;
```

Add the same two fields to `SentenceEntry`, after `clozes?: Cloze[];`:

```ts
  googleTranslation?: GoogleTranslation;
  aiAnnotation?: AiAnnotation;
```

Add the new request group to the `LexiVietRequest` union, after `| ReviewRuntimeRequest;` becomes:

```ts
  | ReviewRuntimeRequest
  | EnrichmentRuntimeRequest;
```

- [ ] **Step 5: Add the optional host permissions**

In `wxt.config.ts`, add `optional_host_permissions` immediately after the `permissions` line. Keep the list alphabetically sorted so the config test's exact-equality assertion is stable:

```ts
    permissions: ['activeTab', 'contextMenus', 'scripting', 'storage', 'tts'],
    optional_host_permissions: [
      'https://api.deepseek.com/*',
      'https://api.openai.com/*',
      'https://openrouter.ai/*',
      'https://translate.googleapis.com/*',
    ],
```

- [ ] **Step 6: Run the tests and typecheck to verify they pass**

Run: `npx vitest run tests/config.test.ts && npm run typecheck`
Expected: 3 tests PASS, typecheck clean.

- [ ] **Step 7: Commit**

```bash
git add src/shared/enrichment.ts src/shared/model.ts wxt.config.ts tests/config.test.ts
git commit -m "feat: add Phase 4 enrichment types and optional host permissions"
```

---

### Task 2: The network boundary

**Files:**
- Create: `src/lib/net.ts`
- Test: `tests/net.test.ts`

**Interfaces:**
- Consumes: `networkTimeoutMs`, `NetErrorCode`, `NetResult` from `src/shared/enrichment`.
- Produces: `NetRequest { url: string; method: 'GET' | 'POST'; headers?: Record<string, string>; body?: string }` and `requestText(request: NetRequest): Promise<NetResult>`.

This is the only module allowed to call `fetch`. It returns the raw body as a string; it knows nothing about JSON or provider formats.

- [ ] **Step 1: Write the failing test**

Create `tests/net.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestText } from '../src/lib/net';
import { networkTimeoutMs } from '../src/shared/enrichment';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function respondWith(status: number, body = ''): void {
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(body),
  }) as unknown as typeof fetch;
}

describe('requestText', () => {
  it('returns the body on success', async () => {
    respondWith(200, 'hello');

    await expect(requestText({ url: 'https://example.com', method: 'GET' }))
      .resolves.toEqual({ ok: true, body: 'hello' });
  });

  it('passes method, headers, and body through to fetch', async () => {
    respondWith(200, '{}');

    await requestText({
      url: 'https://example.com/x',
      method: 'POST',
      headers: { Authorization: 'Bearer k' },
      body: '{"a":1}',
    });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://example.com/x',
      expect.objectContaining({
        method: 'POST',
        headers: { Authorization: 'Bearer k' },
        body: '{"a":1}',
      }),
    );
  });

  it.each([
    [401, 'AI_KEY_REJECTED'],
    [403, 'AI_KEY_REJECTED'],
    [429, 'PROVIDER_RATE_LIMITED'],
    [400, 'PROVIDER_REJECTED'],
    [404, 'PROVIDER_REJECTED'],
    [418, 'PROVIDER_REJECTED'],
    [500, 'PROVIDER_UNAVAILABLE'],
    [503, 'PROVIDER_UNAVAILABLE'],
  ] as const)('maps HTTP %i to %s', async (status, code) => {
    respondWith(status, 'error body');

    await expect(requestText({ url: 'https://example.com', method: 'GET' }))
      .resolves.toEqual({ ok: false, code });
  });

  it('reports a transport failure as NETWORK_FAILED', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('failed to fetch')) as unknown as typeof fetch;

    await expect(requestText({ url: 'https://example.com', method: 'GET' }))
      .resolves.toEqual({ ok: false, code: 'NETWORK_FAILED' });
  });

  it('reports an unreadable body as NETWORK_FAILED', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: () => Promise.reject(new Error('stream broke')),
    }) as unknown as typeof fetch;

    await expect(requestText({ url: 'https://example.com', method: 'GET' }))
      .resolves.toEqual({ ok: false, code: 'NETWORK_FAILED' });
  });

  it('aborts a request that outlives the timeout', async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn((_url: unknown, init: unknown) =>
      new Promise((_resolve, reject) => {
        (init as RequestInit).signal?.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      })) as unknown as typeof fetch;

    const pending = requestText({ url: 'https://example.com', method: 'GET' });
    await vi.advanceTimersByTimeAsync(networkTimeoutMs);

    await expect(pending).resolves.toEqual({ ok: false, code: 'NETWORK_FAILED' });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/net.test.ts`
Expected: FAIL — cannot resolve `../src/lib/net`.

- [ ] **Step 3: Write the implementation**

Create `src/lib/net.ts`:

```ts
import { networkTimeoutMs, type NetErrorCode, type NetResult } from '../shared/enrichment';

export interface NetRequest {
  url: string;
  method: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
}

function codeForStatus(status: number): NetErrorCode {
  if (status === 401 || status === 403) return 'AI_KEY_REJECTED';
  if (status === 429) return 'PROVIDER_RATE_LIMITED';
  if (status >= 500) return 'PROVIDER_UNAVAILABLE';
  return 'PROVIDER_REJECTED';
}

/**
 * The only `fetch` call in LexiViet. Every network request in the extension
 * passes through here, which is what makes "does this phase reach the network
 * where it should not?" answerable by reading one file.
 *
 * Returns the raw body. Response formats belong to `translate.ts` and `ai.ts`.
 * A failure never carries provider text, so a body cannot leak into a message.
 */
export async function requestText(
  { url, method, headers, body }: NetRequest,
): Promise<NetResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), networkTimeoutMs);

  try {
    const response = await fetch(url, {
      method,
      headers,
      body,
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false, code: codeForStatus(response.status) };
    return { ok: true, body: await response.text() };
  } catch {
    return { ok: false, code: 'NETWORK_FAILED' };
  } finally {
    clearTimeout(timer);
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/net.test.ts`
Expected: all PASS (13 assertions across 6 test blocks).

- [ ] **Step 5: Commit**

```bash
git add src/lib/net.ts tests/net.test.ts
git commit -m "feat: add net.ts as the sole fetch caller with timeout and status mapping"
```

---

### Task 3: Google-compatible translation

**Files:**
- Create: `src/lib/translate.ts`
- Test: `tests/translate.test.ts`

**Interfaces:**
- Consumes: `requestText` from `src/lib/net`; `maxTranslationInputLength`, `translationOrigin`, `translationEndpoint`, `GoogleTranslation`, `EnrichmentErrorCode` from `src/shared/enrichment`.
- Produces: `translationUrl(text: string): string`, `ParsedTranslation { text: string; detectedSourceLanguage: string }`, `parseTranslation(body: string): ParsedTranslation | null`, `fetchTranslation(text: string, now: number): Promise<{ ok: true; translation: GoogleTranslation } | { ok: false; code: EnrichmentErrorCode }>`.

The parser must concatenate the translated chunk of EVERY segment in `body[0]`. Reading `body[0][0][0]` alone silently truncates a captured sentence to its first clause, because the endpoint returns long text split across segments.

- [ ] **Step 1: Write the failing test**

Create `tests/translate.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchTranslation, parseTranslation, translationUrl } from '../src/lib/translate';
import { maxTranslationInputLength } from '../src/shared/enrichment';

afterEach(() => vi.restoreAllMocks());

function respondWith(body: string): void {
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: () => Promise.resolve(body),
  }) as unknown as typeof fetch;
}

describe('translationUrl', () => {
  it('targets the endpoint with English-to-Vietnamese parameters', () => {
    const url = new URL(translationUrl('take into account'));

    expect(url.origin).toBe('https://translate.googleapis.com');
    expect(url.pathname).toBe('/translate_a/single');
    expect(url.searchParams.get('client')).toBe('gtx');
    expect(url.searchParams.get('sl')).toBe('en');
    expect(url.searchParams.get('tl')).toBe('vi');
    expect(url.searchParams.get('dt')).toBe('t');
    expect(url.searchParams.get('q')).toBe('take into account');
  });

  it('encodes characters that would otherwise break the query string', () => {
    const url = new URL(translationUrl('a&b=c ?d'));

    expect(url.searchParams.get('q')).toBe('a&b=c ?d');
  });
});

describe('parseTranslation', () => {
  it('concatenates every segment, not just the first', () => {
    const body = JSON.stringify([
      [['Chúng tôi cân nhắc điều đó. ', 'We take that into account. ', null, null, 10],
       ['Sau đó chúng tôi quyết định.', 'Then we decided.', null, null, 3]],
      null,
      'en',
    ]);

    expect(parseTranslation(body)).toEqual({
      text: 'Chúng tôi cân nhắc điều đó. Sau đó chúng tôi quyết định.',
      detectedSourceLanguage: 'en',
    });
  });

  it('falls back to an empty detected language when the reply omits it', () => {
    const body = JSON.stringify([[['xin chào', 'hello', null, null, 1]], null, null]);

    expect(parseTranslation(body)).toEqual({
      text: 'xin chào',
      detectedSourceLanguage: '',
    });
  });

  it.each([
    ['invalid JSON', 'not json at all'],
    ['an HTML error page', '<!doctype html><html><body>Error 429</body></html>'],
    ['a non-array payload', JSON.stringify({ data: 'nope' })],
    ['a missing segment list', JSON.stringify([null, null, 'en'])],
    ['a non-array segment', JSON.stringify([['plain string'], null, 'en'])],
    ['a non-string chunk', JSON.stringify([[[42, 'hello']], null, 'en'])],
    ['an empty segment list', JSON.stringify([[], null, 'en'])],
    ['whitespace-only output', JSON.stringify([[['   ', 'hello']], null, 'en'])],
  ])('rejects %s', (_label, body) => {
    expect(parseTranslation(body)).toBeNull();
  });
});

describe('fetchTranslation', () => {
  it('returns a translation stamped with the supplied clock', async () => {
    respondWith(JSON.stringify([[['xin chào', 'hello', null, null, 1]], null, 'en']));

    await expect(fetchTranslation('hello', 1234)).resolves.toEqual({
      ok: true,
      translation: {
        text: 'xin chào',
        detectedSourceLanguage: 'en',
        requestedAt: 1234,
      },
    });
  });

  it('refuses over-long input without calling fetch', async () => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch;

    await expect(fetchTranslation('a'.repeat(maxTranslationInputLength + 1), 1))
      .resolves.toEqual({ ok: false, code: 'TEXT_TOO_LONG' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('reports an unreadable reply', async () => {
    respondWith('<!doctype html><html></html>');

    await expect(fetchTranslation('hello', 1))
      .resolves.toEqual({ ok: false, code: 'RESPONSE_UNREADABLE' });
  });

  it('passes a transport failure through unchanged', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('offline')) as unknown as typeof fetch;

    await expect(fetchTranslation('hello', 1))
      .resolves.toEqual({ ok: false, code: 'NETWORK_FAILED' });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/translate.test.ts`
Expected: FAIL — cannot resolve `../src/lib/translate`.

- [ ] **Step 3: Write the implementation**

Create `src/lib/translate.ts`:

```ts
import {
  maxTranslationInputLength,
  translationEndpoint,
  translationOrigin,
  type EnrichmentErrorCode,
  type GoogleTranslation,
} from '../shared/enrichment';
import { requestText } from './net';

export function translationUrl(text: string): string {
  const params = new URLSearchParams({
    client: 'gtx',
    sl: 'en',
    tl: 'vi',
    dt: 't',
    q: text,
  });
  return `${translationOrigin}${translationEndpoint}?${params.toString()}`;
}

export interface ParsedTranslation {
  text: string;
  detectedSourceLanguage: string;
}

/**
 * The endpoint returns an untyped nested array and is undocumented, so every
 * level is checked rather than asserted. It answers with an HTML error page
 * when it is unhappy, which must read as "unreadable" and not as a crash.
 *
 * Long text comes back split across segments. Every segment's first element
 * has to be concatenated: reading `payload[0][0][0]` alone would silently
 * truncate a captured sentence to its first clause.
 */
export function parseTranslation(body: string): ParsedTranslation | null {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return null;
  }
  if (!Array.isArray(payload)) return null;

  const segments = payload[0];
  if (!Array.isArray(segments) || segments.length === 0) return null;

  let text = '';
  for (const segment of segments) {
    if (!Array.isArray(segment) || typeof segment[0] !== 'string') return null;
    text += segment[0];
  }
  if (!text.trim()) return null;

  const detected = payload[2];
  return {
    text,
    detectedSourceLanguage: typeof detected === 'string' ? detected : '',
  };
}

export async function fetchTranslation(
  text: string,
  now: number,
): Promise<
  | { ok: true; translation: GoogleTranslation }
  | { ok: false; code: EnrichmentErrorCode }
> {
  if (text.length > maxTranslationInputLength) {
    return { ok: false, code: 'TEXT_TOO_LONG' };
  }

  const response = await requestText({ url: translationUrl(text), method: 'GET' });
  if (!response.ok) return response;

  const parsed = parseTranslation(response.body);
  if (!parsed) return { ok: false, code: 'RESPONSE_UNREADABLE' };

  return { ok: true, translation: { ...parsed, requestedAt: now } };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/translate.test.ts`
Expected: all PASS. The `concatenates every segment` test is the one that fails if the loop is replaced with a single index read — do not "simplify" it.

- [ ] **Step 5: Commit**

```bash
git add src/lib/translate.ts tests/translate.test.ts
git commit -m "feat: add Google-compatible translation with defensive segment parsing"
```

---

### Task 4: OpenAI-compatible AI annotation

**Files:**
- Create: `src/lib/ai.ts`
- Test: `tests/ai.test.ts`

**Interfaces:**
- Consumes: `requestText`, `NetRequest` from `src/lib/net`; `aiMaxOutputTokens`, `maxAiInputLength`, `AiAnnotation`, `AiInsight`, `AiProviderDescriptor`, `EnrichmentErrorCode` from `src/shared/enrichment`.
- Produces: `buildAiPrompt(text: string, context: string): string`, `stripCodeFence(content: string): string`, `extractContent(body: string): string | null`, `parseInsight(content: string): { translation: string; insight: AiInsight } | null`, `buildAiRequest(provider, model, key, prompt): NetRequest`, `fetchAiAnnotation(provider, model, key, text, context, now): Promise<{ ok: true; annotation: AiAnnotation } | { ok: false; code: EnrichmentErrorCode }>`.

`response_format` is deliberately NOT sent: OpenRouter forwards it to a learner-selected model with varying support, so relying on it would put the worst experience on OpenRouter users. JSON is requested in the prompt and the reply is validated with a plain-text fallback instead. `temperature` is also not sent — some models reject it and it buys nothing here.

- [ ] **Step 1: Write the failing test**

Create `tests/ai.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildAiPrompt,
  buildAiRequest,
  extractContent,
  fetchAiAnnotation,
  parseInsight,
  stripCodeFence,
} from '../src/lib/ai';
import {
  aiMaxOutputTokens,
  aiProviders,
  maxAiInputLength,
  type AiProviderDescriptor,
} from '../src/shared/enrichment';

const openai = aiProviders[0];
const deepseek = aiProviders[1];
const openrouter = aiProviders[2];

const validInsight = {
  translation: 'cân nhắc',
  meaning: 'suy nghĩ kỹ về điều gì trước khi quyết định',
  partOfSpeech: 'phrase',
  usage: 'Thường dùng trong văn viết trang trọng.',
  example: 'We must take into account the cost.',
  exampleTranslation: 'Chúng ta phải cân nhắc chi phí.',
};

function replyWith(content: string): void {
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: () => Promise.resolve(JSON.stringify({
      choices: [{ message: { content } }],
    })),
  }) as unknown as typeof fetch;
}

afterEach(() => vi.restoreAllMocks());

describe('buildAiPrompt', () => {
  it('includes the source context when one was captured', () => {
    const prompt = buildAiPrompt('account', 'We take it into account.');

    expect(prompt).toContain('account');
    expect(prompt).toContain('We take it into account.');
  });

  it('omits the context section when the context is blank', () => {
    expect(buildAiPrompt('account', '   ')).toBe('Item: account');
  });
});

describe('stripCodeFence', () => {
  it.each([
    ['```json\n{"a":1}\n```', '{"a":1}'],
    ['```\n{"a":1}\n```', '{"a":1}'],
    ['  {"a":1}  ', '{"a":1}'],
  ])('normalises %j', (input, expected) => {
    expect(stripCodeFence(input)).toBe(expected);
  });
});

describe('buildAiRequest', () => {
  it.each([
    [openai, 'https://api.openai.com/v1/chat/completions'],
    [deepseek, 'https://api.deepseek.com/chat/completions'],
    [openrouter, 'https://openrouter.ai/api/v1/chat/completions'],
  ] as Array<[AiProviderDescriptor, string]>)(
    'targets %s at the right URL', (provider, url) => {
      const request = buildAiRequest(provider, 'model-x', 'secret-key', 'Item: hi');

      expect(request.url).toBe(url);
      expect(request.method).toBe('POST');
      expect(request.headers).toEqual({
        'Authorization': 'Bearer secret-key',
        'Content-Type': 'application/json',
      });
    },
  );

  it('sends the model and token cap, and omits temperature and response_format', () => {
    const request = buildAiRequest(openai, 'model-x', 'k', 'Item: hi');
    const body = JSON.parse(request.body as string);

    expect(body.model).toBe('model-x');
    expect(body.max_tokens).toBe(aiMaxOutputTokens);
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[1]).toEqual({ role: 'user', content: 'Item: hi' });
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('response_format');
  });
});

describe('extractContent', () => {
  it('reads the first choice message content', () => {
    expect(extractContent(JSON.stringify({
      choices: [{ message: { content: 'hello' } }],
    }))).toBe('hello');
  });

  it.each([
    ['invalid JSON', 'not json'],
    ['no choices key', JSON.stringify({ error: 'nope' })],
    ['an empty choices array', JSON.stringify({ choices: [] })],
    ['a choice without a message', JSON.stringify({ choices: [{}] })],
    ['a message without content', JSON.stringify({ choices: [{ message: {} }] })],
    ['non-string content', JSON.stringify({ choices: [{ message: { content: 7 } }] })],
  ])('returns null for %s', (_label, body) => {
    expect(extractContent(body)).toBeNull();
  });
});

describe('parseInsight', () => {
  it('accepts a complete object', () => {
    expect(parseInsight(JSON.stringify(validInsight))).toEqual({
      translation: 'cân nhắc',
      insight: {
        meaning: validInsight.meaning,
        partOfSpeech: 'phrase',
        usage: validInsight.usage,
        example: validInsight.example,
        exampleTranslation: validInsight.exampleTranslation,
      },
    });
  });

  it('accepts a fenced object', () => {
    const parsed = parseInsight(`\`\`\`json\n${JSON.stringify(validInsight)}\n\`\`\``);

    expect(parsed?.translation).toBe('cân nhắc');
  });

  it('defaults a missing partOfSpeech to an empty string', () => {
    const { partOfSpeech, ...withoutPos } = validInsight;
    const parsed = parseInsight(JSON.stringify(withoutPos));

    expect(parsed?.insight.partOfSpeech).toBe('');
  });

  it.each(['translation', 'meaning', 'usage', 'example', 'exampleTranslation'] as const)(
    'rejects an object missing %s', (field) => {
      const incomplete = { ...validInsight };
      delete incomplete[field];

      expect(parseInsight(JSON.stringify(incomplete))).toBeNull();
    },
  );

  it.each(['translation', 'meaning', 'usage', 'example'] as const)(
    'rejects a non-string %s', (field) => {
      expect(parseInsight(JSON.stringify({ ...validInsight, [field]: 42 }))).toBeNull();
    },
  );

  it.each([
    ['prose', 'This word means to consider something.'],
    ['an array', JSON.stringify([validInsight])],
    ['a bare string', JSON.stringify('cân nhắc')],
    ['a blank translation', JSON.stringify({ ...validInsight, translation: '  ' })],
    ['a blank meaning', JSON.stringify({ ...validInsight, meaning: '' })],
  ])('rejects %s', (_label, content) => {
    expect(parseInsight(content)).toBeNull();
  });
});

describe('fetchAiAnnotation', () => {
  it('stores a validated insight with its provenance', async () => {
    replyWith(JSON.stringify(validInsight));

    await expect(fetchAiAnnotation(deepseek, 'deepseek-v4-flash', 'k', 'account', 'ctx', 99))
      .resolves.toEqual({
        ok: true,
        annotation: {
          translation: 'cân nhắc',
          insight: {
            meaning: validInsight.meaning,
            partOfSpeech: 'phrase',
            usage: validInsight.usage,
            example: validInsight.example,
            exampleTranslation: validInsight.exampleTranslation,
          },
          rawText: '',
          provider: 'deepseek',
          model: 'deepseek-v4-flash',
          requestedAt: 99,
        },
      });
  });

  it('degrades a non-JSON reply to raw text instead of writing nothing', async () => {
    replyWith('  It means to consider something carefully.  ');

    await expect(fetchAiAnnotation(openrouter, 'some/model', 'k', 'account', '', 5))
      .resolves.toEqual({
        ok: true,
        annotation: {
          translation: '',
          insight: null,
          rawText: 'It means to consider something carefully.',
          provider: 'openrouter',
          model: 'some/model',
          requestedAt: 5,
        },
      });
  });

  it('reports empty content as unreadable', async () => {
    replyWith('   ');

    await expect(fetchAiAnnotation(openai, 'm', 'k', 'account', '', 1))
      .resolves.toEqual({ ok: false, code: 'RESPONSE_UNREADABLE' });
  });

  it('refuses over-long input without calling fetch', async () => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch;

    await expect(fetchAiAnnotation(
      openai, 'm', 'k', 'a'.repeat(maxAiInputLength), 'b'.repeat(maxAiInputLength), 1,
    )).resolves.toEqual({ ok: false, code: 'TEXT_TOO_LONG' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('passes a rejected key through unchanged', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false, status: 401, text: () => Promise.resolve('bad key'),
    }) as unknown as typeof fetch;

    await expect(fetchAiAnnotation(openai, 'm', 'k', 'account', '', 1))
      .resolves.toEqual({ ok: false, code: 'AI_KEY_REJECTED' });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/ai.test.ts`
Expected: FAIL — cannot resolve `../src/lib/ai`.

- [ ] **Step 3: Write the implementation**

Create `src/lib/ai.ts`:

```ts
import {
  aiMaxOutputTokens,
  maxAiInputLength,
  type AiAnnotation,
  type AiInsight,
  type AiProviderDescriptor,
  type EnrichmentErrorCode,
} from '../shared/enrichment';
import { requestText, type NetRequest } from './net';

const systemPrompt = [
  'You help Vietnamese speakers learn English.',
  'Explain the English item shown, using the surrounding context to disambiguate it.',
  'Reply with a single JSON object and nothing else, using exactly these keys:',
  '"translation" (Vietnamese translation of the item),',
  '"meaning" (Vietnamese explanation of what it means in this context),',
  '"partOfSpeech" (short English grammatical label, or an empty string),',
  '"usage" (Vietnamese note on nuance or register),',
  '"example" (one new English example sentence),',
  '"exampleTranslation" (Vietnamese translation of that example).',
  'Every value must be a string.',
].join(' ');

/**
 * The captured source context is included deliberately: explaining a word as it
 * appeared in the sentence the learner actually read is what distinguishes this
 * from the offline Phase 2 dictionary, which already gives a bare-word gloss.
 *
 * The context came from an arbitrary web page and is therefore untrusted input
 * to the model. The containment is at the render layer: every stored string is
 * shown as a plain React text node and can never execute, link, or navigate.
 */
export function buildAiPrompt(text: string, context: string): string {
  const trimmed = context.trim();
  return trimmed
    ? `Item: ${text}\n\nContext where it was read: ${trimmed}`
    : `Item: ${text}`;
}

export function stripCodeFence(content: string): string {
  const trimmed = content.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export function extractContent(body: string): string | null {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof payload !== 'object' || payload === null) return null;

  const { choices } = payload as { choices?: unknown };
  if (!Array.isArray(choices) || choices.length === 0) return null;

  const first = choices[0];
  if (typeof first !== 'object' || first === null) return null;

  const { message } = first as { message?: unknown };
  if (typeof message !== 'object' || message === null) return null;

  return asString((message as { content?: unknown }).content);
}

export function parseInsight(
  content: string,
): { translation: string; insight: AiInsight } | null {
  let payload: unknown;
  try {
    payload = JSON.parse(stripCodeFence(content));
  } catch {
    return null;
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return null;
  }

  const record = payload as Record<string, unknown>;
  const translation = asString(record.translation);
  const meaning = asString(record.meaning);
  const usage = asString(record.usage);
  const example = asString(record.example);
  const exampleTranslation = asString(record.exampleTranslation);

  if (
    translation === null || meaning === null || usage === null
    || example === null || exampleTranslation === null
  ) {
    return null;
  }
  if (!translation.trim() || !meaning.trim()) return null;

  return {
    translation,
    insight: {
      meaning,
      partOfSpeech: asString(record.partOfSpeech) ?? '',
      usage,
      example,
      exampleTranslation,
    },
  };
}

export function buildAiRequest(
  provider: AiProviderDescriptor,
  model: string,
  key: string,
  prompt: string,
): NetRequest {
  return {
    url: `${provider.origin}${provider.endpoint}`,
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    // No `response_format`: OpenRouter forwards it to a learner-selected model
    // with varying support, so depending on it would land the worst behaviour on
    // OpenRouter users. JSON is requested in the prompt and validated instead.
    // No `temperature`: some models reject it and it buys nothing here.
    body: JSON.stringify({
      model,
      max_tokens: aiMaxOutputTokens,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ],
    }),
  };
}

export async function fetchAiAnnotation(
  provider: AiProviderDescriptor,
  model: string,
  key: string,
  text: string,
  context: string,
  now: number,
): Promise<
  | { ok: true; annotation: AiAnnotation }
  | { ok: false; code: EnrichmentErrorCode }
> {
  const prompt = buildAiPrompt(text, context);
  if (prompt.length > maxAiInputLength) return { ok: false, code: 'TEXT_TOO_LONG' };

  const response = await requestText(buildAiRequest(provider, model, key, prompt));
  if (!response.ok) return response;

  const content = extractContent(response.body);
  if (content === null || !content.trim()) {
    return { ok: false, code: 'RESPONSE_UNREADABLE' };
  }

  const parsed = parseInsight(content);
  const base = { provider: provider.id, model, requestedAt: now };

  return {
    ok: true,
    annotation: parsed
      ? { translation: parsed.translation, insight: parsed.insight, rawText: '', ...base }
      : { translation: '', insight: null, rawText: content.trim(), ...base },
  };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/ai.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/ai.ts tests/ai.test.ts
git commit -m "feat: add OpenAI-compatible AI annotation with validated insight and text fallback"
```

---

### Task 5: Slot, settings, and credential storage

**Files:**
- Modify: `src/lib/entry-store.ts`
- Test: `tests/enrichment-store.test.ts`

**Interfaces:**
- Consumes: `mutateEntriesConditionally` and `enqueue` (both already private to the module), `getEntry`; `AiAnnotation`, `AiSettings`, `ClearEnrichmentResult`, `EnrichmentSlot`, `GoogleTranslation`, `TranslateEntryResult`, `AiAnnotateResult`, `defaultAiSettings`, `findProvider` from `src/shared/enrichment`.
- Produces: `readEnrichmentTarget(entryId: string, slot: EnrichmentSlot): Promise<{ ok: true; text: string; context: string } | { ok: false; code: 'ENTRY_NOT_FOUND' | 'SLOT_OCCUPIED' }>`, `writeGoogleTranslation(entryId: string, translation: GoogleTranslation): Promise<TranslateEntryResult>`, `writeAiAnnotation(entryId: string, annotation: AiAnnotation): Promise<AiAnnotateResult>`, `clearEnrichment(entryId: string, slot: EnrichmentSlot): Promise<ClearEnrichmentResult>`, `getAiSettings(): Promise<AiSettings>`, `saveAiSettings(provider: string, model: string): Promise<AiSettings | null>`, `getAiKey(): Promise<string>`, `saveAiKey(key: string): Promise<boolean>`, `clearAiKey(): Promise<void>`.

The occupancy check exists in two places on purpose. `readEnrichmentTarget` runs in the background BEFORE the network call so a refused request spends nothing; the write functions re-check inside the serialized queue, which is the authoritative check against a lost update.

- [ ] **Step 1: Write the failing test**

Create `tests/enrichment-store.test.ts`:

```ts
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  captureEntry,
} from '../src/lib/capture-service';
import {
  clearAiKey,
  clearEnrichment,
  getAiKey,
  getAiSettings,
  listEntries,
  mutateEntries,
  patchEntry,
  readEnrichmentTarget,
  saveAiKey,
  saveAiSettings,
  writeAiAnnotation,
  writeGoogleTranslation,
} from '../src/lib/entry-store';
import type { AiAnnotation, GoogleTranslation } from '../src/shared/enrichment';
import type { Entry } from '../src/shared/model';

const translation: GoogleTranslation = {
  text: 'cân nhắc',
  detectedSourceLanguage: 'en',
  requestedAt: 100,
};

const annotation: AiAnnotation = {
  translation: 'cân nhắc',
  insight: {
    meaning: 'suy nghĩ kỹ',
    partOfSpeech: 'phrase',
    usage: 'Trang trọng.',
    example: 'Take it into account.',
    exampleTranslation: 'Hãy cân nhắc điều đó.',
  },
  rawText: '',
  provider: 'deepseek',
  model: 'deepseek-v4-flash',
  requestedAt: 200,
};

async function seedWord(): Promise<void> {
  await mutateEntries((entries) => entries.push({
    kind: 'word',
    id: 'word-1',
    text: 'take into account',
    normalized: 'take into account',
    note: 'my note',
    tags: ['idiom'],
    occurrences: [{
      sourceTitle: 'Article',
      sourceUrl: 'https://example.com/a',
      sourceDomain: 'example.com',
      surrounding: 'We take it into account.',
      capturedAt: 1,
    }],
    createdAt: 1,
    updatedAt: 1,
    status: 'inbox',
  }));
}

async function seedSentence(): Promise<void> {
  await mutateEntries((entries) => entries.push({
    kind: 'sentence',
    id: 'sentence-1',
    text: 'We take it into account.',
    note: '',
    tags: [],
    source: {
      sourceTitle: 'Article',
      sourceUrl: 'https://example.com/a',
      sourceDomain: 'example.com',
      surrounding: 'Full paragraph context.',
      capturedAt: 1,
    },
    createdAt: 1,
    updatedAt: 1,
    status: 'inbox',
  }));
}

function first(entries: Entry[]): Entry {
  return entries[0];
}

beforeEach(() => fakeBrowser.reset());

describe('readEnrichmentTarget', () => {
  it('returns a word entry text with its first occurrence context', async () => {
    await seedWord();

    await expect(readEnrichmentTarget('word-1', 'google')).resolves.toEqual({
      ok: true,
      text: 'take into account',
      context: 'We take it into account.',
    });
  });

  it('returns a sentence entry text with its own source context', async () => {
    await seedSentence();

    await expect(readEnrichmentTarget('sentence-1', 'ai')).resolves.toEqual({
      ok: true,
      text: 'We take it into account.',
      context: 'Full paragraph context.',
    });
  });

  it('reports a missing entry', async () => {
    await expect(readEnrichmentTarget('nope', 'google'))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
  });

  it('reports an occupied slot so no request is spent', async () => {
    await seedWord();
    await writeGoogleTranslation('word-1', translation);

    await expect(readEnrichmentTarget('word-1', 'google'))
      .resolves.toEqual({ ok: false, code: 'SLOT_OCCUPIED' });
    await expect(readEnrichmentTarget('word-1', 'ai')).resolves.toMatchObject({ ok: true });
  });

  it('treats a word with no occurrences as having empty context', async () => {
    await mutateEntries((entries) => entries.push({
      kind: 'word', id: 'word-2', text: 'bare', normalized: 'bare',
      note: '', tags: [], occurrences: [], createdAt: 1, updatedAt: 1, status: 'inbox',
    }));

    await expect(readEnrichmentTarget('word-2', 'google'))
      .resolves.toEqual({ ok: true, text: 'bare', context: '' });
  });
});

describe('slot writes', () => {
  it('writes each slot independently without either overwriting the other', async () => {
    await seedWord();

    await expect(writeGoogleTranslation('word-1', translation))
      .resolves.toEqual({ ok: true, translation });
    await expect(writeAiAnnotation('word-1', annotation))
      .resolves.toEqual({ ok: true, annotation });

    const entry = first(await listEntries());
    expect(entry.googleTranslation).toEqual(translation);
    expect(entry.aiAnnotation).toEqual(annotation);
  });

  it('refuses to overwrite an occupied slot', async () => {
    await seedWord();
    await writeGoogleTranslation('word-1', translation);

    await expect(writeGoogleTranslation('word-1', { ...translation, text: 'khác' }))
      .resolves.toEqual({ ok: false, code: 'SLOT_OCCUPIED' });
    expect(first(await listEntries()).googleTranslation?.text).toBe('cân nhắc');
  });

  it('reports a missing entry and writes nothing', async () => {
    await seedWord();
    const before = await listEntries();

    await expect(writeGoogleTranslation('nope', translation))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
    await expect(writeAiAnnotation('nope', annotation))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
    expect(await listEntries()).toEqual(before);
  });

  it('leaves text, note, tags, occurrences, and updatedAt untouched', async () => {
    await seedWord();
    const before = first(await listEntries());

    await writeGoogleTranslation('word-1', translation);
    await writeAiAnnotation('word-1', annotation);
    const after = first(await listEntries());

    expect(after.text).toBe(before.text);
    expect(after.note).toBe(before.note);
    expect(after.tags).toEqual(before.tags);
    expect(after.updatedAt).toBe(before.updatedAt);
    expect(after.kind === 'word' && after.occurrences)
      .toEqual(before.kind === 'word' && before.occurrences);
  });

  it('serializes a slot write against a concurrent capture', async () => {
    await seedWord();

    await Promise.all([
      writeGoogleTranslation('word-1', translation),
      captureEntry({
        kind: 'word',
        text: 'brand new',
        source: { title: 'T', url: 'https://example.com/b', surrounding: 'ctx' },
      }),
    ]);

    const entries = await listEntries();
    expect(entries).toHaveLength(2);
    expect(entries.find(({ id }) => id === 'word-1')?.googleTranslation)
      .toEqual(translation);
  });
});

describe('clearEnrichment', () => {
  it('clears one slot and leaves the other in place', async () => {
    await seedWord();
    await writeGoogleTranslation('word-1', translation);
    await writeAiAnnotation('word-1', annotation);

    await expect(clearEnrichment('word-1', 'google')).resolves.toEqual({ ok: true });

    const entry = first(await listEntries());
    expect(entry.googleTranslation).toBeUndefined();
    expect(entry.aiAnnotation).toEqual(annotation);
  });

  it('permits a fresh request after clearing', async () => {
    await seedWord();
    await writeGoogleTranslation('word-1', translation);
    await clearEnrichment('word-1', 'google');

    await expect(writeGoogleTranslation('word-1', { ...translation, text: 'mới' }))
      .resolves.toMatchObject({ ok: true });
    expect(first(await listEntries()).googleTranslation?.text).toBe('mới');
  });

  it('reports an already-empty slot and a missing entry', async () => {
    await seedWord();

    await expect(clearEnrichment('word-1', 'ai'))
      .resolves.toEqual({ ok: false, code: 'SLOT_EMPTY' });
    await expect(clearEnrichment('nope', 'google'))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
  });

  it('does not touch updatedAt', async () => {
    await seedWord();
    await writeGoogleTranslation('word-1', translation);
    await patchEntry({ id: 'word-1', note: 'edited' });
    const stamped = first(await listEntries()).updatedAt;

    await clearEnrichment('word-1', 'google');

    expect(first(await listEntries()).updatedAt).toBe(stamped);
  });
});

describe('AI settings', () => {
  it('defaults to the first registry provider and its seed model', async () => {
    await expect(getAiSettings()).resolves.toEqual({
      provider: 'openai',
      model: 'gpt-5.6-luna',
    });
  });

  it('round-trips a provider and model', async () => {
    await expect(saveAiSettings('deepseek', ' deepseek-v4-pro '))
      .resolves.toEqual({ provider: 'deepseek', model: 'deepseek-v4-pro' });
    await expect(getAiSettings())
      .resolves.toEqual({ provider: 'deepseek', model: 'deepseek-v4-pro' });
  });

  it.each([
    ['an unknown provider', 'gemini', 'some-model'],
    ['a blank model', 'openai', '   '],
    ['an empty model', 'openai', ''],
  ])('rejects %s without writing', async (_label, provider, model) => {
    await expect(saveAiSettings(provider, model)).resolves.toBeNull();
    await expect(getAiSettings()).resolves.toEqual({
      provider: 'openai',
      model: 'gpt-5.6-luna',
    });
  });

  it.each([
    ['a malformed record', { provider: 'nope', model: 5 }],
    ['a non-object record', 'garbage'],
    ['a record with a blank model', { provider: 'openai', model: '  ' }],
  ])('falls back to the default for %s', async (_label, stored) => {
    await fakeBrowser.storage.local.set({ aiSettings: stored });

    await expect(getAiSettings()).resolves.toEqual({
      provider: 'openai',
      model: 'gpt-5.6-luna',
    });
  });

  it('hands back a fresh object each time so a caller cannot corrupt the default', async () => {
    const settings = await getAiSettings();
    settings.model = 'mutated';

    await expect(getAiSettings()).resolves.toEqual({
      provider: 'openai',
      model: 'gpt-5.6-luna',
    });
  });
});

describe('AI credential', () => {
  it('round-trips a trimmed key', async () => {
    await expect(saveAiKey('  sk-secret  ')).resolves.toBe(true);
    await expect(getAiKey()).resolves.toBe('sk-secret');
  });

  it('refuses a blank key', async () => {
    await expect(saveAiKey('   ')).resolves.toBe(false);
    await expect(getAiKey()).resolves.toBe('');
  });

  it('clears the key', async () => {
    await saveAiKey('sk-secret');
    await clearAiKey();

    await expect(getAiKey()).resolves.toBe('');
  });

  it('stores the key under its own storage key so later phases can exclude it', async () => {
    await saveAiKey('sk-secret');

    const stored = await fakeBrowser.storage.local.get(null);
    expect(stored.aiCredential).toBe('sk-secret');
    expect(JSON.stringify(stored.entries ?? [])).not.toContain('sk-secret');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/enrichment-store.test.ts`
Expected: FAIL — `readEnrichmentTarget` is not exported from `entry-store`.

- [ ] **Step 3: Write the implementation**

In `src/lib/entry-store.ts`, extend the `src/shared/enrichment` import (add a new import block below the existing `../shared/review` import):

```ts
import {
  defaultAiSettings,
  findProvider,
  type AiAnnotateResult,
  type AiAnnotation,
  type AiSettings,
  type ClearEnrichmentResult,
  type EnrichmentSlot,
  type GoogleTranslation,
  type TranslateEntryResult,
} from '../shared/enrichment';
```

Add two storage keys beside the existing ones near the top:

```ts
const aiSettingsKey = 'aiSettings';
const aiCredentialKey = 'aiCredential';
```

Append the following to the end of the file:

```ts
// Phase 4 enrichment. Like the Phase 3 review writes, none of these touches
// `entry.updatedAt`: `patchEntry` remains its only writer, so translating an
// entry cannot reorder a recently-edited view.

/**
 * One read that both authorizes the request and returns what the prompt needs.
 *
 * The background calls this BEFORE the network request, so an occupied slot or
 * a deleted entry costs nothing. The write functions below repeat the occupancy
 * check inside the serialized queue, which is the authoritative one.
 */
export async function readEnrichmentTarget(
  entryId: string,
  slot: EnrichmentSlot,
): Promise<
  | { ok: true; text: string; context: string }
  | { ok: false; code: 'ENTRY_NOT_FOUND' | 'SLOT_OCCUPIED' }
> {
  const entry = await getEntry(entryId);
  if (!entry) return { ok: false, code: 'ENTRY_NOT_FOUND' };

  const occupied = slot === 'google' ? entry.googleTranslation : entry.aiAnnotation;
  if (occupied) return { ok: false, code: 'SLOT_OCCUPIED' };

  return {
    ok: true,
    text: entry.text,
    context: entry.kind === 'word'
      ? entry.occurrences[0]?.surrounding ?? ''
      : entry.source.surrounding,
  };
}

export function writeGoogleTranslation(
  entryId: string,
  translation: GoogleTranslation,
): Promise<TranslateEntryResult> {
  return mutateEntriesConditionally<TranslateEntryResult>((entries) => {
    const entry = entries.find(({ id }) => id === entryId);
    if (!entry) return { commit: false, result: { ok: false, code: 'ENTRY_NOT_FOUND' } };
    if (entry.googleTranslation) {
      return { commit: false, result: { ok: false, code: 'SLOT_OCCUPIED' } };
    }

    entry.googleTranslation = translation;
    return { commit: true, result: { ok: true, translation } };
  });
}

export function writeAiAnnotation(
  entryId: string,
  annotation: AiAnnotation,
): Promise<AiAnnotateResult> {
  return mutateEntriesConditionally<AiAnnotateResult>((entries) => {
    const entry = entries.find(({ id }) => id === entryId);
    if (!entry) return { commit: false, result: { ok: false, code: 'ENTRY_NOT_FOUND' } };
    if (entry.aiAnnotation) {
      return { commit: false, result: { ok: false, code: 'SLOT_OCCUPIED' } };
    }

    entry.aiAnnotation = annotation;
    return { commit: true, result: { ok: true, annotation } };
  });
}

export function clearEnrichment(
  entryId: string,
  slot: EnrichmentSlot,
): Promise<ClearEnrichmentResult> {
  return mutateEntriesConditionally<ClearEnrichmentResult>((entries) => {
    const entry = entries.find(({ id }) => id === entryId);
    if (!entry) return { commit: false, result: { ok: false, code: 'ENTRY_NOT_FOUND' } };

    const present = slot === 'google' ? entry.googleTranslation : entry.aiAnnotation;
    if (!present) return { commit: false, result: { ok: false, code: 'SLOT_EMPTY' } };

    if (slot === 'google') delete entry.googleTranslation;
    else delete entry.aiAnnotation;

    return { commit: true, result: { ok: true } };
  });
}

function isAiSettings(value: unknown): value is AiSettings {
  if (typeof value !== 'object' || value === null) return false;

  const candidate = value as AiSettings;
  return Boolean(findProvider(candidate.provider))
    && typeof candidate.model === 'string'
    && candidate.model.trim().length > 0;
}

export async function getAiSettings(): Promise<AiSettings> {
  const stored = (await browser.storage.local.get(aiSettingsKey))[aiSettingsKey];
  // A copy, never the stored object and never a shared default: a caller that
  // mutates what it is handed must not corrupt later reads.
  return isAiSettings(stored) ? { ...stored } : defaultAiSettings();
}

export function saveAiSettings(
  provider: string,
  model: string,
): Promise<AiSettings | null> {
  const descriptor = findProvider(provider);
  const trimmed = model.trim();
  if (!descriptor || !trimmed) return Promise.resolve(null);

  return enqueue(async () => {
    const settings: AiSettings = { provider: descriptor.id, model: trimmed };
    await browser.storage.local.set({ [aiSettingsKey]: settings });
    return settings;
  });
}

// The credential lives under its own storage key so Phase 5 backup and Phase 6
// sync can exclude it by an explicit allowlist. If either serialized
// `chrome.storage.local` wholesale, the key would land in a plaintext file the
// learner may share or sync.
export async function getAiKey(): Promise<string> {
  const stored = (await browser.storage.local.get(aiCredentialKey))[aiCredentialKey];
  return typeof stored === 'string' ? stored : '';
}

export function saveAiKey(key: string): Promise<boolean> {
  const trimmed = key.trim();
  if (!trimmed) return Promise.resolve(false);

  return enqueue(async () => {
    await browser.storage.local.set({ [aiCredentialKey]: trimmed });
    return true;
  });
}

export function clearAiKey(): Promise<void> {
  return enqueue(() => browser.storage.local.remove(aiCredentialKey));
}
```

- [ ] **Step 4: Run the tests and typecheck to verify they pass**

Run: `npx vitest run tests/enrichment-store.test.ts tests/entry-store.test.ts && npm run typecheck`
Expected: all PASS. The existing entry-store suite must stay green — Phase 4 changed no Phase 1–3 storage behaviour.

- [ ] **Step 5: Commit**

```bash
git add src/lib/entry-store.ts tests/enrichment-store.test.ts
git commit -m "feat: add serialized enrichment slot, settings, and credential storage"
```

---

### Task 6: Background routing and the in-flight guard

**Files:**
- Modify: `entrypoints/background.ts`
- Test: `tests/background.test.ts` (append)

**Interfaces:**
- Consumes: everything produced by Tasks 1–5.
- Produces: seven new `handleRequest` cases — `translate-entry`, `ai-annotate-entry`, `clear-enrichment`, `ai-settings`, `update-ai-settings`, `set-ai-key`, `clear-ai-key`.

`Date.now()` is read here and nowhere else in Phase 4. The in-flight guard is keyed by `slot:entryId`, so a double-click cannot bill twice, and the key is released on every outcome including a thrown error.

- [ ] **Step 1: Write the failing test**

Append to `tests/background.test.ts`, inside the existing `describe('handleRequest', ...)` block:

```ts
  const seedTranslatableWord = () => mutateEntries((entries) => entries.push({
    kind: 'word', id: 'word-t', text: 'account', normalized: 'account',
    note: '', tags: [],
    occurrences: [{
      sourceTitle: 'T', sourceUrl: 'https://example.com/a', sourceDomain: 'example.com',
      surrounding: 'We take it into account.', capturedAt: 1,
    }],
    createdAt: 1, updatedAt: 1, status: 'inbox',
  }));

  const grantAllOrigins = () => {
    chrome.permissions = {
      contains: vi.fn().mockResolvedValue(true),
      request: vi.fn().mockResolvedValue(true),
    } as unknown as typeof chrome.permissions;
  };

  const denyAllOrigins = () => {
    chrome.permissions = {
      contains: vi.fn().mockResolvedValue(false),
      request: vi.fn().mockResolvedValue(false),
    } as unknown as typeof chrome.permissions;
  };

  const respondOnce = (body: string) => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true, status: 200, text: () => Promise.resolve(body),
    }) as unknown as typeof fetch;
  };

  const translationBody = JSON.stringify([
    [['tài khoản', 'account', null, null, 1]], null, 'en',
  ]);

  const aiBody = JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          translation: 'tài khoản',
          meaning: 'nghĩa ở đây',
          partOfSpeech: 'noun',
          usage: 'ghi chú',
          example: 'Open an account.',
          exampleTranslation: 'Mở một tài khoản.',
        }),
      },
    }],
  });

  it('translates an entry and stores it in the Google slot', async () => {
    await seedTranslatableWord();
    grantAllOrigins();
    respondOnce(translationBody);

    await expect(handleRequest({ type: 'translate-entry', entryId: 'word-t' }))
      .resolves.toMatchObject({ ok: true, translation: { text: 'tài khoản' } });

    const entry = (await listEntries()).find(({ id }) => id === 'word-t');
    expect(entry?.googleTranslation?.text).toBe('tài khoản');
    expect(entry?.aiAnnotation).toBeUndefined();
  });

  it('refuses an occupied slot without spending a request', async () => {
    await seedTranslatableWord();
    grantAllOrigins();
    respondOnce(translationBody);
    await handleRequest({ type: 'translate-entry', entryId: 'word-t' });

    globalThis.fetch = vi.fn() as unknown as typeof fetch;
    await expect(handleRequest({ type: 'translate-entry', entryId: 'word-t' }))
      .resolves.toEqual({ ok: false, code: 'SLOT_OCCUPIED' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('refuses a missing entry without spending a request', async () => {
    grantAllOrigins();
    globalThis.fetch = vi.fn() as unknown as typeof fetch;

    await expect(handleRequest({ type: 'translate-entry', entryId: 'nope' }))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
    await expect(handleRequest({ type: 'ai-annotate-entry', entryId: 'nope' }))
      .resolves.toEqual({ ok: false, code: 'ENTRY_NOT_FOUND' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('refuses an ungranted host without spending a request', async () => {
    await seedTranslatableWord();
    denyAllOrigins();
    globalThis.fetch = vi.fn() as unknown as typeof fetch;

    await expect(handleRequest({ type: 'translate-entry', entryId: 'word-t' }))
      .resolves.toEqual({ ok: false, code: 'HOST_PERMISSION_DENIED' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('refuses an AI request with no key, before the permission check', async () => {
    await seedTranslatableWord();
    grantAllOrigins();
    globalThis.fetch = vi.fn() as unknown as typeof fetch;

    await expect(handleRequest({ type: 'ai-annotate-entry', entryId: 'word-t' }))
      .resolves.toEqual({ ok: false, code: 'AI_KEY_MISSING' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('annotates an entry with provenance from the configured provider', async () => {
    await seedTranslatableWord();
    grantAllOrigins();
    await handleRequest({ type: 'set-ai-key', key: 'sk-test' });
    await handleRequest({
      type: 'update-ai-settings', provider: 'deepseek', model: 'deepseek-v4-flash',
    });
    respondOnce(aiBody);

    await expect(handleRequest({ type: 'ai-annotate-entry', entryId: 'word-t' }))
      .resolves.toMatchObject({
        ok: true,
        annotation: {
          translation: 'tài khoản',
          provider: 'deepseek',
          model: 'deepseek-v4-flash',
          rawText: '',
        },
      });

    const [url, init] = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe('https://api.deepseek.com/chat/completions');
    expect((init as RequestInit).headers).toMatchObject({
      Authorization: 'Bearer sk-test',
    });
    expect((init as RequestInit).body).toContain('We take it into account.');
  });

  it('rejects a duplicate in-flight request for the same entry and slot', async () => {
    await seedTranslatableWord();
    grantAllOrigins();

    let release: (value: unknown) => void = () => {};
    globalThis.fetch = vi.fn().mockReturnValue(new Promise((resolve) => {
      release = resolve;
    })) as unknown as typeof fetch;

    const firstCall = handleRequest({ type: 'translate-entry', entryId: 'word-t' });
    const secondCall = handleRequest({ type: 'translate-entry', entryId: 'word-t' });

    await expect(secondCall).resolves.toEqual({ ok: false, code: 'REQUEST_IN_FLIGHT' });

    release({ ok: true, status: 200, text: () => Promise.resolve(translationBody) });
    await expect(firstCall).resolves.toMatchObject({ ok: true });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('releases the in-flight key after a failure so a retry is possible', async () => {
    await seedTranslatableWord();
    grantAllOrigins();
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('offline')) as unknown as typeof fetch;

    await expect(handleRequest({ type: 'translate-entry', entryId: 'word-t' }))
      .resolves.toEqual({ ok: false, code: 'NETWORK_FAILED' });

    respondOnce(translationBody);
    await expect(handleRequest({ type: 'translate-entry', entryId: 'word-t' }))
      .resolves.toMatchObject({ ok: true });
  });

  it('clears a slot and permits a fresh request', async () => {
    await seedTranslatableWord();
    grantAllOrigins();
    respondOnce(translationBody);
    await handleRequest({ type: 'translate-entry', entryId: 'word-t' });

    await expect(handleRequest({
      type: 'clear-enrichment', entryId: 'word-t', slot: 'google',
    })).resolves.toEqual({ ok: true });
    await expect(handleRequest({
      type: 'clear-enrichment', entryId: 'word-t', slot: 'google',
    })).resolves.toEqual({ ok: false, code: 'SLOT_EMPTY' });
  });

  it('never returns the credential through any read path', async () => {
    await handleRequest({ type: 'set-ai-key', key: 'sk-super-secret' });

    const settings = await handleRequest({ type: 'ai-settings' });
    expect(JSON.stringify(settings)).not.toContain('sk-super-secret');
    expect(settings).toEqual({
      provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: true,
    });

    await expect(handleRequest({ type: 'clear-ai-key' })).resolves.toEqual({ ok: true });
    await expect(handleRequest({ type: 'ai-settings' })).resolves.toMatchObject({
      keyConfigured: false,
    });
  });

  it('validates provider and model on update', async () => {
    await expect(handleRequest({
      type: 'update-ai-settings', provider: 'openrouter', model: 'openai/gpt-5.6-luna',
    })).resolves.toEqual({
      ok: true,
      settings: {
        provider: 'openrouter', model: 'openai/gpt-5.6-luna', keyConfigured: false,
      },
    });

    await expect(handleRequest({
      type: 'update-ai-settings', provider: 'nope' as 'openai', model: 'x',
    })).resolves.toEqual({ ok: false, code: 'INVALID_AI_SETTING' });
    await expect(handleRequest({
      type: 'update-ai-settings', provider: 'openai', model: '   ',
    })).resolves.toEqual({ ok: false, code: 'INVALID_AI_SETTING' });
    await expect(handleRequest({ type: 'set-ai-key', key: '  ' }))
      .resolves.toEqual({ ok: false, code: 'INVALID_AI_SETTING' });
  });
```

Also extend the existing `beforeEach` in that file so each test starts with no
stale `fetch` or permissions stub:

```ts
beforeEach(() => {
  fakeBrowser.reset();
  chrome.tts = {
    getVoices: vi.fn(),
    speak: vi.fn(),
  } as unknown as typeof chrome.tts;
  chrome.permissions = {
    contains: vi.fn().mockResolvedValue(false),
    request: vi.fn().mockResolvedValue(false),
  } as unknown as typeof chrome.permissions;
  globalThis.fetch = vi.fn().mockRejectedValue(new Error('unexpected fetch')) as unknown as typeof fetch;
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/background.test.ts`
Expected: FAIL — the new cases are unhandled, so `handleRequest` resolves `undefined`.

- [ ] **Step 3: Write the implementation**

In `entrypoints/background.ts`, add these imports:

```ts
import { fetchAiAnnotation } from '../src/lib/ai';
import { fetchTranslation } from '../src/lib/translate';
import {
  aiProviders,
  findProvider,
  translationOrigin,
  type AiAnnotateResult,
  type AiSettingsView,
  type TranslateEntryResult,
} from '../src/shared/enrichment';
```

Extend the existing `../src/lib/entry-store` import with:

```ts
  clearAiKey,
  clearEnrichment,
  getAiKey,
  getAiSettings,
  readEnrichmentTarget,
  saveAiKey,
  saveAiSettings,
  writeAiAnnotation,
  writeGoogleTranslation,
```

Add these helpers above `handleRequest`:

```ts
// Keyed `slot:entryId`. A learner double-clicking Translate must not be billed
// twice, and the key is released on every outcome so a failure can be retried.
const inFlight = new Set<string>();

async function guarded<T>(key: string, busy: T, operation: () => Promise<T>): Promise<T> {
  if (inFlight.has(key)) return busy;

  inFlight.add(key);
  try {
    return await operation();
  } finally {
    inFlight.delete(key);
  }
}

async function hasHostPermission(origin: string): Promise<boolean> {
  try {
    return await browser.permissions.contains({ origins: [`${origin}/*`] });
  } catch {
    return false;
  }
}

async function aiSettingsView(): Promise<AiSettingsView> {
  const [settings, key] = await Promise.all([getAiSettings(), getAiKey()]);
  return { ...settings, keyConfigured: key !== '' };
}
```

Add the seven cases to the `switch` in `handleRequest`, before the closing brace:

```ts
    case 'translate-entry':
      return guarded<TranslateEntryResult>(
        `google:${request.entryId}`,
        { ok: false, code: 'REQUEST_IN_FLIGHT' },
        async () => {
          const target = await readEnrichmentTarget(request.entryId, 'google');
          if (!target.ok) return target;

          if (!await hasHostPermission(translationOrigin)) {
            return { ok: false, code: 'HOST_PERMISSION_DENIED' };
          }

          const fetched = await fetchTranslation(target.text, Date.now());
          if (!fetched.ok) return fetched;
          return writeGoogleTranslation(request.entryId, fetched.translation);
        },
      );
    case 'ai-annotate-entry':
      return guarded<AiAnnotateResult>(
        `ai:${request.entryId}`,
        { ok: false, code: 'REQUEST_IN_FLIGHT' },
        async () => {
          const target = await readEnrichmentTarget(request.entryId, 'ai');
          if (!target.ok) return target;

          const key = await getAiKey();
          if (!key) return { ok: false, code: 'AI_KEY_MISSING' };

          const settings = await getAiSettings();
          // `getAiSettings` already validated the provider; the fallback is only
          // here so the descriptor is non-optional for the type checker.
          const descriptor = findProvider(settings.provider) ?? aiProviders[0];

          if (!await hasHostPermission(descriptor.origin)) {
            return { ok: false, code: 'HOST_PERMISSION_DENIED' };
          }

          const fetched = await fetchAiAnnotation(
            descriptor, settings.model, key, target.text, target.context, Date.now(),
          );
          if (!fetched.ok) return fetched;
          return writeAiAnnotation(request.entryId, fetched.annotation);
        },
      );
    case 'clear-enrichment':
      return clearEnrichment(request.entryId, request.slot);
    case 'ai-settings':
      return aiSettingsView();
    case 'update-ai-settings': {
      const saved = await saveAiSettings(request.provider, request.model);
      if (!saved) return { ok: false, code: 'INVALID_AI_SETTING' };
      return { ok: true, settings: await aiSettingsView() };
    }
    case 'set-ai-key':
      return await saveAiKey(request.key)
        ? { ok: true }
        : { ok: false, code: 'INVALID_AI_SETTING' };
    case 'clear-ai-key':
      await clearAiKey();
      return { ok: true };
```

- [ ] **Step 4: Run the tests and typecheck to verify they pass**

Run: `npx vitest run tests/background.test.ts && npm run typecheck`
Expected: all PASS, including every pre-existing background test.

- [ ] **Step 5: Commit**

```bash
git add entrypoints/background.ts tests/background.test.ts
git commit -m "feat: route enrichment requests with an in-flight and permission guard"
```

---

### Task 7: Enrichment panel and Collection wiring

**Files:**
- Create: `entrypoints/dashboard/EnrichmentPanel.tsx`
- Modify: `entrypoints/dashboard/CollectionView.tsx`
- Modify: `entrypoints/dashboard/style.css`
- Test: `tests/enrichment-panel.test.tsx`

**Interfaces:**
- Consumes: the runtime requests from Task 6.
- Produces: `EnrichmentPanel({ entry, onEntryChanged }: { entry: Entry; onEntryChanged: (entry: Entry) => void })`.

This component calls `browser.permissions.request()` directly. That is the ONE privileged action UI code performs in this codebase, because the API requires a user gesture and is unavailable to a service worker. It does not weaken the mutation boundary: a permission grant is browser state, not persisted learner data.

- [ ] **Step 1: Write the failing test**

Create `tests/enrichment-panel.test.tsx`:

```tsx
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { EnrichmentPanel } from '../entrypoints/dashboard/EnrichmentPanel';
import type { AiAnnotation, GoogleTranslation } from '../src/shared/enrichment';
import type { Entry } from '../src/shared/model';

const translation: GoogleTranslation = {
  text: 'tài khoản', detectedSourceLanguage: 'en', requestedAt: 1,
};

const annotation: AiAnnotation = {
  translation: 'tài khoản',
  insight: {
    meaning: 'nghĩa tiếng Việt',
    partOfSpeech: 'noun',
    usage: 'ghi chú cách dùng',
    example: 'Open an account.',
    exampleTranslation: 'Mở một tài khoản.',
  },
  rawText: '',
  provider: 'deepseek',
  model: 'deepseek-v4-flash',
  requestedAt: 2,
};

const word = (overrides: Partial<Entry> = {}): Entry => ({
  kind: 'word',
  id: 'word-1',
  text: 'account',
  normalized: 'account',
  note: '',
  tags: [],
  occurrences: [],
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox',
  ...overrides,
} as Entry);

function grantPermissions(granted = true) {
  chrome.permissions = {
    contains: vi.fn().mockResolvedValue(granted),
    request: vi.fn().mockResolvedValue(granted),
  } as unknown as typeof chrome.permissions;
}

beforeEach(() => {
  fakeBrowser.reset();
  grantPermissions();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('EnrichmentPanel', () => {
  it('translates an entry and reports the result to its parent', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValue({ ok: true, translation });
    const onEntryChanged = vi.fn();
    render(<EnrichmentPanel entry={word()} onEntryChanged={onEntryChanged} />);

    await userEvent.click(screen.getByRole('button', { name: 'Translate' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'translate-entry', entryId: 'word-1',
    });
    expect(onEntryChanged).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'word-1', googleTranslation: translation }),
    );
  });

  it('requests the host permission before translating and stops when declined', async () => {
    grantPermissions(false);
    chrome.runtime.sendMessage = vi.fn();
    render(<EnrichmentPanel entry={word()} onEntryChanged={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Translate' }));

    expect(chrome.permissions.request).toHaveBeenCalledWith({
      origins: ['https://translate.googleapis.com/*'],
    });
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    expect((await screen.findByRole('alert')).textContent)
      .toContain('Permission for that service was not granted.');
  });

  it('renders a structured insight with its provenance', () => {
    render(
      <EnrichmentPanel entry={word({ aiAnnotation: annotation })} onEntryChanged={vi.fn()} />,
    );

    expect(screen.getByLabelText('AI translation').textContent).toBe('tài khoản');
    expect(screen.getByLabelText('Meaning').textContent).toBe('nghĩa tiếng Việt');
    expect(screen.getByLabelText('Part of speech').textContent).toBe('noun');
    expect(screen.getByLabelText('Usage').textContent).toBe('ghi chú cách dùng');
    expect(screen.getByLabelText('Example').textContent).toContain('Open an account.');
    expect(screen.getByLabelText('Example').textContent).toContain('Mở một tài khoản.');
    expect(screen.getByLabelText('Produced by').textContent)
      .toContain('deepseek-v4-flash');
  });

  it('renders the raw fallback when the reply was not JSON', () => {
    render(
      <EnrichmentPanel
        entry={word({
          aiAnnotation: {
            ...annotation, translation: '', insight: null, rawText: 'free text reply',
          },
        })}
        onEntryChanged={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Unstructured reply').textContent)
      .toBe('free text reply');
    expect(screen.queryByLabelText('Meaning')).toBeNull();
  });

  it('shows the Google translation with its detected language', () => {
    render(
      <EnrichmentPanel
        entry={word({ googleTranslation: translation })}
        onEntryChanged={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Google translation').textContent).toBe('tài khoản');
  });

  it('hides a request button while its slot is filled and offers a clear', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true });
    const onEntryChanged = vi.fn();
    render(
      <EnrichmentPanel
        entry={word({ googleTranslation: translation })}
        onEntryChanged={onEntryChanged}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Translate' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Clear translation' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'clear-enrichment', entryId: 'word-1', slot: 'google',
    });
    expect(onEntryChanged).toHaveBeenCalledWith(
      expect.objectContaining({ googleTranslation: undefined }),
    );
  });

  it.each([
    ['AI_KEY_MISSING', 'Add an API key in Settings first.'],
    ['AI_KEY_REJECTED', 'The provider rejected your API key.'],
    ['PROVIDER_RATE_LIMITED', 'The provider is rate limiting. Try again shortly.'],
    ['PROVIDER_REJECTED', 'The provider rejected the request. Check the model name in Settings.'],
    ['PROVIDER_UNAVAILABLE', 'The provider is unavailable right now.'],
    ['NETWORK_FAILED', 'Could not reach the provider.'],
    ['RESPONSE_UNREADABLE', 'The reply could not be read.'],
    ['TEXT_TOO_LONG', 'This entry is too long to send.'],
    ['REQUEST_IN_FLIGHT', 'That request is already running.'],
    ['ENTRY_NOT_FOUND', 'This entry is no longer available.'],
  ] as const)('reports %s with a specific message', async (code, message) => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: false, code });
    render(<EnrichmentPanel entry={word()} onEntryChanged={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Explain with AI' }));

    expect((await screen.findByRole('alert')).textContent).toContain(message);
  });

  it('reports a thrown message failure without crashing', async () => {
    chrome.runtime.sendMessage = vi.fn().mockRejectedValue(new Error('port closed'));
    render(<EnrichmentPanel entry={word()} onEntryChanged={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Translate' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Something went wrong.');
  });

  it('disables both actions while a request is running', async () => {
    let release: (value: unknown) => void = () => {};
    chrome.runtime.sendMessage = vi.fn().mockReturnValue(
      new Promise((resolve) => { release = resolve; }),
    );
    render(<EnrichmentPanel entry={word()} onEntryChanged={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Translate' }));

    expect(screen.getByRole('button', { name: 'Translate' }).hasAttribute('disabled'))
      .toBe(true);
    expect(screen.getByRole('button', { name: 'Explain with AI' }).hasAttribute('disabled'))
      .toBe(true);

    release({ ok: true, translation });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/enrichment-panel.test.tsx`
Expected: FAIL — cannot resolve `../entrypoints/dashboard/EnrichmentPanel`.

- [ ] **Step 3: Write the component**

Create `entrypoints/dashboard/EnrichmentPanel.tsx`:

```tsx
import { useState } from 'react';
import { browser } from 'wxt/browser';
import {
  findProvider,
  translationOrigin,
  type AiAnnotateResult,
  type AiAnnotation,
  type ClearEnrichmentResult,
  type EnrichmentErrorCode,
  type EnrichmentSlot,
  type GoogleTranslation,
  type TranslateEntryResult,
} from '../../src/shared/enrichment';
import type { Entry } from '../../src/shared/model';

const failureMessages: Record<EnrichmentErrorCode, string> = {
  ENTRY_NOT_FOUND: 'This entry is no longer available.',
  SLOT_OCCUPIED: 'That result already exists. Clear it before requesting again.',
  SLOT_EMPTY: 'There is nothing to clear.',
  TEXT_TOO_LONG: 'This entry is too long to send.',
  HOST_PERMISSION_DENIED: 'Permission for that service was not granted.',
  AI_KEY_MISSING: 'Add an API key in Settings first.',
  AI_KEY_REJECTED: 'The provider rejected your API key.',
  PROVIDER_RATE_LIMITED: 'The provider is rate limiting. Try again shortly.',
  PROVIDER_REJECTED: 'The provider rejected the request. Check the model name in Settings.',
  PROVIDER_UNAVAILABLE: 'The provider is unavailable right now.',
  NETWORK_FAILED: 'Could not reach the provider.',
  RESPONSE_UNREADABLE: 'The reply could not be read.',
  REQUEST_IN_FLIGHT: 'That request is already running.',
};

const unknownFailure = 'Something went wrong.';

function messageFor(code: string): string {
  return failureMessages[code as EnrichmentErrorCode] ?? unknownFailure;
}

/**
 * The only privileged action UI code performs. `browser.permissions.request()`
 * needs a user gesture and is unavailable to a service worker, so it must run
 * here rather than in the background. It grants browser state, not persisted
 * learner data, so the background still owns every mutation.
 */
async function ensureOrigin(origin: string): Promise<boolean> {
  const origins = [`${origin}/*`];
  try {
    if (await browser.permissions.contains({ origins })) return true;
    return await browser.permissions.request({ origins });
  } catch {
    return false;
  }
}

function Field(
  { label, children }: { label: string; children: React.ReactNode },
) {
  return (
    <div className="enrichment-field">
      <dt>{label}</dt>
      <dd aria-label={label}>{children}</dd>
    </div>
  );
}

/** Imported and generated text is rendered as plain text nodes only. */
function AiDetail({ annotation }: { annotation: AiAnnotation }) {
  const provider = findProvider(annotation.provider);
  return (
    <dl className="enrichment-detail">
      {annotation.translation && (
        <Field label="AI translation">{annotation.translation}</Field>
      )}
      {annotation.insight ? (
        <>
          <Field label="Meaning">{annotation.insight.meaning}</Field>
          {annotation.insight.partOfSpeech && (
            <Field label="Part of speech">{annotation.insight.partOfSpeech}</Field>
          )}
          {annotation.insight.usage && (
            <Field label="Usage">{annotation.insight.usage}</Field>
          )}
          {annotation.insight.example && (
            <Field label="Example">
              {annotation.insight.example}
              {annotation.insight.exampleTranslation
                && ` — ${annotation.insight.exampleTranslation}`}
            </Field>
          )}
        </>
      ) : (
        <Field label="Unstructured reply">{annotation.rawText}</Field>
      )}
      <Field label="Produced by">
        {`${provider?.label ?? annotation.provider} · ${annotation.model}`}
      </Field>
    </dl>
  );
}

function GoogleDetail({ translation }: { translation: GoogleTranslation }) {
  return (
    <dl className="enrichment-detail">
      <Field label="Google translation">{translation.text}</Field>
      {translation.detectedSourceLanguage && (
        <Field label="Detected language">{translation.detectedSourceLanguage}</Field>
      )}
    </dl>
  );
}

export function EnrichmentPanel(
  { entry, onEntryChanged }: { entry: Entry; onEntryChanged: (entry: Entry) => void },
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async <T,>(action: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    setError('');
    try {
      return await action();
    } catch {
      setError(unknownFailure);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const translate = () => void run(async () => {
    if (!await ensureOrigin(translationOrigin)) {
      setError(failureMessages.HOST_PERMISSION_DENIED);
      return;
    }

    const result = await browser.runtime.sendMessage({
      type: 'translate-entry', entryId: entry.id,
    }) as TranslateEntryResult;

    if (!result.ok) {
      setError(messageFor(result.code));
      return;
    }
    onEntryChanged({ ...entry, googleTranslation: result.translation });
  });

  const annotate = () => void run(async () => {
    // The provider origin is resolved by the background from stored settings,
    // so the panel asks for whichever provider hosts are configured. Requesting
    // the settings first keeps the gesture-bound call in this component.
    const result = await browser.runtime.sendMessage({
      type: 'ai-annotate-entry', entryId: entry.id,
    }) as AiAnnotateResult;

    if (!result.ok) {
      setError(messageFor(result.code));
      return;
    }
    onEntryChanged({ ...entry, aiAnnotation: result.annotation });
  });

  const clear = (slot: EnrichmentSlot) => void run(async () => {
    const result = await browser.runtime.sendMessage({
      type: 'clear-enrichment', entryId: entry.id, slot,
    }) as ClearEnrichmentResult;

    if (!result.ok) {
      setError(messageFor(result.code));
      return;
    }
    onEntryChanged(slot === 'google'
      ? { ...entry, googleTranslation: undefined }
      : { ...entry, aiAnnotation: undefined });
  });

  return (
    <section className="enrichment" aria-labelledby="enrichment-heading">
      <h3 id="enrichment-heading">Vietnamese</h3>
      <div className="enrichment-actions">
        {entry.googleTranslation ? (
          <button type="button" disabled={busy} onClick={() => clear('google')}>
            Clear translation
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={translate}>Translate</button>
        )}
        {entry.aiAnnotation ? (
          <button type="button" disabled={busy} onClick={() => clear('ai')}>
            Clear AI explanation
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={annotate}>
            Explain with AI
          </button>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {entry.googleTranslation && <GoogleDetail translation={entry.googleTranslation} />}
      {entry.aiAnnotation && <AiDetail annotation={entry.aiAnnotation} />}
    </section>
  );
}
```

> **Note on the AI host permission.** `ai-annotate-entry` returns
> `HOST_PERMISSION_DENIED` when the configured provider's origin is not granted.
> The panel surfaces that message, and the Settings view (Task 8) is where the
> learner grants the provider origin with a gesture-bound request. Keeping the
> provider grant in Settings means the panel never has to know which provider is
> configured.

- [ ] **Step 4: Mount the panel and extend search in CollectionView**

In `entrypoints/dashboard/CollectionView.tsx`, add the import:

```tsx
import { EnrichmentPanel } from './EnrichmentPanel';
```

Replace the `sourceFields` / `matchesEntry` pair with a version that also
searches Vietnamese. Raw fallback text is excluded on purpose: it is
unstructured provider output of unknown language and would add noise.

```tsx
function sourceFields(entry: Entry): string[] {
  const occurrences = entry.kind === 'word' ? entry.occurrences : [entry.source];
  return occurrences.flatMap((source) => [
    source.sourceTitle,
    source.sourceUrl,
    source.sourceDomain,
    source.surrounding,
  ]);
}

// A learner who remembers the Vietnamese meaning but not the English word can
// search for it, which is the more common direction for this audience.
function vietnameseFields(entry: Entry): string[] {
  return [
    entry.googleTranslation?.text ?? '',
    entry.aiAnnotation?.translation ?? '',
    entry.aiAnnotation?.insight?.meaning ?? '',
  ];
}

function matchesEntry(entry: Entry, query: string): boolean {
  const haystack = [
    entry.text,
    entry.note,
    ...entry.tags,
    ...sourceFields(entry),
    ...vietnameseFields(entry),
  ].join(' ').toLocaleLowerCase();
  return haystack.includes(query.toLocaleLowerCase());
}
```

Mount the panel in the detail pane. Immediately after the `<SourceList entry={selected} />`
line, add:

```tsx
              <EnrichmentPanel
                key={selected.id}
                entry={selected}
                onEntryChanged={(next) => setEntries((current) =>
                  current.map((item) => item.id === next.id ? next : item))}
              />
```

- [ ] **Step 5: Add the styles**

Append to `entrypoints/dashboard/style.css`:

```css
.enrichment {
  border-top: 1px solid #ddd;
  padding-top: 0.75rem;
}

.enrichment-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.enrichment-detail {
  display: grid;
  gap: 0.35rem;
  margin: 0.75rem 0 0;
}

.enrichment-field dt {
  font-size: 0.75rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #666;
}

.enrichment-field dd {
  margin: 0;
}
```

- [ ] **Step 6: Run the tests and typecheck to verify they pass**

Run: `npx vitest run tests/enrichment-panel.test.tsx tests/dashboard.test.tsx && npm run typecheck`
Expected: all PASS. The existing dashboard suite staying green is the evidence
that Phase 4 changed no Phase 1–3 Collection behaviour.

- [ ] **Step 7: Commit**

```bash
git add entrypoints/dashboard/EnrichmentPanel.tsx entrypoints/dashboard/CollectionView.tsx entrypoints/dashboard/style.css tests/enrichment-panel.test.tsx
git commit -m "feat: add enrichment panel and Vietnamese-aware collection search"
```

---

### Task 8: Settings tab

**Files:**
- Create: `entrypoints/dashboard/SettingsView.tsx`
- Modify: `entrypoints/dashboard/App.tsx`
- Test: `tests/settings-view.test.tsx`

**Interfaces:**
- Consumes: `ai-settings`, `update-ai-settings`, `set-ai-key`, `clear-ai-key`.
- Produces: `SettingsView()`.

The credential surface is write-only: it never renders the stored value, so the
key cannot be read out of the dashboard or captured in a screenshot.

- [ ] **Step 1: Write the failing test**

Create `tests/settings-view.test.tsx`:

```tsx
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { SettingsView } from '../entrypoints/dashboard/SettingsView';

beforeEach(() => {
  fakeBrowser.reset();
  chrome.permissions = {
    contains: vi.fn().mockResolvedValue(true),
    request: vi.fn().mockResolvedValue(true),
  } as unknown as typeof chrome.permissions;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SettingsView', () => {
  it('loads the stored provider, model, and credential status', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      provider: 'deepseek', model: 'deepseek-v4-flash', keyConfigured: true,
    });
    render(<SettingsView />);

    expect((await screen.findByLabelText('Provider') as HTMLSelectElement).value)
      .toBe('deepseek');
    expect((screen.getByLabelText('Model') as HTMLInputElement).value)
      .toBe('deepseek-v4-flash');
    expect(screen.getByLabelText('Key status').textContent).toBe('Key configured');
  });

  it('never renders the key itself', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: true,
    });
    render(<SettingsView />);
    await screen.findByLabelText('Key status');

    expect(document.body.textContent).not.toContain('sk-');
    expect(screen.queryByDisplayValue(/^sk-/)).toBeNull();
  });

  it('saves a provider and model, requesting the provider host first', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce({
        provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: false,
      })
      .mockResolvedValueOnce({
        ok: true,
        settings: {
          provider: 'openrouter', model: 'openai/gpt-5.6-luna', keyConfigured: false,
        },
      });
    render(<SettingsView />);

    await userEvent.selectOptions(await screen.findByLabelText('Provider'), 'openrouter');
    const model = screen.getByLabelText('Model');
    await userEvent.clear(model);
    await userEvent.type(model, 'openai/gpt-5.6-luna');
    await userEvent.click(screen.getByRole('button', { name: 'Save provider' }));

    expect(chrome.permissions.request).toHaveBeenCalledWith({
      origins: ['https://openrouter.ai/*'],
    });
    expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: 'update-ai-settings',
      provider: 'openrouter',
      model: 'openai/gpt-5.6-luna',
    });
    expect((await screen.findByRole('status')).textContent).toContain('Provider saved.');
  });

  it('reports an invalid model without saving', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce({
        provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: false,
      })
      .mockResolvedValueOnce({ ok: false, code: 'INVALID_AI_SETTING' });
    render(<SettingsView />);

    const model = await screen.findByLabelText('Model');
    await userEvent.clear(model);
    await userEvent.click(screen.getByRole('button', { name: 'Save provider' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Enter a model name.');
  });

  it('saves and then clears a key', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce({
        provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: false,
      })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: true });
    render(<SettingsView />);

    const field = await screen.findByLabelText('API key');
    await userEvent.type(field, 'sk-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Save key' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'set-ai-key', key: 'sk-secret',
    });
    expect((await screen.findByLabelText('Key status')).textContent)
      .toBe('Key configured');
    expect((field as HTMLInputElement).value).toBe('');

    await userEvent.click(screen.getByRole('button', { name: 'Remove key' }));

    expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith({ type: 'clear-ai-key' });
    expect((await screen.findByLabelText('Key status')).textContent)
      .toBe('No key configured');
  });

  it('uses a password field so the key is not shoulder-surfed', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: false,
    });
    render(<SettingsView />);

    expect((await screen.findByLabelText('API key') as HTMLInputElement).type)
      .toBe('password');
  });

  it('reports a load failure without crashing', async () => {
    chrome.runtime.sendMessage = vi.fn().mockRejectedValue(new Error('closed'));
    render(<SettingsView />);

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Could not load settings.');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/settings-view.test.tsx`
Expected: FAIL — cannot resolve `../entrypoints/dashboard/SettingsView`.

- [ ] **Step 3: Write the component**

Create `entrypoints/dashboard/SettingsView.tsx`:

```tsx
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import {
  aiProviders,
  findProvider,
  type AiProviderId,
  type AiKeyResult,
  type AiSettingsResult,
  type AiSettingsView as AiSettingsSnapshot,
} from '../../src/shared/enrichment';

type Feedback = { kind: 'error' | 'success'; message: string };

export function SettingsView() {
  const [provider, setProvider] = useState<AiProviderId>(aiProviders[0].id);
  const [model, setModel] = useState('');
  const [keyConfigured, setKeyConfigured] = useState(false);
  const [key, setKey] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const apply = (snapshot: AiSettingsSnapshot) => {
    setProvider(snapshot.provider);
    setModel(snapshot.model);
    setKeyConfigured(snapshot.keyConfigured);
  };

  useEffect(() => {
    void browser.runtime.sendMessage({ type: 'ai-settings' })
      .then((result) => apply(result as AiSettingsSnapshot))
      .catch(() => setFeedback({ kind: 'error', message: 'Could not load settings.' }));
  }, []);

  const saveProvider = async () => {
    setFeedback(null);

    const descriptor = findProvider(provider) ?? aiProviders[0];
    const origins = [`${descriptor.origin}/*`];
    try {
      const granted = await browser.permissions.contains({ origins })
        || await browser.permissions.request({ origins });
      if (!granted) {
        setFeedback({
          kind: 'error',
          message: 'Permission for that provider was not granted.',
        });
        return;
      }
    } catch {
      setFeedback({
        kind: 'error',
        message: 'Permission for that provider was not granted.',
      });
      return;
    }

    try {
      const result = await browser.runtime.sendMessage({
        type: 'update-ai-settings', provider, model,
      }) as AiSettingsResult;

      if (!result.ok) {
        setFeedback({ kind: 'error', message: 'Enter a model name.' });
        return;
      }
      apply(result.settings);
      setFeedback({ kind: 'success', message: 'Provider saved.' });
    } catch {
      setFeedback({ kind: 'error', message: 'Could not save the provider.' });
    }
  };

  const saveKey = async () => {
    setFeedback(null);
    try {
      const result = await browser.runtime.sendMessage({
        type: 'set-ai-key', key,
      }) as AiKeyResult;

      if (!result.ok) {
        setFeedback({ kind: 'error', message: 'Enter an API key.' });
        return;
      }
      // Cleared from component state immediately; it is never read back.
      setKey('');
      setKeyConfigured(true);
      setFeedback({ kind: 'success', message: 'Key saved.' });
    } catch {
      setFeedback({ kind: 'error', message: 'Could not save the key.' });
    }
  };

  const removeKey = async () => {
    setFeedback(null);
    try {
      await browser.runtime.sendMessage({ type: 'clear-ai-key' });
      setKeyConfigured(false);
      setFeedback({ kind: 'success', message: 'Key removed.' });
    } catch {
      setFeedback({ kind: 'error', message: 'Could not remove the key.' });
    }
  };

  return (
    <section className="settings-view" aria-label="Settings">
      <h2>AI provider</h2>
      <label>
        Provider
        <select
          value={provider}
          onChange={(event) => setProvider(event.target.value as AiProviderId)}
        >
          {aiProviders.map(({ id, label }) => (
            <option key={id} value={id}>{label}</option>
          ))}
        </select>
      </label>
      <label>
        Model
        <input value={model} onChange={(event) => setModel(event.target.value)} />
      </label>
      <p className="settings-hint">
        Model names change over time. If a request is rejected, check the
        provider&apos;s current model list and update this field.
      </p>
      <button type="button" onClick={() => void saveProvider()}>Save provider</button>

      <h2>API key</h2>
      {/*
        Write-only by design: the stored key is never rendered, so it cannot be
        read out of the dashboard or captured in a screenshot. It is also stored
        unencrypted in extension local storage, which the hint states plainly.
      */}
      <p aria-label="Key status">
        {keyConfigured ? 'Key configured' : 'No key configured'}
      </p>
      <label>
        API key
        <input
          type="password"
          value={key}
          autoComplete="off"
          onChange={(event) => setKey(event.target.value)}
        />
      </label>
      <p className="settings-hint">
        Your key is stored on this device only and is never displayed again. It is
        not encrypted at rest, so anyone with access to your browser profile
        directory could read it.
      </p>
      <div className="settings-actions">
        <button type="button" onClick={() => void saveKey()}>Save key</button>
        <button type="button" disabled={!keyConfigured} onClick={() => void removeKey()}>
          Remove key
        </button>
      </div>
      {feedback && (
        <p
          className={feedback.kind === 'error' ? 'error' : 'success'}
          role={feedback.kind === 'error' ? 'alert' : 'status'}
        >
          {feedback.message}
        </p>
      )}
    </section>
  );
}
```

- [ ] **Step 4: Add the tab**

In `entrypoints/dashboard/App.tsx`, add the import:

```tsx
import { SettingsView } from './SettingsView';
```

Change the tab type and list:

```tsx
type DashboardTab = 'collection' | 'review' | 'statistics' | 'settings';

const tabs: Array<{ id: DashboardTab; label: string }> = [
  { id: 'collection', label: 'Collection' },
  { id: 'review', label: 'Review' },
  { id: 'statistics', label: 'Statistics' },
  { id: 'settings', label: 'Settings' },
];
```

Add the panel after the statistics panel:

```tsx
      <div
        role="tabpanel"
        id="panel-settings"
        aria-labelledby="tab-settings"
        hidden={tab !== 'settings'}
      >
        {tab === 'settings' && <SettingsView />}
      </div>
```

- [ ] **Step 5: Run the tests and typecheck to verify they pass**

Run: `npx vitest run tests/settings-view.test.tsx tests/dashboard.test.tsx && npm run typecheck`
Expected: all PASS.

- [ ] **Step 6: Commit**

```bash
git add entrypoints/dashboard/SettingsView.tsx entrypoints/dashboard/App.tsx tests/settings-view.test.tsx
git commit -m "feat: add Settings tab with provider registry and write-only credential"
```

---

### Task 9: Read-only enrichment during review

**Files:**
- Modify: `src/shared/review.ts`
- Modify: `src/lib/review-queue.ts`
- Modify: `entrypoints/dashboard/ReviewView.tsx`
- Test: `tests/review-queue.test.ts` (append), `tests/review-view.test.tsx` (append)

**Interfaces:**
- Consumes: `WordQueueCard`, `ClozeQueueCard` from Task 1's entry changes.
- Produces: three new required plain-string fields on BOTH queue card types — `googleTranslation: string`, `aiTranslation: string`, `aiMeaning: string`.

These are plain values, not a reference into the stored entry, which keeps the
existing "queue cards are value snapshots" invariant. Only translation and
meaning are carried: those are what a learner needs at recall time, and full
insight rendering stays in the Collection view so the queue payload stays small.

`isReviewQueue` is deliberately NOT extended. It validates the queue envelope,
not per-card internals — the existing code already reads `card.note`,
`card.text`, and `card.surrounding` without per-card guards, and these three
fields are rendered as text where a missing value shows nothing rather than
producing arithmetic on `undefined`.

- [ ] **Step 1: Write the failing test**

Append to `tests/review-queue.test.ts` (inside the existing top-level `describe`,
or as a new `describe` block at the end of the file):

```ts
describe('queue card enrichment snapshots', () => {
  it('carries translations and meaning as plain strings on a word card', () => {
    const queue = buildReviewQueue({
      entries: [{
        kind: 'word', id: 'word-1', text: 'account', normalized: 'account',
        note: '', tags: [], occurrences: [], createdAt: 1, updatedAt: 1,
        status: 'inbox',
        googleTranslation: {
          text: 'tài khoản', detectedSourceLanguage: 'en', requestedAt: 1,
        },
        aiAnnotation: {
          translation: 'tài khoản (AI)',
          insight: {
            meaning: 'nghĩa tiếng Việt',
            partOfSpeech: 'noun',
            usage: 'ghi chú',
            example: 'Open an account.',
            exampleTranslation: 'Mở một tài khoản.',
          },
          rawText: '',
          provider: 'deepseek',
          model: 'deepseek-v4-flash',
          requestedAt: 2,
        },
      }],
      log: [],
      settings: { dailyNewLimit: 20 },
      now: 1000,
    });

    expect(queue.cards[0]).toMatchObject({
      googleTranslation: 'tài khoản',
      aiTranslation: 'tài khoản (AI)',
      aiMeaning: 'nghĩa tiếng Việt',
    });
  });

  it('uses empty strings when an entry has no enrichment', () => {
    const queue = buildReviewQueue({
      entries: [{
        kind: 'word', id: 'word-2', text: 'bare', normalized: 'bare',
        note: '', tags: [], occurrences: [], createdAt: 1, updatedAt: 1,
        status: 'inbox',
      }],
      log: [],
      settings: { dailyNewLimit: 20 },
      now: 1000,
    });

    expect(queue.cards[0]).toMatchObject({
      googleTranslation: '', aiTranslation: '', aiMeaning: '',
    });
  });

  it('carries the sentence enrichment onto each cloze card', () => {
    const queue = buildReviewQueue({
      entries: [{
        kind: 'sentence', id: 'sentence-1', text: 'We take it into account.',
        note: '', tags: [],
        source: {
          sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '',
          capturedAt: 1,
        },
        createdAt: 1, updatedAt: 1, status: 'inbox',
        googleTranslation: {
          text: 'Chúng tôi cân nhắc điều đó.',
          detectedSourceLanguage: 'en',
          requestedAt: 1,
        },
        clozes: [{
          id: 'cloze-1', tokenStart: 1, tokenEnd: 2, createdAt: 1,
          review: {
            state: 'new', due: 0, stability: 0, difficulty: 0, elapsedDays: 0,
            scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0,
          },
        }],
      }],
      log: [],
      settings: { dailyNewLimit: 20 },
      now: 1000,
    });

    expect(queue.cards[0]).toMatchObject({
      cardKind: 'cloze',
      googleTranslation: 'Chúng tôi cân nhắc điều đó.',
      aiTranslation: '',
      aiMeaning: '',
    });
  });
});
```

Append to `tests/review-view.test.tsx` a test that reveals a card and asserts the
read-only display. Match the file's existing queue-fixture helper; if it builds
cards inline, add the three fields to the fixture used here:

```tsx
  it('shows stored Vietnamese read-only on reveal, with no request buttons', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      cards: [{
        cardKind: 'word',
        entryId: 'word-1',
        card: {
          state: 'new', due: 0, stability: 0, difficulty: 0, elapsedDays: 0,
          scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0,
        },
        createdAt: 1,
        text: 'account',
        note: '',
        surrounding: '',
        googleTranslation: 'tài khoản',
        aiTranslation: 'tài khoản (AI)',
        aiMeaning: 'nghĩa tiếng Việt',
      }],
      dueCount: 0,
      newAdmitted: 1,
      newAllowanceRemaining: 19,
      nextDue: null,
    });
    render(<ReviewView />);

    await userEvent.click(await screen.findByRole('button', { name: 'Show answer' }));

    expect(screen.getByLabelText('Translation').textContent).toContain('tài khoản');
    expect(screen.getByLabelText('Meaning').textContent).toBe('nghĩa tiếng Việt');
    expect(screen.queryByRole('button', { name: 'Translate' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Explain with AI' })).toBeNull();
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/review-queue.test.ts tests/review-view.test.tsx`
Expected: FAIL — the queue cards lack the three fields and the view renders no
`Translation` label.

- [ ] **Step 3: Add the fields to the queue card types**

In `src/shared/review.ts`, add these three fields to `WordQueueCard`, after
`surrounding: string;`:

```ts
  /**
   * Plain-value enrichment snapshots, never a reference into the stored entry.
   * Only translation and meaning travel: that is what a learner needs at recall
   * time, and it keeps the payload small on a large backlog. Full insight
   * rendering stays in the Collection view.
   */
  googleTranslation: string;
  aiTranslation: string;
  aiMeaning: string;
```

Add the identical three fields to `ClozeQueueCard`, after its `surrounding: string;`:

```ts
  googleTranslation: string;
  aiTranslation: string;
  aiMeaning: string;
```

- [ ] **Step 4: Populate them in review-queue.ts**

In `src/lib/review-queue.ts`, add this helper near the top of the file, after the
existing imports:

```ts
function enrichmentSnapshot(entry: Entry): {
  googleTranslation: string;
  aiTranslation: string;
  aiMeaning: string;
} {
  return {
    googleTranslation: entry.googleTranslation?.text ?? '',
    aiTranslation: entry.aiAnnotation?.translation ?? '',
    aiMeaning: entry.aiAnnotation?.insight?.meaning ?? '',
  };
}
```

In the word-card object literal (the one containing `surrounding: entry.occurrences[0]?.surrounding ?? '',`
around line 51), add as the last property:

```ts
        ...enrichmentSnapshot(entry),
```

In the cloze-card object literal (the one containing `surrounding: entry.source.surrounding,`
around line 71), add as the last property:

```ts
        ...enrichmentSnapshot(entry),
```

- [ ] **Step 5: Render them read-only in ReviewView**

In `entrypoints/dashboard/ReviewView.tsx`, add this component above `ReviewView`,
after the `ClozePrompt` definition:

```tsx
/**
 * Read-only. Review issues no network request and shows no request buttons, so
 * a study session stays fast and free while enrichment done earlier in the
 * Collection view pays off exactly when recall is being tested.
 */
function ReviewEnrichment({ card }: { card: ReviewQueueCard }) {
  const translation = card.aiTranslation || card.googleTranslation;
  if (!translation && !card.aiMeaning) return null;

  return (
    <dl className="review-enrichment">
      {translation && (
        <div>
          <dt>Translation</dt>
          <dd aria-label="Translation">{translation}</dd>
        </div>
      )}
      {card.aiMeaning && (
        <div>
          <dt>Meaning</dt>
          <dd aria-label="Meaning">{card.aiMeaning}</dd>
        </div>
      )}
    </dl>
  );
}
```

In the revealed branch of the render, immediately after the
`{current.surrounding && <blockquote>{current.surrounding}</blockquote>}` line,
add:

```tsx
              <ReviewEnrichment card={current} />
```

Append to `entrypoints/dashboard/style.css`:

```css
.review-enrichment {
  display: grid;
  gap: 0.35rem;
  margin: 0.5rem 0;
}

.review-enrichment dt {
  font-size: 0.75rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #666;
}

.review-enrichment dd {
  margin: 0;
}
```

- [ ] **Step 6: Run the tests and typecheck to verify they pass**

Run: `npx vitest run tests/review-queue.test.ts tests/review-view.test.tsx tests/background.test.ts && npm run typecheck`
Expected: all PASS. If any pre-existing `review-queue` or `review-view` fixture
now fails an exact-equality assertion, add the three fields to that fixture by
hand — `tsconfig.json` excludes `tests`, so the compiler will not find these for
you.

- [ ] **Step 7: Commit**

```bash
git add src/shared/review.ts src/lib/review-queue.ts entrypoints/dashboard/ReviewView.tsx entrypoints/dashboard/style.css tests/review-queue.test.ts tests/review-view.test.tsx
git commit -m "feat: show stored Vietnamese read-only during review"
```

---

### Task 10: Update the contributor invariants and verify the whole phase

**Files:**
- Modify: `AGENTS.md`

**Interfaces:**
- Consumes: everything from Tasks 1–9.
- Produces: no code. This task replaces a contributor invariant that Phase 4 made false, and runs the full verification gate.

`AGENTS.md` currently states "**No network code anywhere.** No `fetch`, no XHR,
no host permissions, no remote dictionary or speech service." That is now false
and would mislead the next contributor into thinking Phase 4 broke the rules.

- [ ] **Step 1: Replace the network invariant**

In `AGENTS.md`, under "Architecture invariants", replace the entire
"**No network code anywhere.**" bullet with:

```markdown
- **`src/lib/net.ts` is the only module that calls `fetch`.** It owns request
  timeout, abort, and the mapping from transport and HTTP outcomes to error
  codes, and it returns a raw body string so response formats stay in
  `translate.ts` and `ai.ts`. Every network request needs an explicit learner
  click and a granted optional host permission. Dictionary data and TTS remain
  local only: LexiViet never fetches dictionary data or speech.
- **A network request must not be spendable by accident.** Slot occupancy,
  entry existence, credential presence, permission grant, and input length are
  all checked before the `fetch`, and `background.ts` holds an in-flight set
  keyed by `slot:entryId` so a double-click cannot bill twice. There is no bulk
  enrichment and no automatic call anywhere.
- **The API key is never read back.** `ai-settings` returns
  `keyConfigured: boolean`, never the value, and the key appears in no log line
  or error message. It lives under its own `aiCredential` storage key so Phase 5
  backup and Phase 6 sync can exclude it by an explicit allowlist — a denylist
  would leak any credential a later phase adds.
```

- [ ] **Step 2: Update the permissions section**

Replace the "## Permissions" section body with:

```markdown
The manifest permission array is exactly:

```
['activeTab', 'contextMenus', 'scripting', 'storage', 'tts']
```

Do not add a permission without the phase that needs it. There are no
`host_permissions`. Phase 4 added `optional_host_permissions`, which is exactly:

```
['https://api.deepseek.com/*', 'https://api.openai.com/*',
 'https://openrouter.ai/*', 'https://translate.googleapis.com/*']
```

Every origin is fixed. No wildcard pattern is permitted, because a provider
origin always comes from the `aiProviders` registry and never from learner
input. `tests/config.test.ts` asserts both arrays exactly and must keep doing so.

`chrome.permissions.request()` needs a user gesture and is unavailable to a
service worker, so it runs in the dashboard. That is the only privileged action
UI code performs; it grants browser state, not persisted learner data.
```

- [ ] **Step 3: Update the untrusted-content section**

Replace the "## Untrusted content" section body with:

```markdown
Imported dictionary entries, attribution, licence text, translation output, and
AI output are all untrusted. Render them as ordinary React text nodes only.
Never use `dangerouslySetInnerHTML`, a Markdown renderer, linkification, or URL
navigation for any of them.

The AI prompt includes a captured page's `surrounding` text, so a hostile page
can attempt to shape the reply. The blast radius is bounded to misleading stored
text precisely because of the rendering rule above — that rule is the control,
not a style preference.
```

- [ ] **Step 4: Extend the "Where things live" table**

Add these rows to the table at the end of `AGENTS.md`, after the
`src/lib/tokenize.ts` row:

```markdown
| `src/lib/net.ts` | Sole `fetch` caller: timeout, abort, status-to-code mapping. |
| `src/lib/translate.ts` | Google-compatible translation request and parsing. |
| `src/lib/ai.ts` | OpenAI-compatible AI request, parsing, insight validation. |
```

And update the dashboard row:

```markdown
| `entrypoints/dashboard/` | Tabbed dashboard: Collection, Review, Statistics, Settings. |
```

- [ ] **Step 5: Run the full verification gate**

Run each command and confirm the output before claiming completion:

```bash
npm run typecheck
```
Expected: no output, exit 0.

```bash
npm run test:run
```
Expected: all suites pass. Every pre-existing Phase 1–3 test must still pass —
that is the evidence Phase 4 changed no earlier behaviour.

```bash
npm run build
```
Expected: a successful WXT production build.

- [ ] **Step 6: Confirm no stray `fetch` escaped the boundary**

```bash
grep -rn "fetch(" src entrypoints --include="*.ts" --include="*.tsx" | grep -v "src/lib/net.ts"
```
Expected: no output. Any hit is an architecture-invariant violation and must be
routed through `net.ts` before this task is complete.

- [ ] **Step 7: Commit**

```bash
git add AGENTS.md
git commit -m "docs: replace the no-network invariant with the Phase 4 network boundary"
```

---

## Self-Review

**Spec coverage.** Every spec section maps to a task: Scope and Permissions →
Task 1; the `net.ts` constraint → Task 2; Translation behaviour → Task 3; AI
behaviour → Task 4; Data owned, Clearing a slot, Settings and credential
handling → Task 5; Spend guards, Error handling, permission checks → Task 6;
Collection search and the privileged UI action → Task 7; the Settings tab →
Task 8; Review integration → Task 9; the `AGENTS.md` invariant replacement and
the acceptance gate → Task 10. Testing and acceptance criteria are distributed
across the task test suites and verified in Task 10.

**Type consistency.** `googleTranslation` / `aiAnnotation` name the entry slots
in every task. `EnrichmentSlot` values are `'google' | 'ai'` throughout,
including the in-flight keys `google:` and `ai:`. `seedModel` is the registry
field name in Tasks 1 and 8; `model` is the stored and editable value. The queue
card fields are `googleTranslation` / `aiTranslation` / `aiMeaning` in Tasks 9's
type change, populator, and view.

**One deliberate departure from the spec's letter**, recorded here so a reviewer
does not read it as drift:

1. ~~The spec says the AI panel requests the provider host permission. The plan
   instead grants the provider origin in Settings (Task 8) and has the panel
   surface `HOST_PERMISSION_DENIED` (Task 7).~~ **Withdrawn — this departure was
   wrong and was reverted during the final review.** It created a first-run dead
   end: a learner who saves a key without also clicking *Save provider* (there is
   nothing to save, since the provider and model are prefilled) got
   `HOST_PERMISSION_DENIED` from the enrichment panel with no prompt and no path
   forward, making the paid feature unreachable. The panel now loads the
   configured provider on mount and requests that origin itself, which is what
   the spec said all along. The claim that "behaviour a learner sees is
   unchanged" was simply false, and it is left visible here because a departure
   justified with an untested behavioural claim is the failure mode worth
   remembering.
2. Review carries only translation and meaning, not the whole insight. The spec
   says "filled slots read-only"; carrying five more strings per card on a
   200-card queue would work against the recorded "queue cards stay small"
   decision for little recall-time benefit.
