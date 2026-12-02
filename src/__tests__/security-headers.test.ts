import 'reflect-metadata';
import { describe, it, expect, afterEach } from 'bun:test';
import { Hono } from 'hono';
import { securityHeaders } from '../middleware/security-headers';

function app() {
  const app = new Hono();
  app.use('*', securityHeaders());
  app.get('/api/health', (c) => c.json({ ok: true }));
  app.get('/', (c) => c.html('<h1>dashboard</h1>'));
  return app;
}

describe('security headers', () => {
  afterEach(() => {
    delete process.env.BUNWA_ENABLE_HSTS;
  });

  it('sets the baseline headers on API and HTML responses', async () => {
    const api = await app().request('/api/health');
    expect(api.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(api.headers.get('X-Frame-Options')).toBe('DENY');
    expect(api.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(api.headers.get('Permissions-Policy')).toContain('microphone=(self)');
    expect(api.headers.get('Content-Security-Policy')).toContain("default-src 'none'");

    const html = await app().request('/');
    expect(html.headers.get('X-Frame-Options')).toBe('DENY');
    // HTML keeps its CSP free for the dashboard/Scalar bundles.
    expect(html.headers.get('Content-Security-Policy')).toBeNull();
  });

  it('only sends HSTS when the operator opts in', async () => {
    expect((await app().request('/api/health')).headers.get('Strict-Transport-Security')).toBeNull();

    process.env.BUNWA_ENABLE_HSTS = 'true';
    expect((await app().request('/api/health')).headers.get('Strict-Transport-Security')).toContain(
      'max-age=31536000',
    );
  });
});
