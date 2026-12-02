---
type: note
section: ops
tags: [bunwa, ops, dev, testing]
updated: 2026-09-29
source: src/__tests__/, bunfig.toml, .github/workflows/ci.yml
status: shipped
---

# 🧪 Testing

`bun test` — **198 tests across 25 files** in `src/__tests__/` (plus a live-database smoke script, see
below), preloaded with `setup.ts` via `bunfig.toml`:

```toml
[test]
preload = ["./src/__tests__/setup.ts"]
```

## Current state (verified 2026-09-29)

```text
198 tests · 460 expect() calls · 25 files
198 pass · 0 fail        ← suite is green
```

The two long-standing failures (`Sessions API > creates/deletes a new session`) were a **test-harness**
problem: `manager.core.ts` audits session changes via `container.resolve(AuditService)`, whose
constructor takes a path/DB handle, so tsyringe threw `TypeInfo not known for "Object"` and the route
500'd. Fixed by registering the instance against a temp directory in `beforeAll` — the same fix
commit `30ac09c` applied to the webhook tests. Details in [[Dependency Injection]] and
[[Bun Runtime Adoption]].

## The 25 files

| File | Covers |
|---|---|
| `auth.test.ts` | API-key auth middleware (missing / invalid / valid key) |
| `sessions.test.ts` | sessions CRUD over the Hono app (registers `AuditService` for the audit path) |
| `manager.test.ts` | session manager behaviour (needs installed deps — Baileys import) |
| `webhook-delivery.test.ts` | delivery pipeline + audit registration |
| `webhook-signing.test.ts` | **wire-format contract** for HMAC signatures + idempotency keys (pinned vector) |
| `webhooks-validation.test.ts` | Zod schemas for webhook create/update |
| `error-handler.test.ts` | exception → status mapping, oversized-body 413, no internal detail leakage on 500 |
| `chatwoot-hmac.test.ts` | Chatwoot webhook HMAC verification |
| `mcp-auth.test.ts` | MCP key validation and session scoping |
| `mcp-endpoint.test.ts` | MCP HTTP endpoint behaviour |
| `fetch.test.ts` | `fetchBuffer` incl. **SSRF blocking and redirect pinning** |
| `path-traversal.test.ts` | static file serving path safety |
| `infra-config.test.ts` | `PUT /api/infra/config` — `.env` rewrite preserving comments |
| `di-container.test.ts` | container resolves `AuditService`/`TemplateService` without TypeInfo errors |
| `webjs-engine.test.ts` | WEBJS engine wiring |
| `button-types.test.ts` | button payload DTOs — one style per send |
| `interactive-replies.test.ts` | inbound button/list/flow replies → structured `interactive` field |
| `sending-policy.test.ts` | anti-ban policy service: literal caps (0 = no limit), opt-in warm-up ramp, quiet hours, bypass |
| `audit-analytics.test.ts` | analytics and error-report queries: per-feature usage, refusals, stability, MCP/auth, filters and paging |
| `chatwoot-lifecycle.test.ts` | Chatwoot follows session starts, restarts and app changes |
| `chat-actions-engines.test.ts` | WEBJS `message.any` + `fromMe`; chat mute/unmute/archive/unread on both engines; channel facets |
| `bulk-restart.test.ts` | bulk batches reach the restarted session object |
| `ignore-status.test.ts` | per-session ignore settings merged over defaults and applied live |
| `templates-store.test.ts` | template repository + driver switch (SQLite path) |
| `policy-tools.test.ts` | MCP policy tools: get/set/usage + destructive gating |
| `template-tools.test.ts` | MCP template tools: CRUD, preview, send gating |
| `knex-postgres.test.ts` | Postgres client subclass — driver resolves regardless of node_modules layout |
| `postgres-url.test.ts` | `buildPostgresUrl` + the driver/URL resolution chain (explicit keys → dashboard fields → sqlite) |
| `webjs-chrome-path.test.ts` | `getBrowserExecutablePath` — env overrides (`CHROME_PATH` → `PUPPETEER_EXECUTABLE_PATH`) precede system candidates |
| `webjs-screenshot.test.ts` | WEBJS `getScreenshot` — `pupPage` accessor preferred, legacy fallback kept, failure modes |

`setup.ts` is the preload: it points session storage at a temp dir so tests never touch a real
`.sessions/`.

## Running

```bash
bun run test                      # everything — `bun test --parallel src/` (worker processes)
bun test src/                     # serial fallback (single process, shared module registry)
bun test src/__tests__/fetch.test.ts
bun test --watch
```

The `test` script runs files in **`--parallel` workers** (Bun ≥ 1.4; `--isolate` is implied, so each
file gets fresh globals). Files must therefore not depend on run order or on registrations made by
*other* files: `auth.test.ts` registers its own `AuditService` instance for exactly this reason —
before that it only passed because another file happened to register first, and it failed every time
under `--parallel`.

**Prerequisite:** a complete `bun install`. A stale `node_modules` is the most common cause of
"failing" tests — e.g. after the `baileys rc13 → rc14` upgrade, `@whiskeysockets/baileys` was missing
from `node_modules` and 7 tests errored with module-resolution failures until `bun install` ran.

## Postgres smoke test (live database)

`bun test` never touches the Postgres driver. `scripts/test-postgres.ts` covers it; it needs a live
Postgres — real, Docker, or the embedded PGlite server ([[Postgres on PGlite]]):

```bash
bun run postgres:dev                              # PGlite on 127.0.0.1:5432
BUNWA_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres \
  bun run test:postgres
```

Ten checks: schema creation + one CRUD/upsert pass per repository (contacts, chats, messages, groups,
labels, label associations, LID↔PN) + template CRUD with session isolation. First full pass
2026-09-29 on PGlite 0.5.8 (PostgreSQL 18.3): **10/10**, after fixing two runtime bugs
([[Fix History#Postgres store bring-up (2026-09-29)]]).

## CI

`.github/workflows/ci.yml`: `bun install` → `bun test` → `bun run lint` → `bun run typecheck` (**strict**).
The old "max 1049 errors" cap was replaced once the type-cleanup campaign reached zero errors — a cap
that no longer protects anything is worse than no cap, because it looks like a gate
([[Bun Runtime Adoption]], [[Docker and Deployment]]).

## Test-writing conventions

- Tests build the Hono router directly and call `app.fetch(new Request(...))` — no live socket.
- Auth is exercised with `x-api-key: waha`.
- Anything that touches storage is pointed at a temp dir in `setup.ts` so a developer's real
  `.sessions/` is never disturbed (fix `21cb433`).
- When a service is resolved from the container inside the code path, **register the instance in the
  test** — that is the lesson of `30ac09c` and of the `sessions.test.ts` fix.
- Security-relevant formats get **pinned vectors**: `webhook-signing.test.ts` asserts a hardcoded HMAC
  hex value, so an implementation swap (node:crypto → `Bun.CryptoHasher`) cannot silently change the
  bytes on the wire.

## Related

[[Dependency Injection]] · [[Known Gaps and Stubs]] · [[Runbook]] · [[Code Conventions]] · [[Docker and Deployment]]
