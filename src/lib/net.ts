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
