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
