---
type: note
section: development
tags: [bunwa, dev, history]
updated: 2026-12-02
source: git log
status: shipped
---

# 🕘 Fix History

Recent commit history, grouped by theme — the "what changed and why" that a fresh clone doesn't tell you.
Newest work first within each theme.

## Dashboard resources, event replay and agent handoff (2026-12-02)

| Area | What changed |
|---|---|
| Resource monitor | `GET /api/dashboard/resources` and a dashboard section: host load/memory/disk, Bun process RSS/heap/CPU, and per-session Chrome RSS/CPU/disk. WEBJS processes are matched by `--user-data-dir`; BUNWEB reports in-process. |
| Event monitor | The feed replays the last 30 minutes before going live. `SessionManager` keeps a 5,000-entry in-memory ring buffer and `/ws` accepts `history=<seconds>`; only the Event monitor opts in, so the chat page never receives replayed messages. |
| Human handoff | Deterministic WhatsApp groups, admin resolution and a customer-request trigger with a runtime pause ([[Agents]]). |
| Agent replies | One agent can reply on several sessions (`settings.chat.sessions[]`), with a unique-owner guard per session and a header multi-select. |
| Skill imports | Agents accept `.md` and `.zip` skill uploads. The server preflights the zip central directory before inflating (zip-bomb guard) and ignores `__MACOSX` and dotfile segments. |
| Screenshots | Session screenshots open in a temporary dialog that unmounts on close, so no base64 remains in the tree; Chrome gets a restart-and-retry when it stops responding. |
| WEBJS groups | `createGroup` can resolve with a string error instead of throwing; it is now treated as a failure instead of crashing the caller. |

## Uploads and NOWEB history sync (2026-10-13)

Sending 22 ad cards (an 18 MB zip) from a laptop to a WhatsApp group was impossible: an MCP agent
can only move bytes as base64 through the model and has no API key. Upload tickets fix that
([[MCP Tools Reference#Uploads — `src/mcp/tools/upload.tools.ts` (3)]]). Found on the way:

| Finding | Root cause → fix |
|---|---|
| Full history never arrived on NOWEB, even with `fullSync` on | Baileys' default `shouldSyncHistoryMessage` skips `FULL` history batches. With full sync on (now the default) it accepts every type. |
| History sync stored messages from ignored chats | `syncMessagesHistory` picked real messages before applying the `JidFilter`, then upserted the unfiltered list. Filter first, as `messages.upsert` does (`history-sync-store.test.ts`). |
| WEBJS crashed on binary `file.data` | `fileToBuffer` called `.split` on a Buffer that contained a comma byte. A Buffer is now returned as is. |
| 14 group tests failed only in a full run | `group-participants.test.ts` resolved `SessionManager` from the shared tsyringe container, which other files fill with a fake. `getEngine` reads no instance state; it is called off the prototype. |

## Live MCP test findings (2026-10-11)

A live test of the MCP against a paired session (one test recipient) found seven defects; all are
fixed for both the MCP and the REST API, pinned by `live-test-findings.test.ts` and
`mcp-results-e2e.test.ts` (the latter calls the HTTP endpoint with a session-scoped key and
validates each result with the SDK's `CallToolResultSchema`).

| Finding | Root cause → fix |
|---|---|
| Polls always failed | The engine read `poll.options`; the MCP tool sent `poll.values` (and zod stripped `options` when an agent tried it). `core/utils/poll.ts` accepts both vocabularies, `multipleAnswers` or `selectableCount` (clamped), and rejects duplicates / more than 12 options with clear messages. |
| History past a few messages broke the client | `smartToolResult` moved results over 4 KB into an embedded `resource` blob the client rejected (reported as an invalid `_meta`). Every result is plain text now; `ChatGetMessages` / `ChatGetMessage` return compact messages without `_data` unless `includeRaw`. |
| Reactions crashed on the bare ID a send returns | `parseMessageIdSerialized` gave `{ id }` only, so the reaction had no chat. `resolveMessageKey()` completes a bare ID from the stored message (right LID/PN address and participant) or the chat + sent-ID cache; used by reaction, star, pin, unpin, delete, edit and sendSeen. WEBJS matches bare IDs too. |
| Templates sent literal `{{order}}` | `TemplateService.renderForSend` refuses (422, `missingVariables`) unless `allowMissingVariables`; preview reports `missingVariables`. |
| No link previews | Baileys' builder needs `link-preview-js` (not installed) and only matches `https://` domains; `sendLinkPreview` passed `linkPreview: true`, which Baileys reads as an empty preview. `core/utils/link-preview.ts` builds the card (HTMLRewriter over Open Graph tags, sharp thumbnail, SSRF-guarded fetches, 5 s budget, 10 min cache). It stops reading at `</head>` (GitHub sends ~350 KB after a 2 s first byte), and a slow image only costs the thumbnail, not the card; `resolveAndPinFetch` now honours a caller `signal`. `link-custom-preview` now honours `preview{}` and the sending policy. |
| Buttons/lists missing from history | They go out through `relayMessage`, which skips the `messages.upsert` that `sendMessage` emits. The engine emits it (`append`) so they are stored and fire `message.any`; `extractBody` reads interactive header/body/footer. |
| Send results leaked media keys and thumbnails | `redactWireSecrets` on every MCP result and on REST send/status/history responses (structure kept; webhooks unchanged). |

## Postgres store bring-up (2026-09-29)

The Postgres driver had never executed — no deployment, CI job or test touched it. The first run
against a live server (PGlite; [[Postgres on PGlite]]) surfaced two hard blockers, both fixed:

| Change | Detail |
|---|---|
| `pg` driver resolution | knex loads its driver with a bare `require('pg')` evaluated inside its own module directory. Under bun's isolated linker (`bunfig.toml`) that directory lives in the shared cache with no `pg` link — knex does not declare pg as a dependency — so every Postgres session start died with `Cannot find module 'pg'`. Fixed via `src/core/db/knex-postgres.ts`: a `BunPgClient` subclass whose `_driver()` returns the app-imported `pg`; both knex call sites (NOWEB store, template repository) now go through `makePostgresKnex()`. Pinned by `knex-postgres.test.ts`. |
| `messages` upsert target | `.onConflict(['jid', 'id'])` referenced no unique index (only `messages_id_index` is unique), so every message write failed with `there is no unique or exclusion constraint matching the ON CONFLICT specification`. Now `.onConflict('id')` — matching the schema and the SQLite OR-REPLACE semantics. |
| Repeatable verification | `bun run test:postgres` (`scripts/test-postgres.ts`) exercises all seven store repositories + the template repository against any live Postgres; `bun run postgres:dev` starts an embedded PGlite server (PostgreSQL 18.3 in WASM). First full pass: 10/10. |

## Bun 1.4.2 runtime adoption

See [[Bun Runtime Adoption]] for the full rationale and evidence.

| Change | Detail |
|---|---|
| Native static serving | async `stat` + `Bun.file()` + **ETag/304** + immutable caching for hashed assets; deleted ~40 lines of duplicated MIME maps (Bun infers Content-Type and handles Range natively) |
| Protocol body cap | `maxRequestBodySize: 10 MiB` on `Bun.serve` closes the chunked-request bypass of the old `Content-Length`-only guard; mapped to a clean JSON 413 |
| WebSocket compression | `perMessageDeflate: true` on the event stream (negotiation verified) |
| `Bun.CryptoHasher` | webhook HMAC + idempotency keys + MCP key hashing; byte-identical output, pinned by a new test |
| Media / S3 | `MediaLocalStorage` off sync FS; `S3MediaStorage` on `Bun.S3Client` (drops both AWS SDK packages, `exists()` now a HEAD) |
| Cleanup | `Bun.sleep`, `Bun.gzipSync`/`gunzipSync`, `Bun.randomUUIDv7()` for audit ids, 8 unused deps removed (37 → 29) |
| Quality gates | 2 tsyringe test failures fixed (**104/104 green**), CI typecheck cap 1049 → strict |

## UI modernisation

| Commit | Change |
|---|---|
| `fee40b5` | **chat bubbles** — WhatsApp-green outgoing bubbles, aligned across all four chat themes |
| `0a819e4` | page transitions (`page-in` animation), login split-screen, workers semantic badges |
| `7c4124d` | design tokens, primitives (`StatusBadge`), dashboard modernisation |

See [[Dashboard]] for the resulting design system.

## Session stability

| Commit | Change |
|---|---|
| `7c19e04` | **Baileys `rc13 → rc14`** — fixes QR stuck in `STARTING` (the upgrade that matters most) |
| `0eb3202` | auto-restart-on-stale-connection was **completely broken**; now reconnects (~28 min randomised job) |

## OpenWA parity

| Commit | Change |
|---|---|
| `87b0567` | docs: log the parity audit + new endpoints in `PROJECT.md` |
| `2e437d4` | add OpenWA-parity endpoints (mute/unmute, message media, reactions, sticker, bulk send + batch, session config, force-kill) |

Full detail: [[OpenWA Parity]].

## Boot / packaging

| Commit | Change |
|---|---|
| `497757b` | **Bun 1.4** adopted (`isolated` linker + global store, `engines.bun >=1.4.0`); fresh-clone boot fix (audit dir auto-create); project docs |
| `eece435` | docs: fix stale MCP tool count, document the ffmpeg requirement |
| `e616733` | Plus tier: wire engine, media storage, file serving |
| `b46843d` | replace fabricated `Baileys.uploadMedia` with the real media API |

## Webhooks & status correctness

| Commit | Change |
|---|---|
| `a8097da` | **webhook subscriptions were silently detached after a settings save**; now re-wired |
| `46841f8` | compute audio duration for voice notes/statuses (WhatsApp requires it) |
| `3b144ef` | status: stop swallowing real errors on image/voice/video status (was returning success while failing) |

## Security

| Commit | Change |
|---|---|
| `f76de62` | SSRF protection added to `fetchBuffer` (remote file downloads), redirect-safe |

Plus the pre-existing webhook SSRF guard, HMAC signing and timing-safe compares ([[Security Model]]).

## Tests

| Commit | Change |
|---|---|
| `30ac09c` | register `AuditService` instance in the webhook test (tsyringe TypeInfo error in 10 tests) |
| `21cb433` | isolate session storage from real data during `bun test` |
| `db3ec9d` | dashboard: audit log rows were missing their message and session |

> The same TypeInfo problem still bites `sessions.test.ts` — 2 failures, [[Testing]].

## Channels

| Commit | Change |
|---|---|
| `7c7e346` | `searchChannelsByView/Text` implemented over WhatsApp's private `w:mex` directory API |

## Type-cleanup campaign (~30 commits)

A sustained push from **1049 → 0** TypeScript errors, split by file cluster so each commit stayed
reviewable: `session.noweb.core.ts` (batches at 122→92→46), `session.abc.ts`, `NowebPersistentStore`,
DTO widening, nullable-message handling, the `ChannelRole` enum bug, `clearMessages` last-messages
requirement, label DTOs, boolean-typing clusters, and the SQL/Postgres storage layer (31→0).

Two real bugs surfaced and were fixed along the way:

- `b46843d` — fabricated media upload replaced with the real Baileys API.
- `a2f2f51` / `90dc45a` — `clearMessages` and boolean-typing clusters hid genuine logic errors.

**Consequence:** `bun run typecheck` is now clean, which makes the CI's 1049-error cap obsolete
([[Docker and Deployment]], [[Roadmap]]).

## Infrastructure page: the database switch became real (2026-09-29)

| Item | Detail |
|---|---|
| The trap | The Infrastructure page saved only `BUNWA_DB_*` keys, which the runtime never read — picking PostgreSQL silently kept SQLite. Saving now also writes `BUNWA_DATABASE_DRIVER` + `BUNWA_DATABASE_URL` (derived from the form), and an older build's `BUNWA_DB_TYPE=postgres` is honoured as a runtime fallback. |
| New | `POST /api/infra/database/test` — `select version()` round-trip against the posted settings (5s timeout). Dashboard: live "Runtime" badge, password field with reveal toggle, Test connection button. |
| Pitfall found | Launching `bun run src/main.ts` from a cwd other than the repo root compiles without the repo `tsconfig.json` (Bun resolves it from the working directory) and crashes at import time (`reflect-metadata` TypeError in class-transformer). Run from the app directory, like `scripts/start.sh`. |
| Verified | Live 2026-09-29: runtime flips without a restart; a session started after the flip created all seven store tables in Postgres (PGlite); flipping back wrote `store.sqlite3` for the next session; `bun test` 190/0. |

## WEBJS verified end-to-end: two blocking bugs fixed (2026-09-29)

Verifying the WEBJS engine with a real browser on the box surfaced two bugs that made WEBJS
unusable anywhere Chrome isn't at a hardcoded system path.

| Item | Detail |
|---|---|
| Bug 1 — pre-flight ignored env overrides | `getBrowserExecutablePath()` probed only four hardcoded system paths, so `start()` on a WEBJS session threw "requires Chrome/Chromium" even when `CHROME_PATH` pointed at a working binary — the engine read the env vars, the manager did not. Both now resolve through the one helper: `CHROME_PATH` → `PUPPETEER_EXECUTABLE_PATH` → system candidates. |
| Bug 2 — screenshot used a dropped wwebjs accessor | `getScreenshot()` read `client.puppeteer.page`, which whatsapp-web.js removed (≥ 1.31 exposes `pupPage`), so every screenshot failed — masked as `400 Invalid request` by the route. Now reads `pupPage` (legacy fallback kept), and the route returns the engine's real error message. |
| Verified | Start → `SCAN_QR_CODE` in ~15s via `CHROME_PATH` pointing at a local Chromium; `GET /api/:session/screenshot` → real WhatsApp Web PNG (1280×633). Event monitor streamed every `session.status` transition; audit log recorded create/start/QR/stop/delete ([[Audit Log]]). `bun test` 198/0, typecheck + lint clean. |
| Tests | `webjs-chrome-path.test.ts` (env precedence), `webjs-screenshot.test.ts` (`pupPage` + fallback + failure modes) |

## Bun 1.4.2 pin (2026-09-29)

| Item | Detail |
|---|---|
| Pin | Runtime pinned to 1.4.2 across `engines.bun`, `.bun-version`, CI (`setup-bun`), and both Docker images (`oven/bun:1.4.2` / `:1.4.2-slim`); `@types/bun` + `bun-types` bumped to 1.4.2. |
| Orphan cleanup | `--no-orphans` on the production launch: when the server exits it kills its descendants — e.g. a WEBJS session's Chrome (probed both ways: flag on → child killed; off → child survives). |
| Latent test bug | `auth.test.ts` passed only because another test file happened to register `AuditService` into the DI container first; under `bun test --parallel` (fresh globals per file — now the default `test` script) the rejected-key path 500'd instead of 401. It now registers its own instance against a temp dir — same pattern as `sessions.test.ts`. |
| CI hardening | `bun install --frozen-lockfile` and `PUPPETEER_SKIP_DOWNLOAD=true` in the CI job. |
| Verified | On Bun 1.4.2: `bun run test` 198/0 (parallel), typecheck + lint clean, boot smoke test with `--no-orphans` and exit. Lockfile-format analysis and declined candidates: [[Bun Runtime Adoption#Bun 1.4.2 pin (2026-09-29)]]. |

## Dream UI pass (2026-09-29)

| Item | Detail |
|---|---|
| Ask | Console "too serious and boring" → fun, dreamy, eye-candy UI with beautiful animations; every component touched. |
| Palette | Bun-brand tokens: cream light theme (now the default) + plum dark theme; pastel status chips; aurora background; `.text-gradient`. |
| Type | Fredoka + Nunito (`@fontsource-variable`); Oxanium retired. |
| Motion | Stagger/CountUp/celebrate (`dream.tsx`), sliding tab + nav pills (Framer Motion `layoutId`), springy primitives, login orbs, chat send pop; `useReducedMotion` respected. |
| Components | All ui/* primitives restyled; dialogs/sheets/menus softened; shimmer skeletons; pastel rich toasts; login rebuilt with password reveal toggle; sidebar IA regrouped Operate/Tools. |
| Load path | `scripts/build-frontend.sh` → `frontend-dist` (untracked build artifact served by the API). |
| Verified | Build clean; CDP screenshots light/dark + mobile (1440×900@2, 390×844@3); reveal toggle and theme toggle live-checked; `bun run test` 198/0; typecheck + lint clean. |

## Desktop sizing and radius pass (2026-09-29)

| | |
|---|---|
| Ask | "On desktop elements and components are too small and the border radius crops out elements." |
| Root cause | Dream pass kept the original compact density: 28px inputs, `md:text-xs` shrinking text to 12px on desktop, 20px base radius oversized relative to content. |
| Fix | Desktop-only root scale `@media (min-width: 1024px) { html { font-size: 18px } }` so all rem-based tokens grow together; control heights bumped (inputs h-8, selects h-8, badges h-6, tabs h-9, table heads h-11); base `--radius` 1.25rem→1rem; `--card-spacing` pinned to `--spacing(5)`; legacy `text-xs`/`text-[10-11px]` page overrides removed. |
| Mobile | Unchanged: 16px root, compact rhythm preserved. |
| Verified | CDP computed-style audit (root 18px, inputs 36px, card padding 22.5px), zero h-overflow on 6 pages, dialog + select menu inspected, `bun run test` 198/0, typecheck + oxlint clean. |

## Dreamscape v2 (2026-09-29)

| Item | Detail |
|---|---|
| Ask | User rated the first dream pass "3/10", asked for research + a genuinely eye-appealing, dreamy design. |
| Insight | v1's dream was skin-deep: flat cards on a flat page, slab sidebar, aurora trapped inside the content inset so sidebar and content lived in different worlds. |
| Fix | One fixed dreamscape layer behind the whole app (gradient sky + 4 aurora ribbons + bloom + sparkles/bokeh + dark starfield + veil + grain); glass material system (`.glass-card` / `.glass-frost` / `.glass-pop` / `.glass-field`) applied to cards, dock, menus, dialogs, sheets, fields, empty states, chips; floating glass dock (26px radius, 0.75rem inset, blur); bigger display type (stat metrics text-4xl, page titles text-3xl, login headline text-4xl). |
| Blur budget | backdrop-filter only on fixed/sticky/overlay surfaces (dock, page header, menus, dialogs, login card); scrolling cards use translucent gradients (cheap on the 4 GiB box). |
| Build fix | Hand-written `-webkit-backdrop-filter` pairs got collapsed to prefixed-only by LightningCSS (Chromium ignores it → computed none). Standard property only in source now; build autoprefixes. |
| Verified | CDP: dock blur live, gradient glass computed everywhere, zero overflow light/dark/mobile; MiMo vision rate 7.5–9/10 on login/dashboard/sessions/dialog/mobile (was 3/10); flagged polish (empty state, dark contrast) fixed; `bun run test` 198/0, typecheck + oxlint clean. |

## Dashboard insights (2026-09-29)

| Item | Detail |
|---|---|
| Ask | "The dashboard should have graphical representation of data and the data should be filterable" + "These graphs dont cover enough important metrix." |
| Charts | Insights section with five recharts views on real data: SessionsDonut (status mix + center total), MessagesChart (delivered vs failed per hour/day with totals + fail rate), SessionActivityChart (Created/Started/Stopped/QR), IssuesChart (warn+error by cause: Messages/Webhooks/Auth/Sessions/Other), WorkersLoad (horizontal bars with count labels). Stacked charts carry color legends; two new KPI cards (Messages, Issues) sit in the stat row. |
| Filters | Session dropdown (scopes charts, KPIs and the sessions table to one session; All sessions releases), engine chips (NOWEB/WEBJS, drive sessions + workers), From/To date pickers for arbitrary ranges (hourly buckets up to 2 days, daily beyond; Today/7d/30d presets), Reset action. |
| Rework | Replaced the status chips with the session dropdown and the 24h/7d/30d chips with the date range control. Routes no longer depend on status filtering; the bucket helper reads any [from, to] window. |
| Data | `GET /api/audit` (limit 500) polled at 30s; message volume from `message_sent`/`message_failed` actions, issues from warn/error severities grouped by action. |
| Bug fixed | Both stacked charts displayed the shared in-range event count (71) as their own total; the bucket helper now counts only entries each chart actually classifies. Caught by vision review. |
| Verified | CDP on a seeded test store: totals match the KPI cards (22 events, 29 issues, 21/8 messages at 28%), tooltip renders (Delivered 1 / Failed 0 on hover), range swaps axis labels, zero overflow light/dark/mobile; MiMo 8-9/10; `bun run test` 198/0, typecheck + oxlint clean. |

## Logo + uniform stat cards (2026-09-29)

| Item | Detail |
|---|---|
| Ask | "Use this logo and the cards at the top of the dashboard should be uniform." |
| Logo | Supplied mark adopted as `logo.jpg` (sidebar, login hero and og:image read it directly); `favicon.png` (64) + `apple-touch-icon.png` (180) regenerated from it; stale `favicon.svg` link and file removed. |
| Cards | `h-full flex-col` shell for all five cards, grid `grid-cols-2 → lg:grid-cols-5` with the last card spanning both columns below lg, version-card footer normalized to a one-line hint (`NOWEB engine`), docs links moved to a "BunWa docs" line under the row. |
| Verified | Five cards 205x215 identical at 1440px; mobile 2+2+1 full-width, zero overflow; MiMo 9/10 desktop + 9/10 mobile; logo re-verified on sidebar light/dark + login after the asset-cache fix (see below); `bun run test` 198/0, typecheck + oxlint clean. |

## Asset caching fix (2026-09-30)

| Item | Detail |
|---|---|
| Symptom | After the logo swap, browsers kept rendering the old mark. Screenshot "verification" misled because the test browser held a pre-swap copy of /logo.jpg; file-level checks (md5, sizes) were correct all along. |
| Root cause | `serveStaticFile` gave every non-hashed file `max-age=86400`, so unhashed public assets (logo.jpg, favicon.png, apple-touch-icon.png) could stay stale for up to a day after a deploy. |
| Fix | Unhashed public assets now send `no-cache` (revalidate per request; ETag makes the 304s cheap). Only content-hashed files stay `immutable`. |
| Verified | `curl -I /logo.jpg` -> `Cache-Control: no-cache`; fresh browser pass: loaded logo naturalWidth 1280x1163 (stale old file) before `Network.clearBrowserCache`, 1254x1254 + 86028 bytes (the new mark) after; MiMo confirms the glossy 3D mark on sidebar light/dark and login. |
| Lesson | When verifying an asset swap, check the file the browser actually resolved (naturalWidth/size), not just the bytes on disk. Unhashed assets must never be long-cached. |

## Country selector + @c.us on phone fields (2026-09-30)

| Item | Detail |
|---|---|
| Ask | "The message tester should have a country selector which prefixes the country code and the @c.us should also be added, the user only adds the main number, implement this for everyplace where the user is to type or add a phone number." |
| Component | New `PhoneInput` (country selector + national-number field + live "Resolves to ..." preview) built on `lib/phone.ts`; 248-country dial-code list in `lib/phone-countries.ts` with Ghana pinned as the default. Trigger shows a compact flag + dial code, the menu shows flag, name and code. |
| Applied | Every phone entry point: message tester (was "Chat ID / phone number"), chat New chat dialog, templates preview/send dialog, session QR dialog Phone pairing (digits preview there, no @c.us). |
| Behaviour | `201234567` + Ghana -> `233201234567@c.us` (local leading zero optional); `+233 ...`, `00233 ...` and full JIDs pass through; `/messages/<jid>` splits back into country + local number for editing. |
| Verified | CDP: Ghana default and US switch both resolve correctly (`233201234567@c.us` / `15551234567@c.us`); paste variants identical; URL prefill works; chat, templates and pairing dialogs all verified with typed input + preview; mobile 390px no overflow; MiMo 9/10 on the input row; `bun run test` 198/0, typecheck + oxlint clean. |

## Chat redesign: collapsible rail + message features (2026-09-30)

| Item | Detail |
|---|---|
| Ask | "The chat route should be redesigned and have a collapsable sidebar which when collapsed shows the chats icons and the features such as sending templates, polls liking, staring and reacting to messages should be properly implemented along with typing indicator, online indicator and so on." |
| Sidebar | Conversations panel collapses to a 68px icon rail on desktop (expand / new chat / status buttons, per-chat avatars with unread badges + presence dots, session chip with working dot at the bottom). Persisted in `localStorage` (`bunwa.chat.sidebar`); mobile keeps the full panel (drawer layout, no collapse control). Rows got soft rounded hover/selected states. |
| Message features | Star action added to the hover toolbar (`PUT /api/star`, optimistic + revert, filled star in the meta, per-chat persistence `bunwa.stars.<session>.<chat>`); poll payloads render a poll card (header, question, options, single/multi hint); reactions, reply, templates and send paths already existed and stay wired through the same toolbar. |
| Presence + typing | Websocket now subscribes to `presence.update`; frames update a per-chat presence map (strongest of recording > composing > available > paused > unavailable) with a 12s typing expiry. Open chat: header shows `online` / `typing…` / `recording audio…` + green avatar dot; `<ChatMessages>` typingUsers renders the three-dot bubble; list and rail previews show `typing…`. On chat open the page calls `POST presence/:chatId/subscribe` + `GET presence/:chatId`; a full-list `GET presence` seeds the dots. |
| Verified | The real components were exercised with fixture data in a scratch harness (vite on :5199, kept outside the repo): hover toolbar, star toggle, reaction picker + chip, poll card, typing bubble, online/typing header, 68px rail collapse with badges/dots, rail chat switch, mobile — zero console errors. On the live app (:3096): collapse -> 68px + `localStorage=collapsed`, survives reload, expand restores; ws URL carries `presence.update`; collapse control hidden at 390px; `bun run test` 198/0, typecheck + oxlint clean. |
| Note | The local test store has no paired session, so live message traffic could not be exercised against a real phone; message-level behaviour is verified through the harness against the same components + API contract (`PUT /api/star`, presence routes). |

## Chat page mixed chats across sessions (2026-10-05)

| | |
|---|---|
| Report | "on the chat route the chats get mixed when multiple sessions are running and it does not separate the chats as the selector function was meant for" |
| Cause | Not the selector and not the socket. Every session-scoped read (chats overview, messages, contacts, contact pictures, older-message pagination) wrote its result unconditionally, so a response issued for the previous session could land after the user switched and replace the new session's rows. With one session it never showed; with two running, the slower answer won. |
| Fix | `useSessionGuard` in `frontend/src/lib/use-session-guard.ts`: capture the session a request was issued for, drop the answer once the selection moved on. Applied to all six loaders. |
| Proof | `frontend/tests/session-guard.test.tsx` fails against the unguarded pattern (3 of 4 cases) and passes with it. The socket path was already correct: the handler drops events whose `session` differs from the selected one. |

## Audit follow-ups, literal limits and analytics (2026-10-21)

An outside audit (ChatGPT) listed problems; each was checked against the code before fixing.

| Area | Problem | Fix |
|---|---|---|
| MCP permissions | Saving session settings rebuilt `config.mcp` and dropped an API-set `allowedTools`, widening agent access; other options the dialog has no control for were dropped too | The dialog starts from the stored config and keeps `allowedTools` |
| Bulk send | The sender kept the session object from its first request; after a restart batches went to the stopped instance | Delegates look up the working session at send time |
| Chatwoot | Subscribed once at boot (usually before sessions run); apps added later and restarts were never subscribed | `SessionManager.sessionStarted$`; Chatwoot re-syncs a session on start and on app create/update/delete |
| WEBJS live messages | Incoming messages never reached `message.any`; payload used `isFromMe` | Emitted to both; field is `fromMe` |
| Webhooks | Retry policy ignored; 0 retries became 3 in the dashboard; GET dropped signature and custom headers | `retryDelay()` per policy; 0 kept; GET keeps headers except `Content-Type` |
| Mark unread | The list never updated; a local 0 hid later server counts | `markUnread`; local counts are tied to the last message and give way when the server moves on |
| Chat mute | No engine implemented it (always 400) | NOWEB `chatModify({ mute })`, WEBJS `muteChat`; WEBJS also gained archive, unarchive and mark unread |
| Channel facets | `views` / `countries` / `categories` answered `[]` | Fixed lists in `src/core/channels/directory.ts` |
| Sending limits | 0 blocked all sends; a 14-day warm-up scaled every cap down (2 meant 1) | Limits are literal, 0 = no limit, warm-up is opt-in (`SEND_WARMUP_DAYS` default 0) |
| Dashboard login | README promised admin/admin, code had no default: login accepted anything, then every call failed | Login answers 401 naming `BUNWA_DASHBOARD_USERNAME` / `BUNWA_DASHBOARD_PASSWORD`; docs corrected |
| Per-session ignore | Dashboard `ignore` settings were saved but never applied | Merged over server defaults, applied live, WEBJS filters too (commit `7aef4b8`) |

New: the **Analytics** page (`/analytics`, `GET /api/dashboard/analytics`, `/calendar`, `/errors`) with
range and session filters, KPI tiles, success-rate rings (messages, webhooks, MCP, sessions working),
a smooth stacked area of sends over time, success-rate lines (messages vs webhooks), grouped bars per
session, sending-limit progress bars per session, a monthly activity calendar (quartile-graded), failure
reasons, feature usage, hour of day, webhook deliveries, session stability, MCP tool use and a filterable
error report with CSV export.
Chart series use `--series-*` tokens validated for colour-vision separation in light and dark.

## Night theme redesign (2026-10-21)

The dark theme was a purple-tinted sky with moving pink/purple/blue glows, stars and sparkles behind
translucent cards, so every surface was hazy and charts looked muddy. Night is now a calm graphite
theme (`.dark` in `frontend/src/index.css`, plus `.dark` overrides in `App.css`): one neutral grey family
(hue 260) stepped by lightness (page < sidebar < card < raised), solid surfaces with a neutral hairline,
no moving background, pink only for state and action, retuned status colours, and chart series
re-validated against the new card surface (all checks pass, worst colour-blind pair ΔE 8.4).
The light theme is unchanged.

## Webhook filters that never matched (2026-10-21)

| Filter | Problem | Fix |
|---|---|---|
| Group only | Read `data.isGroup`, which messages never carry: never fired | Group = chat id ends in `@g.us` |
| Sender (groups) | Read `author ?? from`; NOWEB has no `author` and `from` is the group | `author` → `participant` → `from` |
| Sender (several numbers) | The dashboard saved `"a,b"` as one value; typing a comma also deleted it | Comma lists split server-side; the input keeps commas, spaces and `+` |
| Sender (`@lid` contacts) | No LID resolver was ever passed, so LID senders never matched a number | `buildLidResolver()` before delivery |
| Has media | Read the downloaded `media`, null unless media download is on | `hasMedia` |
| WEBJS groups | The incoming handler replaced `from` (the group) with the sender | Sender goes to `author`, `from` stays the chat |

## Related

[[OpenWA Parity]] · [[Roadmap]] · [[Testing]] · [[Dashboard]] · [[Known Gaps and Stubs]]
