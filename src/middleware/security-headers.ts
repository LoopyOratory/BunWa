import type { MiddlewareHandler } from 'hono';

/**
 * Security headers for every response.
 *
 * HTML routes intentionally do not get a CSP here: the dashboard and the
 * Scalar API reference use inline/third-party bundles in ways that would need
 * a per-asset allowlist. API responses are JSON, so they can enforce the
 * strictest possible policy without affecting the UI.
 */
export function securityHeaders(): MiddlewareHandler {
  return async (c, next) => {
    await next();

    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    c.header('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');

    if (c.req.path.startsWith('/api/')) {
      c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    }

    // HSTS must only be sent over TLS. Behind a TLS-terminating proxy the
    // operator opts in once the public origin is known to be HTTPS-only.
    if (process.env.BUNWA_ENABLE_HSTS === 'true') {
      c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
  };
}
