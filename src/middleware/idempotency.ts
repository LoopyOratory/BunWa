import type { MiddlewareHandler } from 'hono';
import { createHash } from 'crypto';

/**
 * Idempotency for mutating API requests.
 *
 * A client that retries a POST with the same `Idempotency-Key` gets the first
 * successful response back instead of sending a second WhatsApp message. Keys
 * are scoped to the authenticated principal and the request body: reusing a
 * key for a different payload or path returns 409 instead of replaying the
 * wrong result.
 *
 * The cache is process-local and bounded. It is deliberately not a durable
 * queue; it removes the common duplicate-on-timeout failure without adding a
 * database write to every send.
 */

interface CachedResponse {
  status: number;
  body: ArrayBuffer;
  headers: Array<[string, string]>;
  fingerprint: string;
  storedAt: number;
}

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 1_000;
const cache = new Map<string, CachedResponse>();

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Only JSON responses are replayed; streams and files must run again. */
function cacheable(res: Response): boolean {
  const type = res.headers.get('content-type') || '';
  return res.status === 204 || type.includes('application/json');
}

function responseHeaders(res: Response): Array<[string, string]> {
  const skip = new Set(['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'date', 'set-cookie']);
  const headers = res.headers as unknown as Headers;
  return [...headers.entries()].filter(([name]) => !skip.has(name.toLowerCase()));
}

function evictExpired(now: number, ttlMs: number): void {
  for (const [key, entry] of cache) {
    if (now - entry.storedAt > ttlMs) cache.delete(key);
  }
  while (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export interface IdempotencyOptions {
  ttlMs?: number;
}

export function idempotency(options: IdempotencyOptions = {}): MiddlewareHandler {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;

  return async (c, next) => {
    const key = c.req.header('idempotency-key')?.trim();
    if (!key || !['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method)) {
      return next();
    }
    if (key.length > 200) {
      return c.json({ statusCode: 400, message: 'Idempotency-Key is too long (max 200 characters)' }, 400);
    }

    const now = Date.now();
    evictExpired(now, ttlMs);

    // Hash the body without consuming the request stream. For multipart bodies
    // the content type + length are enough to catch an accidental key reuse;
    // the route still owns and reads the original stream.
    let bodyHash = '';
    const contentType = c.req.header('content-type') || '';
    if (contentType.includes('application/json') || contentType.startsWith('text/')) {
      bodyHash = digest(await c.req.raw.clone().text());
    } else {
      bodyHash = digest(`${contentType}:${c.req.header('content-length') || ''}`);
    }

    const authHash = digest(c.req.header('x-api-key') || c.req.header('authorization') || '');
    const path = new URL(c.req.url).pathname;
    const fingerprint = digest(`${c.req.method}\n${path}\n${authHash}\n${bodyHash}`);

    const previous = cache.get(key);
    if (previous) {
      if (previous.fingerprint !== fingerprint) {
        return c.json(
          { statusCode: 409, message: 'Idempotency-Key was already used with a different request' },
          409,
        );
      }
      const headers = new Headers(previous.headers);
      headers.set('Idempotent-Replay', 'true');
      return new Response(previous.body.slice(0), { status: previous.status, headers });
    }

    await next();

    if (c.res.status >= 200 && c.res.status < 300 && cacheable(c.res)) {
      const body = await c.res.clone().arrayBuffer();
      cache.set(key, {
        status: c.res.status,
        body,
        headers: responseHeaders(c.res),
        fingerprint,
        storedAt: now,
      });
    }
  };
}

/** Test helper; the production path only expires entries lazily. */
export function clearIdempotencyCache(): void {
  cache.clear();
}
