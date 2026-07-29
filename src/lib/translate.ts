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
