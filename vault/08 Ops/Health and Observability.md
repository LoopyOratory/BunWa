---
type: note
section: ops
tags: [bunwa, ops, observability]
updated: 2026-12-02
source: src/api/health.routes.ts, src/api/server.routes.ts, src/api/workers.routes.ts, src/core/shutdown.service.ts
status: shipped
---

# 📈 Health and Observability

Signals: **health probes**, **structured logs (pino)**, **audit rows** and a **resource snapshot**
for the dashboard. There is still no Prometheus metrics endpoint.

## Health probes

| Endpoint | Purpose | Behaviour |
|---|---|---|
| `GET /ping` | liveness | trivially 200 while the process is up |
| `GET /health` | readiness | **503 while draining** (shutdown in progress), otherwise 200 |
| `GET /api/version` | build identity | `{version, engine, tier, platform, worker}` |
| `GET /api/server/status` · `/environment` | diagnostics | server status and environment payloads |

Health thresholds you can tune: `WHATSAPP_HEALTH_MEDIA_FILES_THRESHOLD_MB`,
`WHATSAPP_HEALTH_SESSION_FILES_THRESHOLD_MB` (both default 100 MB), `WHATSAPP_HEALTH_MONGO_TIMEOUT_MS`.

### Resource snapshot

`GET /api/dashboard/resources` (dashboard auth) returns a point-in-time snapshot for the dashboard's
**Resources** panel:

- host load (1/5/15m), memory used/total, swap and disk for the session volume;
- the Bun process: RSS, heap used/total, uptime and average CPU since start;
- per session: Chrome process count, summed RSS and average CPU for WEBJS, plus disk usage for
  `webjs/session-<name>` and `bunweb/<name>`.

WEBJS processes are matched through `/proc/<pid>/cmdline` on
`--user-data-dir=<sessions>/webjs/session-<name>`; BUNWEB runs inside the Bun process and reports
storage only. Disk sizes are cached for 60 seconds. It is a snapshot, not a time series — nothing is
persisted ([[Dashboard]]).

### Graceful shutdown

`src/core/shutdown.service.ts` implements drain-then-close:

```text
SIGTERM/SIGINT
  → readiness starts returning 503   (load balancers stop routing)
  → sessions stop, stores close
  → process exits
```

Pair it with a container/orchestrator restart policy. Note that the API's own
`POST /api/server/stop` and `POST /api/infra/restart` just `process.exit(0)` — they do **not** run the
graceful path, so use them only where a supervisor restarts the process.

## Workers

`GET /api/workers` returns a WAHA-shaped single-worker list (worker id from `BUNWA_WORKER_ID`) so
WAHA dashboards/clients keep working. There is **no real multi-worker architecture** in this fork —
one process owns the sessions ([[OpenWA Parity]]).

## Logging

- **pino** is used throughout; the bootstrap logger is `Bootstrap`, route modules create their own children
  (`InfraRoutes`, `SessionRoutes`, …).
- Level from `BUNWA_LOG_LEVEL` — setting it to `debug` also switches on `pino-pretty` for human-readable output.
- `BUNWA_LOG_FORMAT=PRETTY|JSON`, `BUNWA_HTTP_LOG_LEVEL` for request-log verbosity.
- `DEBUG=1` turns on verbose Baileys logging (very noisy — for pairing problems only).
- Uncaught exceptions and unhandled rejections are logged with stack traces before anything else.

## Audit trail

`GET /api/audit` — filter by action, api key, session, severity and date; paginate with `limit`/`offset`.
This is the closest thing to an activity log and the first place to look for "who did what"
([[Audit Log]]). The dashboard's **Logs** page and **Event Monitor** surface it live.

## What is *not* here

- **No Prometheus/metrics endpoint** (deliberately not ported — [[OpenWA Parity]]).
- **No tracing** (no OpenTelemetry).
- **No per-session uptime/history** beyond the session `_status` in `.sessions-index.json` and the
  WebSocket `session.status` stream.

If you need metrics, start with `/api/dashboard/resources` for a live snapshot, scrape
`/api/workers` + `/health` from the outside for uptime, or add a small `/metrics` route next to
`health.routes.ts` ([[Roadmap]]).

## Related

[[Runbook]] · [[Audit Log]] · [[Configuration Reference]] · [[Docker and Deployment]] · [[Roadmap]]
