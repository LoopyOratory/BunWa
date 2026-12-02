import 'reflect-metadata';
import { describe, it, expect, beforeEach } from 'bun:test';
import { Hono } from 'hono';
import { clearIdempotencyCache, idempotency } from '../middleware/idempotency';

function app() {
  let calls = 0;
  const app = new Hono();
  app.use('*', idempotency());
  app.post('/api/echo', async (c) => {
    calls += 1;
    const body = await c.req.json().catch(() => ({}));
    return c.json({ calls, body });
  });
  app.get('/api/count', (c) => c.json({ calls }));
  return app;
}

async function post(app: Hono, key: string | undefined, body: unknown) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (key) headers['Idempotency-Key'] = key;
  return app.request('/api/echo', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

describe('idempotency middleware', () => {
  beforeEach(() => clearIdempotencyCache());

  it('replays the first successful response for the same key and body', async () => {
    const server = app();
    const first = await post(server, 'send-1', { to: '123', text: 'hello' });
    const second = await post(server, 'send-1', { to: '123', text: 'hello' });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await first.json()).toEqual({ calls: 1, body: { to: '123', text: 'hello' } });
    expect(await second.json()).toEqual({ calls: 1, body: { to: '123', text: 'hello' } });
    expect(second.headers.get('Idempotent-Replay')).toBe('true');

    const count = await server.request('/api/count');
    expect(await count.json()).toEqual({ calls: 1 });
  });

  it('rejects a key reused for a different payload', async () => {
    const server = app();
    await post(server, 'send-2', { text: 'first' });
    const conflict = await post(server, 'send-2', { text: 'second' });

    expect(conflict.status).toBe(409);
    expect((await conflict.json()).message).toContain('different request');
  });

  it('does not interfere with requests that omit the key', async () => {
    const server = app();
    await post(server, undefined, { text: 'first' });
    await post(server, undefined, { text: 'first' });
    const count = await server.request('/api/count');
    expect(await count.json()).toEqual({ calls: 2 });
  });
});
