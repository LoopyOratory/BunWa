import 'reflect-metadata';
import { describe, it, expect, beforeAll } from 'bun:test';
import { Hono } from 'hono';
import { container } from 'tsyringe';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createApiRouter } from '../api';
import { AuditService } from '../core/audit/audit.service';
import { SessionManager } from '../core/manager.core';
import { WhatsappConfigService } from '../config.service';

// Set up API key so fail-closed middleware works in tests
process.env.BUNWA_API_KEY = 'waha';

describe('Sessions API', () => {
  let app: Hono;

  beforeAll(() => {
    // manager.core.ts audits session create/delete through
    // container.resolve(AuditService). Its constructor takes a path/DB handle,
    // which tsyringe cannot inject ("TypeInfo not known for Object"), so the
    // instance must be registered explicitly or the request 500s.
    // Same fix as webhook-delivery.test.ts, bound to a temp dir so the test
    // never touches the real ./data/audit.db.
    container.registerInstance(
      AuditService,
      new AuditService(mkdtempSync(join(tmpdir(), 'bunwa-audit-'))),
    );

    // Without an explicit instance tsyringe constructs a fresh SessionManager
    // for every resolve(), so sessions created through POST /api/sessions were
    // invisible to GET /api/sessions. Register one shared manager, like
    // configureContainer() does in production.
    container.registerInstance(WhatsappConfigService, new WhatsappConfigService());
    container.registerInstance(
      SessionManager,
      new SessionManager(container.resolve(WhatsappConfigService)),
    );

    app = new Hono();
    app.route('/', createApiRouter());
  });

  it('lists sessions with valid API key', async () => {
    const req = new Request('http://localhost/api/sessions', {
      headers: { 'x-api-key': 'waha' },
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data)).toBe(true);
  });

  it('creates a new session', async () => {
    const req = new Request('http://localhost/api/sessions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'waha',
      },
      body: JSON.stringify({ name: 'test-session-123' }),
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.name).toBe('test-session-123');
  });

  it('gets session by name', async () => {
    const req = new Request('http://localhost/api/sessions/test-session-123', {
      headers: { 'x-api-key': 'waha' },
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.name).toBe('test-session-123');
  });

  it('deletes a session', async () => {
    const req = new Request('http://localhost/api/sessions/test-session-123', {
      method: 'DELETE',
      headers: { 'x-api-key': 'waha' },
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(200);
  });

  it('start answers with the live status, never the previous run’s `_status` or a key', async () => {
    await app.fetch(
      new Request('http://localhost/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'waha' },
        body: JSON.stringify({ name: 'test-start-receipt' }),
      }),
    );
    const manager = container.resolve(SessionManager);
    const stored = (manager as any).getSessionConfig?.('test-start-receipt') ?? {};
    (manager as any).start = async () => ({
      status: 'STOPPED',
      config: { ...stored, _status: 'WORKING', restApiKeys: [{ key: 'leak' }], mcp: { apiKeyHash: 'h', apiKeyCiphertext: 'c' } },
    });

    const res = await app.fetch(
      new Request('http://localhost/api/sessions/test-start-receipt/start', {
        method: 'POST',
        headers: { 'x-api-key': 'waha' },
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe('STOPPED');
    expect(Object.keys(data.config).some((k) => k.startsWith('_'))).toBe(false);
    expect(data.config.restApiKeys).toBeUndefined();
    expect(data.config.mcp?.apiKeyHash).toBeUndefined();
  });
});

describe('Sessions API name filter', () => {
  let app: Hono;

  beforeAll(async () => {
    container.registerInstance(
      AuditService,
      new AuditService(mkdtempSync(join(tmpdir(), 'bunwa-audit-'))),
    );
    app = new Hono();
    app.route('/', createApiRouter());

    for (const name of ['filter-alpha', 'filter-beta', 'other']) {
      await app.fetch(
        new Request('http://localhost/api/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': 'waha' },
          body: JSON.stringify({ name }),
        }),
      );
    }
  });

  it('filters by prefix', async () => {
    const res = await app.fetch(
      new Request('http://localhost/api/sessions?name=filter-', {
        headers: { 'x-api-key': 'waha' },
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    const names = data.map((s: any) => s.name).sort();
    expect(names).toEqual(['filter-alpha', 'filter-beta']);
  });

  it('matches an exact name too', async () => {
    const res = await app.fetch(
      new Request('http://localhost/api/sessions?name=other', {
        headers: { 'x-api-key': 'waha' },
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.map((s: any) => s.name)).toEqual(['other']);
  });

  it('returns everything when no name is given', async () => {
    const res = await app.fetch(
      new Request('http://localhost/api/sessions', {
        headers: { 'x-api-key': 'waha' },
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.length).toBeGreaterThanOrEqual(3);
  });
});
