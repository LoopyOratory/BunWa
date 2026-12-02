import { injectable, inject, container } from 'tsyringe';
import { existsSync } from 'fs';
import { join } from 'path';
import { EMPTY, merge, Observable, map, Subject } from 'rxjs';
import { WhatsappConfigService } from '../config.service';
import { WhatsappSession } from './session/session.abc';
import { resolveEngineStorageDir } from './storage/storage-namespace';
import { WhatsappSessionBunWebCore } from './engines/bunweb/session.bunweb.core';
import { VERSION, BUNWAVersion } from '../version';
import {
  BUNWAEngine,
  BUNWAEvents,
  BUNWASessionStatus,
  normalizeBunwaEngine,
} from '../structures/enums.dto';
import {
  SessionConfig,
  SessionInfo,
} from '../structures/sessions.dto';
import { DefaultMap } from '../utils/DefaultMap';
import { getBrowserExecutablePath } from './session/session.browser';
import { SwitchObservable } from '../utils/reactive/SwitchObservable';
import {
  NotFoundException,
  BadRequestException,
  UnprocessableEntityException,
} from './exceptions';
import { LocalStoreCore } from './storage/LocalStoreCore';
import { SessionIndexFile } from './session/session-index-file';
import { BunwebStorageFactoryCore } from './engines/bunweb/store/BunwebStorageFactoryCore';
import { WebhookDelivery } from './webhook-delivery';
import { AuditService, AuditAction } from './audit/audit.service';
import { buildMediaStorage } from './media/MediaStorageFactory';
import { MediaManager } from './media/MediaManager';
import AsyncLock from 'async-lock';
import pino from 'pino';
import { buildLidResolver } from './webhook-lid-resolver';
import { EventBuffer, type BufferedEvent } from './event-buffer';

// Lazily computed (not a top-level const) so BUNWA_LOCAL_STORE_BASE_DIR can be
// overridden — e.g. by tests, via bunfig.toml's [test] preload — to point at
// an isolated temp directory instead of the real session storage location.
// A test suite that resolves SessionManager directly (bypassing
// restoreSessions(), so its in-memory sessionConfigs starts empty) will
// overwrite .sessions-index.json with its own incomplete state on the first
// upsert()/delete() call; without this override that clobbers real,
// already-paired sessions' config every time `bun test` runs locally.
function getSessionsDir(): string {
  const base = process.env.BUNWA_LOCAL_STORE_BASE_DIR || join(process.cwd(), '.sessions');
  // Engine-rename compat: an existing deployment's index lives in the legacy
  // 'noweb' directory; keep reading it there instead of silently starting an
  // empty index under the renamed engine directory.
  return resolveEngineStorageDir(base);
}
function getSessionsIndexPath(): string {
  return join(getSessionsDir(), '.sessions-index.json');
}

const REST_KEY_TOUCH_PERSIST_MS = 60_000;

@injectable()
export class SessionManager {
  private sessions: Map<string, WhatsappSession> = new Map();
  /**
   * Emits each time a session object is created (start or restart). Services
   * that listen to a session's events (Chatwoot) subscribe here so they reach
   * the new instance, not the stopped one.
   */
  readonly sessionStarted$ = new Subject<{ name: string; session: WhatsappSession }>();
  private sessionConfigs: Map<string, SessionConfig> = new Map();
  private lock: any;
  private logger: any;
  private events2: DefaultMap<BUNWAEvents, SwitchObservable<any>>;
  /** Rolling window for the Event monitor; not persisted. */
  private readonly eventHistory = new EventBuffer(30 * 60_000, 5000);

  private webhook: WebhookDelivery | null = null;
  private subscriptions: Map<string, Array<{ unsubscribe: () => void }>> = new Map();
  // Tracked separately from `subscriptions` (which also holds the
  // audit status-tracking subscription) so resyncWebhooks() can tear down
  // and rebuild just the webhook wiring without dropping session-status
  // audit logging as a side effect.
  private webhookSubscriptions: Map<string, Array<{ unsubscribe: () => void }>> = new Map();
  private auditService: AuditService | null = null;
  /** When each session entered its current status (ms), for "Working · 2d". */
  private statusSince: Map<string, { status: string; at: number }> = new Map();

  /** Lazily resolved: AuditService is registered in the DI container after
   *  SessionManager is constructed (see di/container.ts), so it can't be
   *  taken as a constructor dependency. */
  private get audit(): AuditService {
    if (!this.auditService) {
      this.auditService = container.resolve(AuditService);
    }
    return this.auditService;
  }

  constructor(
    @inject(WhatsappConfigService) private config: WhatsappConfigService,
  ) {
    this.lock = new AsyncLock({
      timeout: 5_000,
      maxPending: Infinity,
      maxExecutionTime: 30_000,
    });
    this.logger = pino({ name: 'SessionManager' });
    this.events2 = new DefaultMap<BUNWAEvents, SwitchObservable<any>>(
      (event) => new SwitchObservable<any>(),
    );
    // Keep a rolling window for the Event monitor. Staying subscribed to every
    // wildcard stream also keeps its SwitchObservable alive, so sessions
    // started later are folded in by the existing refresh logic.
    for (const event of Object.values(BUNWAEvents)) {
      this.events2.get(event).subscribe((emitted: any) => {
        if (!emitted || typeof emitted !== 'object') return;
        if (typeof emitted.session !== 'string' || emitted.session === '*') return;
        this.eventHistory.push(event, emitted.session, emitted.payload);
      });
    }
    // Always initialize webhook delivery: per-session webhooks carry their own
    // URL, so delivery must work even when the global WEBHOOK_URL is unset.
    // (deliver() no-ops gracefully when neither a per-call nor global URL exists.)
    this.webhook = new WebhookDelivery(config);
  }

  async startPredefinedSessions(): Promise<void> {
    const startSessions = this.config.startSessions;
    for (const sessionName of startSessions) {
      await this.withLock(sessionName, async () => {
        this.logger.info(`Starting predefined session: ${sessionName}`);
        await this._start(sessionName);
      });
    }
  }

  async withLock(name: string, fn: () => any): Promise<any> {
    return this.lock.acquire(name, fn);
  }

  getEngine(engine: BUNWAEngine): new (...args: any[]) => WhatsappSession {
    if (engine === BUNWAEngine.WEBJS) {
      // Dynamic import so we don't load puppeteer/chrome at boot
      const { WhatsappSessionWebJs } = require('./engines/webjs/session.webjs.core');
      return WhatsappSessionWebJs;
    }
    if (VERSION.tier === BUNWAVersion.PLUS) {
      // Dynamic import so the free/CORE tier never pulls in src/plus at all
      const { WhatsappSessionBunWebPlus } = require('../plus/session.bunweb.plus');
      return WhatsappSessionBunWebPlus;
    }
    return WhatsappSessionBunWebCore as any;
  }

  get EngineClass(): new (...args: any[]) => WhatsappSession {
    // Default to BUNWEB, session config overrides in start()
    return this.getEngine(BUNWAEngine.BUNWEB);
  }

  /** The running session object, or undefined when it is stopped or unknown. */
  getRunningSession(name: string): WhatsappSession | undefined {
    return this.sessions.get(name) ?? undefined;
  }

  getSessionEvent(session: string, event: BUNWAEvents): Observable<any> {
    // Use per-session event observable if session is specified
    if (session && session !== '*') {
      try {
        const sessionObj = this.getSession(session);
        return sessionObj.getEventObservable(event);
      } catch {
        // Session not found, return empty observable
        return EMPTY;
      }
    }
    // Wildcard subscription: `events2.get(event)` returns a long-lived
    // SwitchObservable shared by every wildcard subscriber. Refresh it now
    // so a brand-new subscriber immediately sees the current session set,
    // and refresh it again whenever sessions start/stop (see
    // refreshAllWildcardEvents) so already-connected subscribers keep
    // receiving events from sessions started/stopped after they connected.
    const observable = this.events2.get(event);
    this.refreshWildcardEvent(event);
    return observable;
  }

  getSessionEvents(session: string, events: BUNWAEvents[]): Observable<any> {
    // Tag each event with its type/session before merging: the underlying
    // per-event observables (WAMessage, WAMessageAck, WAMessageReaction,
    // session-status payloads, etc.) carry no self-describing "event" field,
    // so once multiple event types are merged into one stream, consumers
    // (Event Monitor, Chat page) have no way to tell them apart without it.
    return merge(
      ...events.map((event) =>
        this.getSessionEvent(session, event).pipe(
          map((emitted) => {
            // The wildcard stream carries `{ session, payload }` envelopes so
            // the Event monitor can show the account that emitted the event.
            if (session === '*') {
              return {
                event,
                session: emitted?.session ?? '*',
                payload: emitted?.payload,
                timestamp: Date.now(),
              };
            }
            return { event, session, payload: emitted, timestamp: Date.now() };
          }),
        ),
      ),
    );
  }

  /** Recent events for the Event monitor, newest last. */
  getEventHistory(session: string, sinceMs: number): BufferedEvent[] {
    return this.eventHistory.list(session, sinceMs);
  }

  /**
   * Build the merged observable of every currently-running session's event
   * stream for a single event type. Used to (re)populate the wildcard
   * SwitchObservable in `events2`.
   */
  private computeWildcardMerge(event: BUNWAEvents): Observable<any> {
    const sessionObservables: Observable<any>[] = [];
    for (const [name, sessionObj] of this.sessions) {
      if (!sessionObj) continue;
      try {
        // Tag the emitting session before merging: the merged stream is used
        // by wildcard subscribers (the Event monitor), which otherwise cannot
        // tell which account produced an event.
        sessionObservables.push(
          sessionObj.getEventObservable(event).pipe(map((payload) => ({ session: name, payload }))),
        );
      } catch {
        // Session doesn't expose this event; skip
      }
    }
    return sessionObservables.length > 0 ? merge(...sessionObservables) : EMPTY;
  }

  /**
   * Re-point the wildcard SwitchObservable for a single event type at a
   * fresh merge of currently-running sessions. No-ops if nobody has ever
   * subscribed to this event via the wildcard path (avoids creating
   * unnecessary SwitchObservable instances).
   */
  private refreshWildcardEvent(event: BUNWAEvents): void {
    if (!this.events2.has(event)) return;
    this.events2.get(event).switch(this.computeWildcardMerge(event));
  }

  /**
   * Refresh every wildcard event stream that currently has at least one
   * subscriber. Call this whenever the running-session set changes (a
   * session starts, stops, or is removed) so live wildcard subscribers
   * (e.g. the Event Monitor) keep receiving events from sessions that
   * didn't exist yet when they connected.
   */
  private refreshAllWildcardEvents(): void {
    for (const event of this.events2.keys()) {
      this.refreshWildcardEvent(event);
    }
  }

  async start(name: string): Promise<any> {
    return this.withLock(name, () => this._start(name));
  }

  private async _start(name: string): Promise<any> {
    const sessionConfig = this.sessionConfigs.get(name) || {};
    // Determine engine type from config, default to BUNWEB
    const engineRaw = sessionConfig?.engine || 'BUNWEB';
    const engine = engineRaw.toUpperCase() === 'WEBJS' ? BUNWAEngine.WEBJS : BUNWAEngine.BUNWEB;

    // Validate Chrome availability for webjs
    if (engine === BUNWAEngine.WEBJS) {
      const chromePath = getBrowserExecutablePath();
      if (!existsSync(chromePath)) {
        throw new BadRequestException(
          'whatsapp-web.js requires Chrome/Chromium. ' +
          'Install it or set CHROME_PATH environment variable.\n' +
          `Checked: ${getBrowserExecutablePath()}`
        );
      }
    }

    const EngineClass = this.getEngine(engine);

    const logger = pino({ name: `Session.${name}` });
    const store = new LocalStoreCore();
    await store.init(name);

    let mediaManager: any;
    try {
      const storage = await buildMediaStorage(this.config.baseUrl, logger);
      mediaManager = new MediaManager(storage, this.config.mimetypes, logger);
    } catch (err: any) {
      logger.error(
        { err },
        `Failed to initialize media storage (BUNWA_STORAGE_TYPE=${process.env.BUNWA_STORAGE_TYPE || 'local'}); ` +
          'downloaded media will not be persisted for this session (mimetype/filename metadata only)',
      );
      mediaManager = new MediaManager(null, this.config.mimetypes, logger);
    }

    const session = new EngineClass({
      name,
      printQR: true,
      mediaManager,
      loggerBuilder: {
        child: (bindings: any) => logger.child(bindings),
      } as any,
      sessionStore: store,
      proxyConfig: sessionConfig.proxy,
      sessionConfig,
      engineConfig: {},
      ignore: this.config.getIgnoreChatsConfig(),
    });

    this.sessions.set(name, session);
    this.markStatus(name, BUNWASessionStatus.STARTING);
    this.refreshAllWildcardEvents();
    this.audit.logInfo(AuditAction.SESSION_STARTED, { sessionName: name });

    // Collect all subscriptions for this session for later resync/cleanup
    const sessionSubs: Array<{ unsubscribe: () => void }> = [];

    // Track status transitions for connect/disconnect/QR audit events
    let previousStatus: BUNWASessionStatus | null = null;
    try {
      const statusSub = session.getEventObservable(BUNWAEvents.SESSION_STATUS).subscribe({
        next: (data: any) => {
          const status = data?.status as BUNWASessionStatus | undefined;
          if (!status) return;
          this.markStatus(name, status);
          if (status === BUNWASessionStatus.SCAN_QR_CODE) {
            this.audit.logInfo(AuditAction.SESSION_QR_GENERATED, { sessionName: name });
          } else if (status === BUNWASessionStatus.WORKING) {
            this.audit.logInfo(AuditAction.SESSION_CONNECTED, { sessionName: name });
          } else if (previousStatus === BUNWASessionStatus.WORKING) {
            this.audit.logWarn(AuditAction.SESSION_DISCONNECTED, { sessionName: name });
          }
          previousStatus = status;
        },
      });
      sessionSubs.push(statusSub);
    } catch {
      // Session doesn't support this event
    }

    // Webhook subscriptions are tracked separately (see webhookSubscriptions)
    // so a settings-triggered resync doesn't disturb the subscription above.
    const webhookSubs: Array<{ unsubscribe: () => void }> = [];
    this.subscribeAllWebhooks(name, session, sessionConfig, webhookSubs);
    this.webhookSubscriptions.set(name, webhookSubs);

    // Store subscriptions for later resync/cleanup
    this.subscriptions.set(name, sessionSubs);
    this.sessionStarted$.next({ name, session });

    // Start the session in background
    (session as any).start().catch((error: any) => {
      this.logger.error(`Session ${name} failed to start:`, error.stack || error.message);
      this.audit.logError(AuditAction.SESSION_STOPPED, {
        sessionName: name,
        errorMessage: error?.message || String(error),
      });
      // Only remove from map if it's still the same session (avoid race)
      if (this.sessions.get(name) === session) {
        this.sessions.delete(name);
        this.refreshAllWildcardEvents();
      }
    });

    this.logger.info(`Session ${name} started`);

    return {
      name,
      status: BUNWASessionStatus.STARTING,
      config: sessionConfig,
    };
  }

  async stop(name: string, silent: boolean = false): Promise<void> {
    return this.withLock(name, () => this._stop(name, silent));
  }

  private async _stop(name: string, silent: boolean = false): Promise<void> {
    const session = this.sessions.get(name);
    if (session) {
      await (session as any).stop();
      this.sessions.set(name, null as any);
      this.markStatus(name, BUNWASessionStatus.STOPPED);
      this.refreshAllWildcardEvents();
      if (!silent) {
        this.logger.info(`Session ${name} stopped`);
        this.audit.logInfo(AuditAction.SESSION_STOPPED, { sessionName: name });
      }
    }
  }

  async restart(name: string): Promise<any> {
    return this.withLock(name, async () => {
      await this._stop(name, true);
      return this._start(name);
    });
  }

  private markStatus(name: string, status: string): void {
    if (this.statusSince.get(name)?.status === status) return;
    this.statusSince.set(name, { status, at: Date.now() });
  }

  /**
   * When the session entered its current status, or null when that is not
   * known (a session restored as stopped at boot has no recorded change).
   */
  getStatusSince(name: string): number | null {
    const entry = this.statusSince.get(name);
    if (!entry) return null;
    const session = this.sessions.get(name);
    const current = (session as any)?.status || BUNWASessionStatus.STOPPED;
    return entry.status === current ? entry.at : null;
  }

  getSession(name: string): WhatsappSession {
    const session = this.sessions.get(name);
    if (!session) {
      throw new NotFoundException(`Session ${name} not found`);
    }
    return session;
  }

  async getWorkingSession(name: string): Promise<WhatsappSession> {
    // Distinguish "unknown name" from "known but not connected" so callers can
    // answer 404 and 422 respectively. A stopped session is known (the name is
    // in the map with a null value), so it also reports as not connected.
    if (!this.sessions.has(name)) {
      throw new NotFoundException(`Session ${name} not found`);
    }
    const session = this.sessions.get(name);
    const status = (session as any)?.status || BUNWASessionStatus.STOPPED;
    if (status !== BUNWASessionStatus.WORKING) {
      throw new UnprocessableEntityException(
        `Session ${name} is not connected (status: ${status}). Start the session and try again.`,
      );
    }
    return session as WhatsappSession;
  }

  getSessionConfig(name: string): SessionConfig | undefined {
    return this.sessionConfigs.get(name);
  }

  async getSessions(all: boolean = false): Promise<SessionInfo[]> {
    const sessions: SessionInfo[] = [];
    for (const [name, session] of this.sessions) {
      sessions.push({
        name,
        status: session ? (session as any).status || BUNWASessionStatus.STOPPED : BUNWASessionStatus.STOPPED,
        config: this.sessionConfigs.get(name) || {},
        presence: session ? (session as any).presence || null : null,
        timestamps: {
          activity: session?.getLastActivityTimestamp?.() || undefined,
        },
      });
    }
    return sessions;
  }

  async exists(name: string): Promise<boolean> {
    return this.sessions.has(name);
  }

  isRunning(name: string): boolean {
    return this.sessions.has(name) && this.sessions.get(name) !== null;
  }

  async restoreSessions(): Promise<void> {
    const index = await this.loadSessionIndex();
    const shouldRestart = this.config.shouldRestartAllSessions;
    for (const [name, config] of Object.entries(index)) {
      this.sessionConfigs.set(name, config as SessionConfig);
      if (!this.sessions.has(name)) {
        this.sessions.set(name, null as any);  // Mark as stopped, ready to start
      }
    }
    this.logger.info(`Restored ${Object.keys(index).length} sessions from disk`);
    for (const [name, config] of Object.entries(index)) {
      // Start on boot when the global flag is set (restart all) or the
      // session has per-session auto-start enabled in its config.
      const autoStart = shouldRestart || (config as SessionConfig)?.autoStart === true;
      if (!autoStart) {
        continue;
      }
      if (this.sessions.get(name) !== null) {
        continue;
      }
      this.logger.info(`Auto-starting session: ${name}`);
      try {
        await this.start(name);
      } catch (err: any) {
        this.logger.error(
          `Failed to auto-start session ${name}: ${err.message}`,
        );
      }
    }
  }

  private sessionIndexFile?: SessionIndexFile;

  /** Resolved per call so a test-time BUNWA_LOCAL_STORE_BASE_DIR override is honoured. */
  private getSessionIndexFile(): SessionIndexFile {
    const path = getSessionsIndexPath();
    if (this.sessionIndexFile?.path !== path) {
      this.sessionIndexFile = new SessionIndexFile(path);
    }
    return this.sessionIndexFile;
  }

  private buildSessionIndex(): Record<string, any> {
    const index: Record<string, any> = {};
    for (const [name, config] of this.sessionConfigs) {
      index[name] = { ...config };
    }
    // Also include sessions that exist but have no config
    for (const [name, session] of this.sessions) {
      if (!index[name]) {
        index[name] = {};
      }
      // Save the current status so we can restore it
      if (session) {
        index[name]._status = (session as any).status || 'STOPPED';
      } else {
        index[name]._status = 'STOPPED';
      }
    }
    return index;
  }

  private async saveSessionIndex(): Promise<void> {
    await this.getSessionIndexFile().write(() => this.buildSessionIndex());
  }

  private async loadSessionIndex(): Promise<Record<string, SessionConfig>> {
    return this.getSessionIndexFile().read();
  }

  /**
   * Validate session name — reject names that could cause path traversal
   * or other security issues.
   */
  private validateSessionName(name: string): void {
    if (!name || typeof name !== 'string') {
      throw new BadRequestException('Session name is required');
    }
    if (name.length > 64) {
      throw new BadRequestException('Session name must be 64 characters or less');
    }
    // Reject path traversal and filesystem-unsafe characters
    if (/[/\\:*?"<>|.\s]/.test(name)) {
      throw new BadRequestException(
        'Session name contains invalid characters (no spaces, dots, slashes, or special chars)'
      );
    }
    if (name === '.' || name === '..') {
      throw new BadRequestException('Session name cannot be . or ..');
    }
  }

  /**
   * Persist a session config.
   *
   * `restApiKeys` and `mcp.apiKeyHash` are server-managed: generic callers
   * (dashboard settings form, API clients, a scoped key with the `setting`
   * action) can neither set nor clear them. Only server-side key management
   * (the MCP/REST key routes) may write them, by passing
   * `{ allowManagedKeys: true }`.
   */
  async upsert(
    name: string,
    config?: SessionConfig,
    options: { allowManagedKeys?: boolean } = {},
  ): Promise<void> {
    this.validateSessionName(name);
    if (config) {
      const existing = this.sessionConfigs.get(name);
      const existingMcp = existing?.mcp;
      const existingRestKeys = existing?.restApiKeys;
      const managedMcpKeys = ['apiKeyHash', 'apiKeyCiphertext', 'apiKeyPrefix', 'apiKeyCreatedAt'] as const;

      if (options.allowManagedKeys) {
        // Key-management writes: keep server-managed fields the caller
        // omitted (the dashboard settings form rebuilds config from scratch
        // and never echoes them back) and accept the ones it supplied.
        const preserved: Record<string, unknown> = {};
        for (const key of managedMcpKeys) {
          if (existingMcp?.[key] && !config.mcp?.[key]) preserved[key] = existingMcp[key];
        }
        if (Object.keys(preserved).length > 0) {
          config = { ...config, mcp: { ...(config.mcp || {}), ...preserved } as typeof config.mcp };
        }
        if (existingRestKeys?.length && !config.restApiKeys) {
          config = { ...config, restApiKeys: existingRestKeys };
        }
      } else {
        const mcp = config.mcp ? { ...config.mcp } : undefined;
        if (mcp) {
          for (const key of managedMcpKeys) delete mcp[key];
        }
        const preserved: Record<string, unknown> = {};
        for (const key of managedMcpKeys) {
          if (existingMcp?.[key]) preserved[key] = existingMcp[key];
        }
        if (Object.keys(preserved).length > 0) {
          config = { ...config, mcp: { ...(mcp || {}), ...preserved } as typeof config.mcp };
        } else if (mcp && Object.keys(mcp).length > 0) {
          config = { ...config, mcp };
        } else if (config.mcp) {
          config = { ...config };
          delete config.mcp;
        }

        if (existingRestKeys?.length) {
          config = { ...config, restApiKeys: existingRestKeys };
        } else if (config.restApiKeys) {
          config = { ...config };
          delete config.restApiKeys;
        }
      }
      this.sessionConfigs.set(name, config);
      this.sessions.get(name)?.updateIgnoreConfig({
        ...this.config.getIgnoreChatsConfig(),
        ...config.ignore,
      });
    }
    if (!this.sessions.has(name)) {
      this.sessions.set(name, null as any);
      this.audit.logInfo(AuditAction.SESSION_CREATED, { sessionName: name });
    }
    await this.saveSessionIndex();
  }

  /**
   * Record that a REST API key was used. Metadata only (lastUsedAt); the
   * request path calls this fire-and-forget so auth never waits on disk I/O.
   */
  async touchRestApiKey(name: string, keyId: string): Promise<void> {
    const config = this.sessionConfigs.get(name);
    const record = config?.restApiKeys?.find((key) => key.id === keyId);
    if (!record) return;
    const now = Date.now();
    const previous = record.lastUsedAt ? Date.parse(record.lastUsedAt) : 0;
    record.lastUsedAt = new Date(now).toISOString();
    // Persist at most once a minute per key: every scoped request lands here,
    // and rewriting the whole index each time is wasted I/O. The in-memory
    // value is current and rides along with the next save.
    if (now - previous < REST_KEY_TOUCH_PERSIST_MS) return;
    await this.saveSessionIndex();
  }

  async delete(name: string): Promise<void> {
    return this.withLock(name, async () => {
      const session = this.sessions.get(name);
      if (session) {
        await this._stop(name, true);
      }
      await this.deleteSessionStore(name);
      this.sessions.delete(name);
      this.sessionConfigs.delete(name);
      this.statusSince.delete(name);
      await this.saveSessionIndex();
      this.audit.logInfo(AuditAction.SESSION_DELETED, { sessionName: name });
    });
  }

  /**
   * Drop the deleted session's chat/message store. Without this its rows
   * outlived the session: on Postgres they showed up in other sessions, and a
   * new session reusing the name inherited them. A failure is logged, not
   * thrown, so an unreachable database cannot block deleting the session.
   */
  private async deleteSessionStore(name: string): Promise<void> {
    try {
      const store = new LocalStoreCore();
      await new BunwebStorageFactoryCore().deleteStorage(store, name);
    } catch (err: any) {
      this.logger.error(
        { err },
        `Session ${name} was deleted but its message store could not be removed: ${err?.message || err}`,
      );
    }
  }

  async logout(name: string): Promise<void> {
    const session = this.sessions.get(name);
    if (session) {
      await (session as any).logout?.();
    }
    await this.delete(name);
  }

  async unpair(name: string): Promise<void> {
    const session = this.sessions.get(name);
    if (session) {
      await (session as any).unpair?.();
    }
    this.audit.logWarn(AuditAction.SESSION_FORCE_KILLED, { sessionName: name });
    await this.delete(name);
  }

  /**
   * Subscribe to the common events delivered to the global env-configured
   * webhook (WEBHOOK_URL). Pushes the created subscriptions onto `sink` so the
   * caller can track them for later resync/cleanup. No-op when no global
   * webhook is configured.
   */
  private subscribeGlobalWebhooks(
    name: string,
    session: WhatsappSession,
    sink: Array<{ unsubscribe: () => void }>,
  ): void {
    if (!this.webhook) return;

    const globalEvents = [
      BUNWAEvents.SESSION_STATUS,
      BUNWAEvents.MESSAGE,
      BUNWAEvents.MESSAGE_ANY,
    ];
    for (const event of globalEvents) {
      try {
        const sub = session.getEventObservable(event).subscribe({
          next: (data: any) => {
            this.webhook!.deliver({
              event,
              session: name,
              timestamp: Date.now(),
              data,
            });
          },
        });
        sink.push(sub);
      } catch {
        // Session doesn't support this event
      }
    }
  }

  /**
   * Subscribe both the global env-config webhook and every per-session
   * webhook in `sessionConfig.webhooks` to their configured events, pushing
   * all created subscriptions onto `sink`. Shared by _start() and
   * resyncWebhooks() so both wire up webhooks identically.
   */
  private subscribeAllWebhooks(
    name: string,
    session: WhatsappSession,
    sessionConfig: SessionConfig,
    sink: Array<{ unsubscribe: () => void }>,
  ): void {
    this.subscribeGlobalWebhooks(name, session, sink);

    const sessionWebhooks = sessionConfig.webhooks || [];
    for (const wh of sessionWebhooks) {
      if (wh.enabled === false || !wh.url) continue;

      const deliveryConfig = {
        url: wh.url,
        method: wh.method,
        secret: wh.hmac?.key,
        retries: wh.retries?.attempts ?? 3,
        retryDelayMs: (wh.retries?.delaySeconds ?? 2) * 1000,
        retryPolicy: wh.retries?.policy,
        customHeaders: wh.customHeaders?.reduce((acc: Record<string, string>, h: any) => {
          acc[h.name] = h.value;
          return acc;
        }, {}),
        filters: wh.filters,
      };

      const allEvents = Object.values(BUNWAEvents);
      const webhookEvents = wh.events.includes('*')
        ? allEvents
        : allEvents.filter(e => wh.events.includes(e));

      for (const event of webhookEvents) {
        try {
          const sub = session.getEventObservable(event).subscribe({
            next: async (data: any) => {
              // Map @lid senders to phone numbers so a Sender filter of a
              // phone number matches them (only when a filter needs it).
              const resolveLid = await buildLidResolver(
                deliveryConfig.filters,
                data,
                (lid) => session.findPNByLid(lid),
              ).catch(() => undefined);
              this.webhook!.deliver({
                event,
                session: name,
                timestamp: Date.now(),
                data,
              }, deliveryConfig, resolveLid);
            },
          });
          sink.push(sub);
        } catch {
          // Session doesn't support this event
        }
      }
    }
  }

  /**
   * Resubscribe all webhook subscriptions for a session — unsubscribes the
   * existing webhook subscriptions (and only those; the audit status-tracking
   * subscription in `subscriptions` is untouched) then re-creates them from
   * the current config. Called after any session-config change that could
   * affect webhooks, so a webhook added/edited while the session is already
   * running takes effect immediately instead of only on the next restart.
   */
  async resyncWebhooks(name: string): Promise<void> {
    const existing = this.webhookSubscriptions.get(name);
    if (existing) {
      for (const sub of existing) {
        try { sub.unsubscribe(); } catch { /* ignore */ }
      }
    }
    this.webhookSubscriptions.delete(name);

    // Re-subscribe only if the session is still active
    const session = this.sessions.get(name);
    if (!session || !this.webhook) return;

    const sessionConfig = this.sessionConfigs.get(name) || {};
    const webhookSubs: Array<{ unsubscribe: () => void }> = [];
    this.subscribeAllWebhooks(name, session, sessionConfig, webhookSubs);
    this.webhookSubscriptions.set(name, webhookSubs);
  }
}
