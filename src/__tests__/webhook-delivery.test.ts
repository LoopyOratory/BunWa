import 'reflect-metadata';
import { describe, it, expect, beforeEach, afterEach, afterAll, mock } from 'bun:test';
// Through the helper: the real module, bound before mock.module swaps the
// registry (a direct import here would bind the mock to itself).
import * as realSsrfGuard from './helpers/real-ssrf-guard';

// ----- Injectable mock state for ssrf-guard -----
let ssrfBlocked = false;
let redirectBlocked = false;
let mockFetchFn: ((url: string, init?: RequestInit) => Promise<Response>) | null = null;

class MockSsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

// mock.module replaces the module registry for the WHOLE process: every file
// bun runs afterwards imports this fake, not the real guard (the link-preview
// tests are the known casualty — they silently got 'ok' for every page).
// Two layers of hygiene: while THIS file's tests run, the mock behaves exactly
// as designed; once the file is done, `fileDone` flips every override to call
// through to the real implementation, and afterAll re-registers the real module
// so the plain single-process `bun test` runner stays green for everyone later.
let fileDone = false;
afterAll(() => {
  fileDone = true;
  mock.module('../common/security/ssrf-guard', () => realSsrfGuard);
});

mock.module('../common/security/ssrf-guard', () => ({
  ...realSsrfGuard,
  resolveAndPinFetch: mock(async (url: string, init?: RequestInit) => {
    if (fileDone) return realSsrfGuard.resolveAndPinFetch(url, init);
    if (ssrfBlocked) {
      throw new MockSsrfBlockedError('Blocked internal address: 127.0.0.1');
    }

    if (mockFetchFn) {
      let currentUrl = url;
      for (let hop = 0; hop < 5; hop++) {
        const res = await mockFetchFn(currentUrl, init);

        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location');
          if (!location) {
            throw new MockSsrfBlockedError('Redirect with no Location header');
          }

          const nextUrl = new URL(location, currentUrl).toString();

          if (redirectBlocked && (nextUrl.includes('127.0.0.1') || nextUrl.includes('192.168') || nextUrl.includes('internal'))) {
            throw new MockSsrfBlockedError(`Host ${new URL(nextUrl).hostname} resolves to a blocked internal address`);
          }

          currentUrl = nextUrl;
          continue;
        }

        return res;
      }

      throw new MockSsrfBlockedError('Max redirect hops exceeded');
    }

    return new Response('ok', { status: 200 });
  }),
  isSsrfProtectionEnabled: () => (fileDone ? realSsrfGuard.isSsrfProtectionEnabled() : ssrfBlocked),
  SsrfBlockedError: MockSsrfBlockedError,
  resolveSafeFetchTarget: mock((url: string) => {
    if (fileDone) return realSsrfGuard.resolveSafeFetchTarget(url);
    if (ssrfBlocked) throw new MockSsrfBlockedError('Blocked');
    return Promise.resolve(null);
  }),
  safeFetch: mock(async (url: string, init?: RequestInit) => {
    if (fileDone) return realSsrfGuard.safeFetch(url, init);
    if (ssrfBlocked) throw new MockSsrfBlockedError('Blocked');
    if (mockFetchFn) return mockFetchFn(url, init);
    return new Response('ok', { status: 200 });
  }),
}));

// ----- Test imports (after mock.module) -----
import { WebhookDelivery, retryDelay } from '../core/webhook-delivery';
import { WhatsappConfigService } from '../config.service';
import { container as tsyringeContainer } from 'tsyringe';
import { AuditService } from '../core/audit/audit.service';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// Register a real AuditService bound to an isolated temp dir so container.resolve()
// inside WebhookDelivery doesn't hit tsyringe auto-injection ("TypeInfo not known for Object")
if (!tsyringeContainer.isRegistered(AuditService)) {
  tsyringeContainer.registerInstance(AuditService, new AuditService(mkdtempSync(join(tmpdir(), 'bunwa-audit-'))));
}

const mockConfigService = {
  getWebhookUrl: () => 'https://example.com/webhook',
} as unknown as WhatsappConfigService;

describe('WebhookDelivery', () => {
  let delivery: WebhookDelivery;

  beforeEach(() => {
    ssrfBlocked = false;
    redirectBlocked = false;
    mockFetchFn = null;
    delivery = new WebhookDelivery(mockConfigService);
  });

  afterEach(() => {
    mockFetchFn = null;
  });

  const basePayload = {
    event: 'message',
    session: 'test-session',
    timestamp: Date.now(),
    data: { body: 'hello', type: 'text' },
  };

  // ===== Constructor =====
  it('creates an instance with config service', () => {
    expect(delivery).toBeInstanceOf(WebhookDelivery);
  });

  // ===== 1. Success =====
  it('succeeds on 200 response', async () => {
    mockFetchFn = async () => new Response('ok', { status: 200 });

    const result = await delivery.deliver(basePayload, { url: 'https://example.com/webhook' });

    expect(result.ok).toBe(true);
    expect(result.statusCode).toBe(200);
    expect(result.error).toBeUndefined();
  });

  // ===== 2. Non-2xx =====
  it('returns error on non-2xx response', async () => {
    mockFetchFn = async () => new Response('error', { status: 400 });

    const result = await delivery.deliver(basePayload, { url: 'https://example.com/webhook' });

    expect(result.ok).toBe(false);
    expect(result.statusCode).toBe(400);
    expect(result.error).toBe('HTTP 400');
  });

  // ===== 3. SSRF blocked =====
  it('returns SSRF blocked error', async () => {
    ssrfBlocked = true;

    const result = await delivery.deliver(basePayload, { url: 'https://example.com/webhook' });

    expect(result.ok).toBe(false);
    expect(result.error).toBe('Blocked');
    expect(result.statusCode).toBeUndefined();
  });

  // ===== 4. Redirect to internal address blocked =====
  it('blocks redirect to internal address', async () => {
    redirectBlocked = true;
    let callIndex = 0;
    mockFetchFn = async (url: string) => {
      callIndex++;
      if (callIndex === 1) {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://192.168.1.1/secret' },
        });
      }
      return new Response('ok', { status: 200 });
    };

    const result = await delivery.deliver(basePayload, { url: 'https://example.com/redirect' });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('blocked internal address');
  });

  // ===== 5. Redirect to public address allowed =====
  it('follows redirect to public address', async () => {
    redirectBlocked = false;
    let callIndex = 0;
    mockFetchFn = async (url: string) => {
      callIndex++;
      if (callIndex === 1) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://public.example.com/final' },
        });
      }
      return new Response('ok', { status: 200 });
    };

    const result = await delivery.deliver(basePayload, { url: 'https://example.com/redirect' });

    expect(result.ok).toBe(true);
    expect(result.statusCode).toBe(200);
  });

  // ===== 6. HMAC header =====
  it('sends HMAC signature when secret is configured', async () => {
    let sentHeaders: Record<string, string> = {};
    mockFetchFn = async (_url: string, init?: RequestInit) => {
      sentHeaders = (init?.headers as Record<string, string>) || {};
      return new Response('ok', { status: 200 });
    };

    await delivery.deliver(basePayload, {
      url: 'https://example.com/webhook',
      secret: 'my-secret',
    });

    const signature = sentHeaders['x-bunwa-signature'] || sentHeaders['X-BUNWA-Signature'] || '';
    // HMAC-SHA256 hex output is 64 chars
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
  });

  // ===== 7. Filter skip =====
  it('skips delivery when filters do not match', async () => {
    let fetchCalled = false;
    mockFetchFn = async () => {
      fetchCalled = true;
      return new Response('ok', { status: 200 });
    };

    const result = await delivery.deliver(basePayload, {
      url: 'https://example.com/webhook',
      filters: { conditions: [{ field: 'type', operator: 'is', value: 'image' }] },
    });

    expect(result.ok).toBe(true);
    expect(result.statusCode).toBeUndefined();
    expect(fetchCalled).toBe(false);
  });

  // ===== 8. Filter match (delivers) =====
  it('delivers when filters match', async () => {
    let fetchCalled = false;
    mockFetchFn = async () => {
      fetchCalled = true;
      return new Response('ok', { status: 200 });
    };

    const result = await delivery.deliver(basePayload, {
      url: 'https://example.com/webhook',
      filters: { conditions: [{ field: 'type', operator: 'is', value: 'text' }] },
    });

    expect(result.ok).toBe(true);
    expect(fetchCalled).toBe(true);
  });

  // ===== 9. Retry on 500 then succeed =====
  it('retries on 500 and succeeds', async () => {
    let callCount = 0;
    mockFetchFn = async () => {
      callCount++;
      if (callCount === 1) return new Response('error', { status: 500 });
      return new Response('ok', { status: 200 });
    };

    const result = await delivery.deliver(basePayload, {
      url: 'https://example.com/webhook',
      retries: 3,
      retryDelayMs: 5,
    });

    expect(result.ok).toBe(true);
    expect(result.statusCode).toBe(200);
    expect(callCount).toBe(2);
  });

  // ===== 10. 5xx with retries exhausted =====
  it('gives up after max retries on 5xx', async () => {
    let callCount = 0;
    mockFetchFn = async () => {
      callCount++;
      return new Response('error', { status: 500 });
    };

    const result = await delivery.deliver(basePayload, {
      url: 'https://example.com/webhook',
      retries: 2,
      retryDelayMs: 5,
    });

    // Initial attempt + 2 retries = 3
    expect(result.ok).toBe(false);
    expect(result.statusCode).toBe(500);
    expect(result.error).toBe('HTTP 500');
    expect(callCount).toBe(3);
  });

  // ===== 11. No URL configured =====
  it('returns error when no URL is configured', async () => {
    const cfg = { getWebhookUrl: () => undefined } as unknown as WhatsappConfigService;
    const d = new WebhookDelivery(cfg);

    const result = await d.deliver(basePayload);

    expect(result.ok).toBe(false);
    expect(result.error).toBe('No webhook URL configured');
  });

  // ===== 12. Custom headers =====
  it('sends custom headers when configured', async () => {
    let sentHeaders: Record<string, string> = {};
    mockFetchFn = async (_url: string, init?: RequestInit) => {
      sentHeaders = (init?.headers as Record<string, string>) || {};
      return new Response('ok', { status: 200 });
    };

    await delivery.deliver(basePayload, {
      url: 'https://example.com/webhook',
      customHeaders: { 'X-Custom': 'my-value' },
    });

    const found = sentHeaders['x-custom'] || sentHeaders['X-Custom'];
    expect(found).toBe('my-value');
  });
});

describe('WebhookDelivery: retry settings and GET webhooks', () => {
  const payload = { event: 'message', session: 's1', timestamp: 1, data: { body: 'hi' } };

  afterEach(() => {
    mockFetchFn = null;
  });

  it('spaces retries by the chosen policy', () => {
    const base = 1000;
    const without = (ms: number) => Math.floor(ms / 100) * 100; // drop the <100 ms jitter
    expect([0, 1, 2].map((a) => without(retryDelay('constant', a, base)))).toEqual([1000, 1000, 1000]);
    expect([0, 1, 2].map((a) => without(retryDelay('linear', a, base)))).toEqual([1000, 2000, 3000]);
    expect([0, 1, 2].map((a) => without(retryDelay('exponential', a, base)))).toEqual([1000, 2000, 4000]);
    // Unset keeps the old exponential behaviour
    expect(without(retryDelay(undefined, 2, base))).toBe(4000);
  });

  it('retries: 0 means one attempt and no retry', async () => {
    let attempts = 0;
    mockFetchFn = async () => {
      attempts += 1;
      return new Response('down', { status: 503 });
    };
    const result = await new WebhookDelivery(mockConfigService).deliver(payload, {
      url: 'https://hooks.example/x',
      retries: 0,
      retryDelayMs: 1,
    });
    expect(result.ok).toBe(false);
    expect(attempts).toBe(1);
  });

  it('a GET webhook still carries the signature and custom headers', async () => {
    let seen: { url: string; headers: Record<string, string> } | null = null;
    mockFetchFn = async (url, init) => {
      seen = { url, headers: (init?.headers ?? {}) as Record<string, string> };
      return new Response('ok', { status: 200 });
    };
    const result = await new WebhookDelivery(mockConfigService).deliver(payload, {
      url: 'https://hooks.example/x',
      method: 'GET',
      secret: 'shh',
      customHeaders: { 'X-Tenant': 'vivita' },
    });
    expect(result.ok).toBe(true);
    expect(seen!.url).toContain('?payload=');
    expect(seen!.headers['X-BUNWA-Signature']).toBeTruthy();
    expect(seen!.headers['X-Tenant']).toBe('vivita');
    expect(seen!.headers['Content-Type']).toBeUndefined();
  });
});
