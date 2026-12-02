import type { ServerWebSocket } from 'bun';
import { SessionManager } from '../core/manager.core';
import { BUNWAEvents } from '../structures/enums.dto';
import { EventWildUnmask } from '../utils/events';
import pino from 'pino';

const log = pino({ name: 'WebSocket' });
let sessionManagerInstance: SessionManager | null = null;

export function setSessionManager(manager: SessionManager) {
  sessionManagerInstance = manager;
}

export interface WSData {
  subscription?: { unsubscribe: () => void };
  session?: string;
  events?: string[];
  url?: string;
}

type WSCtx = ServerWebSocket<WSData>;

export function createWebSocketHandler() {
  return {
    open(ws: WSCtx) {
      try {
        if (!sessionManagerInstance) {
          log.warn('WebSocket: SessionManager not initialized');
          ws.close(1011, 'Server not ready');
          return;
        }

        // Bun's websocket `open` handler does NOT receive the upgrade
        // request. The fetch handler passes the request URL via
        // `server.upgrade(req, { data })`, so read it from `ws.data`.
        const urlString = ws.data?.url || 'http://localhost/ws';
        const url = new URL(urlString);
        // The upgrade handler resolved the session the caller may stream (a
        // session-scoped key is pinned to its own); fall back to the query.
        const sessionParam = ws.data?.session || url.searchParams.get('session') || '*';
        const eventsParam = url.searchParams.get('events') || '*';

        const events = EventWildUnmask(eventsParam) as BUNWAEvents[];

        // `history=<seconds>` replays that much of the in-memory ring buffer
        // before live events. Only the Event monitor opts in: the Chat page
        // must never receive replayed messages.
        const historySeconds = Number(url.searchParams.get('history') || '0');
        const historyMs =
          Number.isFinite(historySeconds) && historySeconds > 0
            ? Math.min(historySeconds, 3600) * 1000
            : 0;
        let streaming = historyMs === 0;
        const queued: string[] = [];

        const subscription = sessionManagerInstance
          .getSessionEvents(sessionParam, events)
          .subscribe({
            next: (event) => {
              try {
                const frame = JSON.stringify(event);
                if (streaming) ws.send(frame);
                else queued.push(frame);
              } catch {
                // WebSocket might be closed
              }
            },
            error: (err) => {
              log.error({ err }, 'WebSocket subscription error');
            },
          });

        if (historyMs > 0) {
          try {
            for (const entry of sessionManagerInstance.getEventHistory(sessionParam, historyMs)) {
              ws.send(JSON.stringify(entry));
            }
          } catch {
            // A closed socket during replay is handled by the close handler.
          }
          streaming = true;
          for (const frame of queued) {
            try {
              ws.send(frame);
            } catch {
              break;
            }
          }
          queued.length = 0;
        }

        ws.data = ws.data || {};
        ws.data.subscription = subscription;
        ws.data.session = sessionParam;
        ws.data.events = events;
      } catch (error) {
        log.error({ err: error }, 'WebSocket open error');
        try {
          ws.close(1011, 'Internal error');
        } catch {}
      }
    },

    message(_ws: WSCtx, _message: string | Uint8Array) {
      // Client-to-server messages are not used currently
    },

    close(ws: WSCtx) {
      try {
        ws.data?.subscription?.unsubscribe();
      } catch {
        // Ignore close errors
      }
    },
  };
}
