// Must be the first import: every module below reads BUNWA_* environment
// variables at load time. The loader is kept as a single seam for tooling and
// tests that need to prepare the environment before the app graph is imported.
import './common/env-alias';

import { Hono } from 'hono';
import { logger } from 'hono/logger';
import { cors } from 'hono/cors';
import { container } from 'tsyringe';
import { configureContainer } from './di/container';
import { WhatsappConfigService } from './config.service';
import { VERSION } from './version';
import { isNoAuthAllowed } from './common/auth-policy';
import { globalErrorHandler } from './middleware/error-handler';
import { securityHeaders } from './middleware/security-headers';
import { idempotency } from './middleware/idempotency';
import { usingEncryptionKeyFallback } from './core/security/secret-box';
import { hardenSessionPermissions } from './core/security/session-permissions';
import { chatRuntime } from './core/agent/chat-runtime';
import { agentService } from './core/agent/agent.service';
import { createApiRouter } from './api';
import { createMcpRouter } from './mcp';
import { createWebSocketHandler, setSessionManager } from './api/websocket';
import { authenticateWebSocket, resolveWsSession, wsTickets } from './api/websocket-auth';
import { DashboardConfigServiceCore } from './core/config/DashboardConfigServiceCore';
import { SwaggerConfigServiceCore } from './core/config/SwaggerConfigServiceCore';
import { basicAuthMiddleware } from './middleware/basic-auth';
import { rateLimit, setBunServer } from './middleware/rate-limit';
import { buildOpenApiSpec } from './swagger';
import { existsSync } from 'fs';
import { stat } from 'fs/promises';
import { join, resolve } from 'path';
import { SessionManager } from './core/manager.core';
import { ChatwootAppService } from './apps/chatwoot/services/ChatwootAppService';
import { shutdownService } from './core/shutdown.service';
import { createChatwootWebhookRouter } from './apps/chatwoot/api/chatwoot-webhook.routes';
import { describeStorage } from './core/storage/storage-report';
import { verifyStorageAtBoot } from './core/storage/storage-bootstrap';
import { Scalar } from '@scalar/hono-api-reference';
import pino from 'pino';
import { timingSafeEqual } from 'crypto';
import { isUploadRoute } from './api/uploads.routes';
import { UploadStore } from './core/uploads/upload-store';
import { uploadMaxBytes } from './core/uploads/upload-config';

function safeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function isPathSafe(resolvedPath: string, rootDir: string): boolean {
  const resolved = resolve(resolvedPath);
  const root = resolve(rootDir);
  return resolved.startsWith(root + '/') || resolved === root;
}

// Content-hashed build artefacts (Vite emits `name-<hash>.ext`) can be cached
// forever; everything else gets a shorter TTL so rebuilds are picked up.
const IMMUTABLE_ASSET = /-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/;

/**
 * Serve one file from disk with conditional-request support.
 *
 * Bun infers Content-Type from the extension and handles Range requests
 * natively for file responses, so neither is hand-rolled here. ETags are added
 * because Bun does not generate them: without one, every dashboard reload
 * re-downloads the bundle instead of getting a 304.
 *
 * Returns null when the path does not exist, leaving the fallback to the caller.
 */
async function serveStaticFile(filePath: string, ifNoneMatch: string | null, acceptEncoding?: string | null): Promise<Response | null> {
  let fileStat;
  try {
    fileStat = await stat(filePath); // async: does not block the event loop per request
  } catch {
    return null;
  }
  if (fileStat.isDirectory()) {
    return serveStaticFile(join(filePath, 'index.html'), ifNoneMatch, acceptEncoding);
  }

  const isHtml = filePath.endsWith('.html');
  const etag = `W/"${fileStat.size}-${Math.floor(fileStat.mtimeMs)}"`;
  const headers: Record<string, string> = {
    ETag: etag,
    'Last-Modified': fileStat.mtime.toUTCString(),
    'X-Content-Type-Options': 'nosniff',
    // Unhashed public assets (logo, favicons) must revalidate so a deploy can
    // replace them; only content-hashed files are safe to cache forever.
    'Cache-Control': isHtml
      ? 'no-cache'
      : IMMUTABLE_ASSET.test(filePath)
        ? 'public, max-age=31536000, immutable'
        : 'no-cache',
  };

  // Precompressed assets: the build gzips the hashed bundle next to the source
  // (index-*.js.gz). Bun 1.4.x ignores Bun.serve's compress option (verified:
  // a 40 KB probe with compress:true ships identity), so compression happens
  // at build time and this branch picks the .gz when the client accepts it.
  // One-time CPU at deploy instead of per-request, and the SSE/WebSocket
  // surfaces never pass through here.
  const acceptsGzip = (acceptEncoding ?? '').includes('gzip');
  if (acceptsGzip && !isHtml && IMMUTABLE_ASSET.test(filePath)) {
    const gzPath = `${filePath}.gz`;
    const gzStat = await stat(gzPath).catch(() => null);
    if (gzStat?.isFile()) {
      // ETag/Last-Modified stay derived from the SOURCE file so a deploy
      // changes them once; Content-Type must name the source media type,
      // not application/gzip.
      return new Response(Bun.file(gzPath), {
        headers: {
          ...headers,
          'Content-Type': Bun.file(filePath).type,
          'Content-Encoding': 'gzip',
          Vary: 'Accept-Encoding',
        },
      });
    }
  }

  if (ifNoneMatch === etag) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(Bun.file(filePath), { headers });
}

const log = pino({
  level: process.env.BUNWA_LOG_LEVEL || 'info',
  transport: process.env.BUNWA_LOG_LEVEL === 'debug' ? {
    target: 'pino-pretty',
    options: { colorize: true },
  } : undefined,
}).child({ name: 'Bootstrap' });

process.on('uncaughtException', (err) => {
  log.error(err, 'Uncaught Exception');
});
process.on('unhandledRejection', (reason, promise) => {
  log.error({ promise }, 'Unhandled Rejection');
  if (reason instanceof Error) {
    log.error(reason.stack);
  }
});

async function bootstrap() {
  if (process.platform !== 'win32') process.umask(0o077);
  log.info(`BUNWA (WhatsApp HTTP API) - Running ${VERSION.tier} version...`);
  hardenSessionPermissions();

  // Sealed keys (agent sk_agent_*, MCP keys, external-server headers) are only
  // recoverable while the encryption master secret stays stable. Warn while it
  // is derived from the API key: rotating BUNWA_API_KEY/BUNWA_API_KEY then makes
  // every sealed value unreadable and every reveal fails permanently.
  if (usingEncryptionKeyFallback()) {
    log.warn(
      'BUNWA_KEY_ENCRYPTION_SECRET is not set — sealed keys fall back to the API key. ' +
        'Rotating the API key will make every stored key and external-server header unreadable. ' +
        'Set BUNWA_KEY_ENCRYPTION_SECRET explicitly before issuing any keys.',
    );
  }

  const container = configureContainer();
  const config = container.resolve(WhatsappConfigService);
  const dashboardConfig = container.resolve(DashboardConfigServiceCore);
  const swaggerConfig = container.resolve(SwaggerConfigServiceCore);
  const sessionManager = container.resolve(SessionManager);
  setSessionManager(sessionManager);

  // Resolved storage, before anything touches a database: the driver and each
  // subsystem's concrete target. Passwords are redacted by describeStorage.
  log.info(describeStorage(config));

  // Fail fast: create the schema for the configured driver now, so a bad URL,
  // missing database or unloadable driver stops startup with the real error
  // instead of surfacing on the first session start or template read.
  await verifyStorageAtBoot(config);
  log.info('Storage verified');

  // Keyless access is opt-in; without a key the API rejects requests.
  const apiKey = config.getApiKey();
  const allowNoAuth = isNoAuthAllowed();
  if (!apiKey && !allowNoAuth) {
    log.warn('No BUNWA_API_KEY is set — API requests will be rejected. Set BUNWA_API_KEY, or BUNWA_ALLOW_NO_AUTH=true for development.');
  }

  const dashboardPassword = dashboardConfig.credentials?.[1];
  if (dashboardPassword && dashboardPassword.length < 12) {
    log.warn('BUNWA_DASHBOARD_PASSWORD is shorter than 12 characters. Use a long random password: the dashboard exposes WhatsApp sessions and agent tools.');
  }
  const encryptionSecret = process.env.BUNWA_KEY_ENCRYPTION_SECRET;
  if (encryptionSecret && apiKey && encryptionSecret === apiKey) {
    log.warn('BUNWA_KEY_ENCRYPTION_SECRET is identical to BUNWA_API_KEY. Use a separate random secret and keep a backup: rotating it makes every sealed key unreadable.');
  }

  // Restore sessions from disk and start predefined ones
  await sessionManager.restoreSessions();

  // The chat runtime answers inbound WhatsApp messages for agents bound via
  // settings.chat = { enabled, session }. No binding means no behaviour.
  chatRuntime.configure({
    manager: sessionManager,
    // The runtime reads the `chat` model role (what the dashboard's chat model
    // picker writes); the legacy bunwa_model_settings table is not consulted.
    getModelSettings: async () => {
      const role = await agentService.getModelRoleSettingsSecrets('chat');
      return { ...role, id: 'chat' };
    },
  });
  // Start the predefined sessions first: a bound session has no event stream
  // until it is running, and the runtime must subscribe to the live object.
  await sessionManager.startPredefinedSessions();
  void chatRuntime.start().catch((err) => log.warn({ err }, 'chat runtime: failed to start'));
  // Re-resolve bindings periodically: a new agent binding (or a removed one)
  // takes effect without a restart.
  const chatRuntimeRefresh = setInterval(() => {
    void chatRuntime.start().catch(() => {});
  }, 5_000);
  chatRuntimeRefresh.unref?.();

  const app = new Hono();

  app.use('*', logger());
  app.use('*', securityHeaders());

  // CORS: configurable origin via BUNWA_CORS_ORIGIN env var
  // When no origin is set, use '*' without credentials (safe default)
  // When origin is set, allow credentials for that specific origin
  const corsOrigin = process.env.BUNWA_CORS_ORIGIN;
  const hasExplicitOrigin = !!corsOrigin && corsOrigin !== '*';
  app.use('*', cors({
    origin: hasExplicitOrigin
      ? corsOrigin.split(',').map(s => s.trim())
      : '*',
    allowMethods: ['GET', 'HEAD', 'PUT', 'POST', 'DELETE', 'PATCH', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'x-api-key', 'Authorization', 'X-Requested-With', 'Idempotency-Key'],
    exposeHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset', 'Retry-After', 'Idempotent-Replay'],
    maxAge: 86400,
    credentials: hasExplicitOrigin,
  }));

  app.use('/api/*', rateLimit({ windowMs: 60_000, max: 200 }));
  app.use('/api/*', idempotency());

  // Body size limit — 10MB for every API route except the multipart upload,
  // which has its own cap (UPLOAD_MAX_BYTES) enforced by the upload store.
  app.use('/api/*', async (c, next) => {
    if (isUploadRoute(new URL(c.req.url).pathname, c.req.method)) return next();
    const contentLength = c.req.header('content-length');
    if (contentLength && parseInt(contentLength, 10) > 10 * 1024 * 1024) {
      return c.json({ statusCode: 413, message: 'Request body too large (max 10MB)' }, 413);
    }
    return next();
  });

  app.onError(globalErrorHandler);
  app.notFound((c) => {
    if (new URL(c.req.url).pathname.startsWith('/api/')) {
      return c.json({ statusCode: 404, message: 'Not Found', error: 'Not Found' }, 404);
    }
    return c.text('Not Found', 404);
  });

  // Serve Swagger UI
  if (swaggerConfig.enabled) {
    const credentials = swaggerConfig.credentials;
    if (credentials) {
      app.use('/api-docs/*', basicAuthMiddleware(credentials[0], credentials[1]));
    }

    app.get('/api-docs', (c) => {
      // The mounted route table is passed in so every route the process serves
      // is documented, including ones added after the hand-written spec.
      const spec = buildOpenApiSpec(app.routes as Array<{ method: string; path: string }>);
      return c.json(spec);
    });

    app.get('/api-docs/', Scalar({
      url: '/api-docs',
      pageTitle: 'BUNWA API Documentation',
    }));

    log.info(`API Reference (Scalar) available at: /api-docs`);
  }

  // Dashboard login endpoint — rate-limited to prevent brute-force
  const dashboardCredentials = dashboardConfig.credentials;
  if (dashboardCredentials) {
    app.get('/api/dashboard/login',
      rateLimit({ windowMs: 60_000, max: 10, message: 'Too many login attempts' }),
      async (c) => {
      const auth = c.req.header('Authorization') || '';
      const [user, pass] = dashboardCredentials;
      // Decode the Basic auth header and compare with timing-safe comparison
      const encoded = auth.replace('Basic ', '');
      let decodedUser = '', decodedPass = '';
      try {
        const decoded = atob(encoded);
        const parts = decoded.split(':');
        decodedUser = parts[0] || '';
        decodedPass = parts.slice(1).join(':');
      } catch {}
      if (safeCompare(decodedUser, user) && safeCompare(decodedPass, pass)) {
        return c.json({ ok: true });
      }
      return c.json({ ok: false, message: 'Invalid credentials' }, 401);
    });
  } else if (apiKey || !allowNoAuth) {
    // The API needs credentials but no dashboard login is set: say so, instead
    // of accepting any login and failing every request after it.
    log.warn('No dashboard login configured: set BUNWA_DASHBOARD_USERNAME and BUNWA_DASHBOARD_PASSWORD to use the dashboard.');
    app.get('/api/dashboard/login', (c) =>
      c.json(
        {
          ok: false,
          message: 'Dashboard login is not configured on the server. Set BUNWA_DASHBOARD_USERNAME and BUNWA_DASHBOARD_PASSWORD, then restart.',
        },
        401,
      ),
    );
  } else {
    app.get('/api/dashboard/login', (c) => c.json({ ok: true }));
  }

  // Serve custom dashboard
  const customDashboardPath = join(import.meta.dir, '..', 'frontend-dist');
  if (existsSync(customDashboardPath)) {
    app.use('/*', async (c, next) => {
      const path = new URL(c.req.url).pathname;
      // Skip API and other non-static routes
      if (path.startsWith('/api/') || path.startsWith('/ping') || path.startsWith('/health') || path.startsWith('/mcp') || path.startsWith('/webhook/') || path.startsWith('/ws')) {
        return next();
      }
      const filePath = join(customDashboardPath, path === '/' ? 'index.html' : path);

      if (!isPathSafe(filePath, customDashboardPath)) {
        return next();
      }

      const file = await serveStaticFile(filePath, c.req.header('if-none-match') ?? null, c.req.header('accept-encoding') ?? null);
      if (file) {
        return file;
      }

      // SPA fallback: serve index.html for all non-file routes
      const indexFile = await serveStaticFile(
        join(customDashboardPath, 'index.html'),
        c.req.header('if-none-match') ?? null,
        c.req.header('accept-encoding') ?? null,
      );
      if (indexFile) {
        return indexFile;
      }

      return next();
    });

    log.info(`Custom dashboard available at: /`);
  }

  // Serve dashboard static files
  if (dashboardConfig.enabled) {
    const dashboardPath = join(import.meta.dir, '..', 'dashboard');

    // If the official dashboard hasn't been downloaded, fall back to the custom one
    const effectiveDashboardPath = existsSync(dashboardPath) ? dashboardPath : customDashboardPath;

    if (existsSync(effectiveDashboardPath)) {
      if (effectiveDashboardPath === customDashboardPath) {
        log.info('Official dashboard not found at /dashboard, using custom dashboard instead');
      }

      const credentials = dashboardConfig.credentials;
      if (credentials) {
        app.use(dashboardConfig.dashboardUri + '/*',
          basicAuthMiddleware(credentials[0], credentials[1])
        );
      }

      app.use(dashboardConfig.dashboardUri + '/*', async (c, next) => {
        const path = new URL(c.req.url).pathname;
        const filePath = join(effectiveDashboardPath, path.replace(dashboardConfig.dashboardUri, ''));

        if (!isPathSafe(filePath, effectiveDashboardPath)) {
          return next();
        }

        const file = await serveStaticFile(filePath, c.req.header('if-none-match') ?? null, c.req.header('accept-encoding') ?? null);
        return file ?? next();
      });

      log.info(`Dashboard available at: ${dashboardConfig.dashboardUri}`);
    } else {
      log.warn('Dashboard directory not found, serving disabled dashboard');
    }
  }

  // API routes
  const apiRouter = createApiRouter();
  app.route('/', apiRouter);

  // Chatwoot webhook routes (no auth — verified by HMAC signature header)
  const chatwootAppService = container.resolve(ChatwootAppService);
  app.route('/webhook/chatwoot', createChatwootWebhookRouter(chatwootAppService));

  // MCP (Model Context Protocol) server — stateless, new server per request.
  // Mounted only when MCP_ENABLED is not false; when the server is keyless the
  // exposure is logged loudly so it never comes as a surprise.
  const mcpEnabled = !['false', '0', 'no', 'off'].includes(
    (process.env.MCP_ENABLED ?? '').toLowerCase(),
  );
  if (mcpEnabled) {
    const mcpRouter = createMcpRouter(sessionManager);
    app.route('/', mcpRouter);
    log.info('MCP server available at POST /mcp');
    if (!apiKey && allowNoAuth) {
      log.warn(
        'MCP is reachable without authentication (BUNWA_ALLOW_NO_AUTH=true and no BUNWA_API_KEY). Set BUNWA_API_KEY or MCP_ENABLED=false.',
      );
    }
  } else {
    log.info('MCP server disabled (MCP_ENABLED=false)');
  }

  // Initialize Chatwoot app service (loads configs, subscribes to events)
  chatwootAppService.init(sessionManager).catch((err) => {
    log.error({ err }, 'Failed to initialize Chatwoot app service');
  });

  const port = config.port;
  log.info(`WhatsApp HTTP API is running on: http://localhost:${port}`);

  const wsHandler = createWebSocketHandler();

  // Expired uploads are deleted on boot and every 10 minutes.
  const uploadSweep = () =>
    new UploadStore().sweep().catch((err) => log.warn({ err }, 'Upload sweep failed'));
  void uploadSweep();
  setInterval(uploadSweep, 10 * 60 * 1000).unref?.();

  // Create server with WebSocket support
  const server = Bun.serve({
    port,
    // Reject oversized bodies at the protocol level. The cap is the upload
    // limit (UPLOAD_MAX_BYTES), because uploads are the largest bodies we take;
    // the /api/* middleware keeps every other route at 10MB and returns a
    // friendlier JSON 413 when a Content-Length header is present.
    maxRequestBodySize: uploadMaxBytes(),
    // Model probes and other slow upstreams can take 20s+; Bun's default idle
    // timeout closes the client connection before the handler answers, which
    // surfaces as an empty reply in curl and the dashboard.
    idleTimeout: 120,
    fetch: async (reqAny, server) => {
      const req = reqAny as any; // bun-types Request variance across versions
      // Handle WebSocket upgrade for /ws path
      const url = new URL(req.url);
      if (url.pathname === '/ws') {
        // Same rules as the REST API: ticket, master or per-session key,
        // dashboard credentials, or keyless dev mode (see websocket-auth.ts).
        const auth = await authenticateWebSocket(req, url, {
          apiKey: config.getApiKey(),
          dashboardCredentials: container.resolve(DashboardConfigServiceCore).credentials,
          allowNoAuth: isNoAuthAllowed(),
          manager: sessionManager,
          tickets: wsTickets,
        });
        if (!auth.ok) {
          log.info(`WS /ws ${auth.status} unauthorized (${auth.reason})`);
          return new Response('Unauthorized', { status: auth.status });
        }
        const scope = resolveWsSession(auth.principal, url.searchParams.get('session'));
        if (!scope.ok) {
          log.info('WS /ws 403 forbidden (session-scoped key asked for another session)');
          return new Response('Forbidden', { status: 403 });
        }

        log.info(`WS /ws upgrade attempt session=${scope.session} events=${url.searchParams.get('events') || '*'}`);
        const upgraded = server.upgrade(req, {
          data: { url: req.url, session: scope.session } as any,
        });
        if (upgraded) {
          return undefined; // WebSocket upgrade successful
        }
        log.warn(`WS /ws upgrade failed`);
        return new Response('WebSocket upgrade failed', { status: 400 });
      }

      // Forward to Hono for all other requests
      return app.fetch(req);
    },
    websocket: {
      // Event payloads are repetitive JSON — compression cuts bandwidth on the
      // event stream substantially (per-message deflate).
      perMessageDeflate: true,
      open: wsHandler.open,
      message: wsHandler.message,
      close: wsHandler.close,
    },
  });

  log.info(`Server running on port ${port}`);

  // Share server instance with rate-limiter for socket-IP keying
  setBunServer(server);

  // Graceful shutdown
  shutdownService.setShutdownCallback(async () => {
    log.info('Shutting down gracefully...');
    server.stop();

    // Stop every live engine before the process dies. WEBJS keeps its WhatsApp
    // credentials in Chrome's LocalAuth profile; killing Chrome with the process
    // can leave that profile unflushed and the next boot asks for a QR again.
    try {
      const sessions = await sessionManager.getSessions(true);
      await Promise.race([
        Promise.allSettled(sessions.map((s) => sessionManager.stop(s.name))),
        new Promise((resolve) => setTimeout(resolve, 15_000)),
      ]);
      log.info('All sessions stopped');
    } catch (err) {
      log.warn({ err }, 'Failed to stop sessions during shutdown');
    }
  });
  shutdownService.setReadyCheck(() => true);
  shutdownService.registerSignals();
}

bootstrap().catch((error) => {
  log.error(error, `Failed to start BunWa: ${error}`);
  process.exit(1);
});
