---
type: note
section: security
tags: [bunwa, gap, reference]
updated: 2026-12-04
source: whole-repo audit (see each row)
status: gap
---

# ⚠️ Known Gaps and Stubs

The honest list. Everything here was verified against the code — this note exists so nobody
rediscovers it the hard way.

## 0. Resolved 2026-10-04: silent driver fallback left the app on SQLite

| Item | Detail |
|---|---|
| Root cause | `WhatsappConfigService.getDatabaseDriver()` returned any non-empty `BUNWA_DATABASE_DRIVER` verbatim, and both `NowebStorageFactoryCore` and `TemplateRepositoryFactory` treated every value other than `postgres`/`postgresql` as SQLite. A misspelling (`pg`, `postgresq`), `mongo` (advertised in the README at the time), or an unknown `BUNWA_DB_TYPE` therefore ran SQLite with no log line saying so. Postgres schema creation was also lazy (session start / first template read) and `TemplateService` swallowed a failed init (`this.ready.catch(() => {})`), so failures surfaced as request errors, not startup errors. |
| New behaviour | Unknown drivers and unknown `BUNWA_DB_TYPE` values throw at startup naming the accepted values (`sqlite`, `postgres`, `postgresql`) and the value received; `mongo` reports "MongoDB is not implemented". There is no fallback to SQLite. Boot logs one `Storage: driver=...` line with the driver and each store's concrete target (Postgres password redacted), then `verifyStorageAtBoot()` connects and creates the session store and templates schema before serving; a bad URL or database exits with the real error. `TemplateService.init()` is retryable and logs failures at error level. |
| Verified | `src/__tests__/storage-driver.test.ts` (accepted/misspelled drivers, redaction, eager SQLite schema, guarded `BUNWA_TEST_POSTGRES_URL` integration) and live boot checks on SQLite, local Postgres 18, an unreachable URL and a `pg` typo. |

README driver tables corrected in the same round (2026-10-04): they now list `sqlite`, `postgres`
and `postgresql`, state that any other value (including `mongo`) fails the boot, and describe the
`Storage:` report line and the fail-fast verification. `.env.example` already matched.

## 0.1 Resolved 2026-10-04: two label association driver divergences

Found by the SQLite/Postgres conformance suite and fixed the same day.

| Item | Detail |
|---|---|
| SQLite chat label association delete was a no-op | `SqlLabelAssociationsMethods.deleteOne()` always put `messageId: association.messageId \|\| null` into the delete filters. A chat association has no `messageId`, so the statement filtered `"messageId" = NULL`, which never matches a row in SQL: the call reported success and removed nothing. The shared method now branches on the association type. A chat association deletes by type, `chatId` and `labelId`; a message association adds `messageId`. |
| Postgres `getAssociationsByChatId()` ignored the association type | The Postgres repository filtered only on `chatId`, so message associations that share the chat id were returned next to chat associations, while SQLite filters on `label_jid`. `getChatLabels()` therefore reported message level labels as chat labels on Postgres. Postgres now filters `type = label_jid`, matching the SQLite contract. |

Both fixes are pinned by `src/__tests__/conformance/conformance.shared.ts` (the
"label associations: deleteOne removes its own row and is idempotent" case), which runs against
both drivers.

## 0.2 Resolved 2026-10-04: endpoint drill on NOWEB (`vivita`)

Live drill against the running NOWEB engine, plus fixes for what it found.

| Item | Detail |
|---|---|
| NOWEB store was reused after close | `stop()` and `failed()` closed the store but kept the reference, so the next `buildClient()` reused a storage handle whose Postgres knex pool was destroyed: every query failed with "Unable to acquire a connection" and surfaced as a 500 (reproduced live on `POST /api/sendText` after the session dropped). A `closeStore()` helper now closes and drops the reference, used by `stop()`, `failed()` and `clearAuthAndRestart()`; `buildClient()` also re-ensures the store before binding when a concurrent stop dropped it. Pinned by `src/__tests__/noweb-store-lifecycle.test.ts`. |
| Sends on a disconnected session answered 500 | The body-session middleware (`getSessionFromBody`) resolved any session without the working guard. It now uses `getWorkingSession`, so sends and block/unblock answer 404 for an unknown name and 422 naming the status when the session exists but is not WORKING. Pinned in `src/__tests__/session-guard.test.ts`. |
| Screenshot flattened the engine's 422 into a 400 | The route caught every error and answered 400. Client-facing errors now rethrow, so a non-chrome engine answers 422 "Can not get screenshot for non chrome based engine." while WORKING; in QR state the engine returns the QR image. |
| `DELETE /api/:session/groups/:id` was a hardcoded 500 | Now delegates to `engine.deleteGroup` (leave plus local cleanup); engines without the primitive answer 422 through the shared handler. |
| Bulk send delivered nothing | The route wired `BulkMessageService` to `session.sendTextMessage` / `sendImageMessage` / ... methods that no session class defines, so every recipient failed while the batch reported 201. Delegates now call the request-shaped engine methods, the batch is keyed and labelled by `session.name` instead of the always-missing `sessionId`, and image/video/audio/document content (base64 or URL) dispatches to the matching sender. Pinned by `src/__tests__/bulk-and-vcard.test.ts`. |
| `sendFile` dropped declared metadata | `{ mimetype, filename, data }` inputs were reduced to raw bytes, so every document went out as `application/pdf` named "file". The declared `mimetype`/`filename` are carried onto the Baileys message. |
| vCard fields were empty | `toVcardV3` read `name`/`phone`, but the API documents `fullName`/`phoneNumber`; the sent vCard had empty FN and TEL. Both spellings are accepted and `organization` is emitted as ORG. |

## 0.3 Resolved 2026-10-09: audit fixes and the UI rework

| Item | Detail |
|---|---|
| Sessions index could be wiped | `.sessions-index.json` is written through `SessionIndexFile` (temp file + rename, serialized, `.bak` of the last good file). A file that does not parse is moved to `.corrupt-<ts>` and the backup is used; it no longer silently becomes `{}`. REST key `lastUsedAt` persists at most once a minute. |
| WEBJS bypassed the sending policy | The policy gate moved to the session base class (`withSendingPolicy`); WEBJS text, media, location and reply sends are capped like NOWEB. |
| Stub routes | `send/buttons/reply`, `GET`/`DELETE /chats/:chatId`, `POST /events` (WAHA event shape), `media/convert/video` (ffmpeg H.264/AAC), group picture and `contacts/about` now call the engine. `sendPollVote` answers **422**: votes must be encrypted and Baileys only ships the decrypt side. |
| WebSocket auth | `/ws` follows the REST rules (`BUNWA_ALLOW_NO_AUTH=false`, per-session `sk_ses_` keys pinned to their session) and the dashboard connects with a single-use ticket from `POST /api/ws/ticket` instead of putting the password in the URL. |
| Postgres store shared by all sessions | One schema per session, see [[Data and Storage#Database switches]]. The overview id filter was also ignored on Postgres. |
| Chat could not load history past 50 messages | The chat library's `ChatMessages` ignored `onLoadMore`; older pages now load on scroll with the reading position kept. Unread counts come from the store's `_chat.unreadCount` plus live increments (NOWEB still strips the top-level field). |
| See-through toasts and menus | Sonner's rich-colour variables pointed at themselves (`--success-bg: var(--success-bg)`), which CSS treats as invalid, so toasts were transparent. Overlays now use the opaque `--surface-overlay`. |
| Dashboard numbers from a 500-row sample | `GET /api/dashboard/summary` counts in SQL over the whole range and builds the attention list. |

## 0.4 Resolved 2026-11-23: engine parity audit (BUNWEB + WEBJS)

Found by reading both engine implementations against the `WhatsappSession` contract and the shared
DTOs. Every item below has a regression test or is covered by the existing suite.

| Item | Detail |
|---|---|
| WEBJS emitted every inbound message twice | webjs fires both `message` and `message_create` for the same inbound message, and the engine listens to both (some LID chats only fire one). Both handlers now go through one `emitInbound()` path with a 5-minute id cache, matching BUNWEB's `DistinctMessages()`. Previously webhooks, WebSocket clients and analytics saw duplicates. |
| WEBJS message shape diverged from BUNWEB | Inbound messages and send responses lacked `source`, `type`, `ack`, `ackName` and `replyTo`; `wrapMessage` returned `body: ''` for every send. Both now follow `WAMessage` like BUNWEB. |
| WEBJS ack events used a private shape | `{ ack, status: 'read' \| 'delivered' \| ... }` — consumers read `ackName` (BUNWEB) and saw nothing. Now `{ ack, ackName, fromMe, participant }`. |
| WEBJS reply/react/delete/single-read only searched 100 messages | `getChatMessages` returned the chat's own order and **ignored the `timestamp` / `fromMe` / `ack` filter** and `sortOrder`. Messages are now resolved through `client.getMessageById` first (with the scan as fallback), filtered, and sorted newest-first like the BUNWEB store. |
| WEBJS could forward only from the first 10 chats | `forwardMessage` scanned `chats.slice(0, 10)` × 100 messages. It now resolves the source through `getMessageById` before scanning. |
| WEBJS stuck in STARTING when a shim failed | The `ready` handler awaited `installChatModelShim()` and `installCalls()` before `markReady()`; a throw left a connected session reporting STARTING forever. Shims are now individually guarded and `markReady()` runs in `finally`. The `scheduleReadyReconcile()` safety net (previously dead code) runs after `start()` and is cleared by `stop()`. |
| WEBJS non-ready sessions answered 500 | `ensureClientReady()` threw a plain `Error` for "not started"/"not ready". It now throws `UnprocessableEntityException` naming the status, like the rest of the API. |
| BUNWEB sends on a dead socket answered 500 | `policyGate()` reached Baileys with no socket and failed with a TypeError. It now answers 422 naming the status, mirroring WEBJS's guard. |
| BUNWEB fresh login skipped WORKING | `connection.update` handled `isNewLogin` **before** `connection === 'open'`, so a fresh pairing restarted instead of setting WORKING and clearing the QR. The open branch now runs first; the restart still happens when `isNewLogin`. |
| BUNWEB history-sync timer survived `failed()` | `stop()` disposed the tracker; `failed()` and `clearAuthAndRestart()` did not, so the idle timer fired `session.sync` for a dead engine. Both now dispose it. |
| BUNWEB stop-during-start leaked a socket | `buildClient()` continued wiring events after a concurrent `stop()` (which set `shouldRestart=false`) and left the socket created by `makeSocket()` open. It now closes that socket and returns. |
| WEBJS ignored proxy credentials | `username`/`password` in `ProxyConfig` were dropped; only `--proxy-server` was set. Credentials are now split out and passed as wwebjs `proxyAuthentication` (`page.authenticate`). |
| WEBJS stopped sessions kept stale state | `stop()` now clears the presence map and `meInfo`, closes the dedupe cache and cancels the ready-reconcile timer. |
| WEBJS misread local paths and `{ url }` media | `sendImage` / `sendFile` / `sendVoice` / `sendVideo` treated every non-URL string as base64, so a local path was sent as the base64 of its own text, and a `{ url }` object reached `Buffer.from` as `[object Object]`. Media parsing now lives in one shared `src/core/media/media-input.ts` used by both engines: buffer, base64, data URL, http(s) URL and local path are distinguished, declared mimetype/filename are carried, and a missing local file answers 422 instead of ENOENT. |

WEBJS also now pins the WhatsApp Web build (see [[WEBJS Engine]]) — the root cause of the
`CompanionHelloError` / 30 s `inject()` failures that were previously misread as a login problem.

## 0.5 Resolved 2026-11-24: security default, dead code, capability map, WEBJS media

| Item | Detail |
|---|---|
| Keyless access failed open | With no `BUNWA_API_KEY`, the REST API accepted every request and MCP returned its full tool list; safety required setting a switch. Policy now lives in `src/common/auth-policy.ts`: only the literal `BUNWA_ALLOW_NO_AUTH=true` opens keyless access, and REST, MCP, WebSocket auth and the boot banner share it. |
| Never-wired subsystems deleted | Plugin loader, hook manager, export/import service, `validateBody`/`validateQuery`, `PresenceProxy`, the unmounted `contacts.session.routes` and the empty rxjs shims had zero call sites and were removed. `sharp` is used by the attachment reader, so the stale "imported nowhere" row is gone. |
| 14 inline send-policy blocks | BUNWEB now calls one `sendWithPolicy(chatId, fn)`; success/failure accounting is identical and a new send cannot forget the counter. |
| No capability map | Both engines implement `getEngineInfo()` (text, media, voiceNotes, buttons, lists, polls, groups, channels, labels, status, presence, lid, calls, mediaStorage) and `GET /api/:session` returns it as `engine`. |
| WEBJS stored no media | `WebJSMediaProcessor` downloads through `message.downloadMedia()`; `attachMedia()` publishes `media` + `mediaUrl` like BUNWEB, and `downloadMedia: true` works instead of answering 422. |

## 1. Routes that can never succeed

These are mounted and documented, but always fail:

| Endpoint | Response | Cause |
|---|---|---|
| `GET /api/:session/channels/:id/messages/preview` | `AvailableInPlusVersion` | Argo decoder missing |
| `GET /api/session/channelsList` (engine method) | `NotImplementedByEngineError` | channel listing not implemented in the engine |
| `POST /api/sendPollVote` | 422 | poll votes must be encrypted with the poll's secret; not implemented on any engine |

## 2. Functional dead ends

| Thing | Reality |
|---|---|
| `src/core/engines/waproto/location.ts` · `vcards.ts` | both extractors **`return null`**, and the NOWEB send path imports them — so outgoing **location** and **vCard** payload fields are always empty |
| Label colour conversion | hex ↔ WhatsApp 0–19 index is faked (`color: label.color as any`) in 3 places with a `TODO`; colours don't round-trip |
| `PostgresStorage.runInTransaction()` | passthrough — calls the callback with no `BEGIN`/`COMMIT`; Postgres batch writes are not atomic |
| GOWS engine | `GowsBootstrap` is an empty class commented "not supported in Bun version"; `getEngine()` maps `GOWS` → NOWEB, `GowsEngineConfigService` is empty |
| WPP engine | enum value only, no directory, no implementation |
| Auto-restart (historical) | was completely broken until commit `0eb3202`; treat staleness guards as recently-established behaviour |
| Incoming native-flow responses | **Corrected by live evidence:** tapping a native-flow `quick_reply` button comes back as `templateButtonReplyMessage` (with `selectedId` and `selectedDisplayText`), which `extractBody()` already parsed, so reply buttons round-trip correctly. All four response shapes (incl. `interactiveResponseMessage`) now also surface a structured `interactive` field on the message payload and are covered by tests (`interactive-replies.test.ts`). Note the reply arrives from the chat LID, not the `@c.us` id it was sent to. See [[Interactive Messages and Commerce]] |

## 3. Implemented but never wired in

Full subsystems, written and tested in places, with **zero call sites**:

| Subsystem | Files | Note |
|---|---|---|
| Postgres media storage | `src/plus/storage/postgres/PostgresMediaStorage.ts` | BYTEA table; factory comment says it is intentionally not connected |
| Postgres / Mongo session auth | `src/plus/storage/{postgres,mongo}/*SessionAuthRepository.ts` | unreachable — `NowebAuthFactoryCore` only supports `LocalStore` |
| App SDK | `src/apps/app_sdk/services/IAppsService.ts` | placeholder `[key: string]: any` class; "apps" are just the Chatwoot integration |
| Global proxy config | `WHATSAPP_PROXY_SERVER*` (5 vars) | getters exist, nothing consumes them ([[Proxy Support]]) |
| Health check service | `src/core/abc/WAHAHealthCheckService.ts` | legacy abstract, unused |
| Old manager abstraction | `src/core/abc/manager.abc.ts`, `EngineBootstrap.ts` | superseded by `manager.core.ts`; the live manager does not extend it |

## 4. Dead code worth deleting

- `src/core/engines/noweb/store/sql/SqlChatMethods.ts`, `SqlMessagesMethods.ts` — mixins nothing uses.
- `sessionResolver()` (non-working variant) — unused.
- `media/IMediaManager` style placeholder interfaces (`ISessionAuthRepository` etc.) — declared as `[key: string]: any` classes.
- `@tanstack/react-query`, `recharts`, `date-fns` — installed in the frontend, unused ([[Dashboard]]).
- `@casl/ability` — dependency present; authorisation is hand-rolled instead.

## 5. Documentation drift

| Document | Says | Reality |
|---|---|---|
| `.github/workflows/ci.yml` | "max 1049 TypeScript errors" | typecheck is **clean (0 errors)** — the cap is a leftover from the type-cleanup campaign |
| `src/swagger.ts` | 113 operations / 96 paths | **175** route definitions (~173 mounted) — [[API Docs]] |
| `docs/PROJECT.md` | "97/97 tests passing" | 97 tests exist; 95 pass, 2 fail for a test-harness reason (below) |
| `.env.example` | documents `WHATSAPP_PROXY_SERVER*` | not consumed by the runtime |
| `BUNWA_SQLITE_PATH` getter | documented in `.env.example` | no runtime consumer |

## 6. Test-harness issue (2 failures) — ✅ FIXED

`sessions.test.ts` → *creates a new session* and *deletes a session* used to fail with:

```text
Cannot inject the dependency "dbOrPath" at position #0 of "AuditService" constructor.
Reason: TypeInfo not known for "Object"
```

`manager.core.ts` resolves `AuditService` from the tsyringe container; the test built the app without
registering the instance, so resolution failed and the route 500s. Fixed by registering the instance
against a temp directory in `beforeAll` (same shape as commit `30ac09c`), plus two new test files —
see [[Testing]] and [[Dependency Injection]]. The suite is now **104/104 green**.

## 7. Structural gaps (by design or omission)

- **Capability map shipped at the engine level** (`getEngineInfo`, surfaced as `engine` by
  `GET /api/:session`). A few routes still feature-detect ad hoc where a capability is
  finer-grained; adopting the map in every route is the remaining cleanup.
- **No durable queue.** Bulk batches are in-memory; upstream's Redis/BullMQ processors were
  deliberately not ported ([[OpenWA Parity]], [[Templates and Bulk Send]]).
- **No group MCP tools** despite a `'group'` tool category existing ([[MCP Tools Reference]]).
- **No metrics/Prometheus endpoint** — observability is health + logs + audit.
- **Media URLs expire (~180 s)** on local storage; only S3 gives durable links.

## Live-verified against the running server (2026-09-15)

Checked through the BunWa **MCP** against a live session (`vivita`, status WORKING, account
"Vivita Shop Support"), read-only. This confirmed some documented behaviour and corrected a few
assumptions:

| Observation | Detail |
|---|---|
| **MCP per-session key policy works** | `SessionList` (the only non-session-scoped tool) is correctly denied to a session-scoped key: `Tool 'SessionList' is not available to a session-scoped key` |
| **Chat ids are LID-based in practice** | `PresenceGetAll` returns `...@lid` ids and inbound message keys carry `addressingMode: "lid"`, while outbound keys use `<number>@s.whatsapp.net`. The API-facing `from` is the LID. Workflows must echo `from` back unchanged instead of constructing `@c.us` ids (the n8n node's help text now says so) |
| **`GET /api/messages` was a routing gap, not a capability gap** | The MCP `ChatGetMessages` returns real history from the per-session store; the flat REST route is now wired to the same engine call as `GET /api/{session}/chats/{chatId}/messages` (session from query or body, `chatId` required) |
| **Message payload shape** | Matches the vault: `id` (`true_`/`false_` prefix encodes `fromMe`), `timestamp`, `from`, `fromMe`, `source` (`app` inbound, `api` for sends through BunWa), `body`, `hasMedia`, `ack`/`ackName` (`DEVICE`, `SERVER`), `replyTo`, `reactions`, `_data` (raw Baileys) |
| **`location` / `vCards` always null live** | Confirms the `waproto` stub ([[Messaging]]); the message itself sends fine |
| **`_status` in the session index can be stale** | `SessionGet` reported `status: "WORKING"` while `config._status: "STOPPED"`. The index copy is written on some transitions only, so it must not be used as a status source; read the live status |

## Live endpoint drill (2026-10-04, NOWEB `vivita`)

Verifier passes matched the recorded baseline before the incident: read pass `50 works, 3 needs a
parameter, 13 not applicable, 4 error` (the 4 are client-side 15 s timeouts on dummy ids), write
pass exercised templates, webhook create/delete, policy and `sendText` with the safe chat.

| Observation | Detail |
|---|---|
| Session unlinked mid-drill | At 17:16 UTC WhatsApp closed the stream with `conflict/device_removed` (401) during the drill. The app cleared auth as designed and the owner re-paired `vivita`; no logout/stop/delete call was made. The `POST /api/groups` in flight answered 500 after a 30 s "Invalid group metadata response: missing `<group>` node" — that was a BunWa bug, not the unlink (next row). |
| Group mutations exercised live | After re-pairing, 25 calls across create, get, participants v1 and v2, picture, subject, description, both security settings (toggle and read back), invite code get/revoke/rotate, promote, demote, remove, add, count and refresh all answered 2xx. The throwaway group ("BunWa Drill", `120363000000000001@g.us`, safe number as the only other participant) was left standing so the actions can be seen on the phone. Channel follow/unfollow remains unexercised: no real channel id was obtainable. |
| Group participants contract | `CreateGroupRequest.participants` is `string[]`, but the NOWEB engine read every entry as an object with an `id`, so a string entry became `undefined` and Baileys sent a malformed group IQ (the 30 s timeout above). Fixed on both engines through a shared `participantId` reader, with a 400 naming the expected form for a malformed entry. The dashboard's `createGroup(session, name, participants: string[])` was affected by the same bug. |
| Group detail shape | `GET /groups/:id` returned raw Baileys metadata on NOWEB (`desc`, `announce`, `restrict`, participants without `role` or `pn`) and a different private shape on WEBJS. Both engines now answer `GroupInfo`; participant phone numbers left out of the metadata are resolved through the LID mapping, usernames are carried through, and `membersCanSendMessages` is the inverse of `announce` (it used to report `announce` itself). Verified live: description present, `pn: 15551234567@c.us`, `role: superadmin`, usernames `drill_user` and `drill_shop`. |
| Webhook delivery | Verified with a local sink and `SSRF_ALLOWED_HOSTS=127.0.0.1` for the drill only: payload, `X-BUNWA-*` headers, custom header and the HMAC-SHA256 signature all arrived. Triggered with `POST /webhooks/:id/test` because a send was impossible; after delete, deliveries stopped. Without the variable the same target is refused 422 "Blocked internal address: 127.0.0.1". |
| `GET /api/infra/config` reports the defaults, not the running overrides | The live instance runs Postgres and `.dev-data/media`, but the endpoint returned `type: sqlite` and `localPath: ./data/media`. Not fixed in this round. |
| Profile picture lookups stall 30 s on unresolvable ids | Fixed 2026-10-04: the lookup is bounded at 5 s, `status@broadcast` is answered without a query, and an unresolved id is remembered for 10 minutes, so a dashboard page that asks for one picture per contact no longer stalls. Live timings after the fix: `status@broadcast` 1.7 ms, a resolvable LID 0.25 s. |
| Channel directory and subscriptions exercised live | Listing answers the subscribed channels, create/get/delete work (a channel created without a picture used to crash the response parser), and follow, mute, unmute and unfollow all answer 200 on a real channel found through search, with the account's subscription state restored afterwards. `by-text` search returns real channels; `by-view` is refused by WhatsApp's GraphQL with 400 for every view value tested, and the three facet routes stay `[]` stubs, so there is no way to discover valid view values. |
| Unfetchable media answered a bare 500 | A file URL the remote host refuses, and a voice note that needs ffmpeg on a host without it, now answer 422 naming the cause. Voice notes that are already Ogg/Opus send without ffmpeg. |
| Status audience | Status text/image/voice/video were sent with `contacts: [safe number]` only and deleted afterwards; the safe number plus the account itself were the only viewers. |

## 0.6 Resolved 2026-11-29: chat agent silent or re-greeting, and the call agent failing

Owner report: the call agent misbehaved and the chat agent did not answer customer WhatsApp messages. Root causes, all verified against the live instance.

| Finding | Fix |
|---|---|
| `bunwa_model_role_settings.chat` was blank, so `composeReply` returned `null` before it ever called a model — every inbound message produced a read receipt, typing, then silence. The dashboard's Chat model page writes this role; the legacy `bunwa_model_settings` row still had models, so the dashboard could look healthy while the runtime had nothing to call. | The role now carries an OpenCode Go primary (`beam-free`) and a Gemini flash fallback and is the only source the runtime reads. `main.ts` now passes a loader for the `chat` role, and the dashboard's Model roles dialog offers **Chat** with the OpenAI/Anthropic/Google picker, so one dialog sets what the runtime reads. |
| `max_tokens: 700` (chat) and `16` (model probe) starved reasoning models: they spend completion tokens on hidden reasoning, stop at `finish_reason: length` with `content: null`, and the customer got nothing. A 16-token probe also reported a model that cannot answer as healthy. | `BUNWA_CHAT_MAX_TOKENS` (default 2048) and `PROBE_MAX_TOKENS` 2048; an empty completion is a hard failure and falls through to the fallback model; the probe reports "used the whole token budget on reasoning" instead of success. |
| The greeting stripper missed decorated greetings (`👋 Welcome to Vivita`, `*Hi there*`), so the model re-greeted on every turn, and stripping a greeting-only reply to an empty string dropped it entirely (or pushed it to the fallback model). | The pattern consumes leading emoji and punctuation; a reply that was only a greeting is kept intact instead of being emptied. |
| Fish `s2.1-pro` answers `402 Insufficient API credit`; the TTS path then returned `null` and the reply fell back to text, and a call would have had no voice at all. | The `call` and `voice` roles use `s2.1-pro-free` (same cloned reference voice id, verified audibly on the `wa_tts` monitor). Restore `s2.1-pro` when credit is topped up. Open: the bridge takes its TTS model from the Fish **agent object**, not from the role — the agent is still `s2.1-pro`, so a call needs that model changed in the Fish dashboard too. |
| `POST /api/sessions/:session/start` answered with the stored `_status` (last run) and leaked the sealed session config; `BUNWA_ALLOW_NO_AUTH=true` in the deployed `.env` made MCP and the API keyless (startup warns). | The start receipt answers the live status and strips `_*` fields (regression test in `sessions.test.ts`); delete `BUNWA_ALLOW_NO_AUTH` from the deployed `.env` and give the process a real `BUNWA_API_KEY` (the key was empty while the warning claimed one was set — check for CRLF or quotes in the line). |
|---|---|
| Separate defect found while fixing the above: the legacy `bunwa_model_settings` table duplicated the same providers and keys as the `chat` role. A blank role row plus a populated legacy row looked healthy on the dashboard while the runtime saw nothing. | The legacy row is cleared; from 2026-11-29 the chat runtime reads only the `chat` role, so there is one place to set - and one place to look for - the chat model. |

A blank api key is a supported configuration - the runtime inherits the provider's env var - so only a blank
`model` (or a base URL nothing can authenticate) means "nothing to send".

CHAT role settings with a blank model are a silent-answer failure that never errors: when a customer's chat
goes quiet, read `bunwa_model_role_settings` before debugging the engine. CI runs `bun test --parallel src/` as **4 shards**
(`4x PARALLEL` in the log); a plain local `bun run test` keeps every file in one shard and hides the
cross-file failures. Reproduce CI with `BUNWA_AGENT_DB_PATH` pointing at a fresh empty file and
`bun test --parallel src/` sharded as CI does (`--parallel=4`); a stub agent service is NOT a valid
reproduction, because the real store's behaviour is what breaks the files.

## 0.7 Verified 2026-11-29: pre-onboarding feature drill

A full drill against a running server (real API key, auth enforced, a copy of the agent store) covering REST, MCP, agent features, media, webhooks, the dashboard and the call bridge. 114 routes checked: 40 work, 59 need a paired session, 2 need a parameter, 1 needs a WS ticket, 12 not applicable, **0 server errors**. All 15 dashboard routes render at 1440 and 390 with no console error, no API error and no horizontal overflow.

| Finding | Status |
|---|---|
| Chat fallback was gated on a **stored** fallback key; a blank key (env-provisioned) disabled the fallback. A primary 503 then left the customer with no reply at all. | Fixed: the fallback fires when the stored key or the provider env var exists; regression test in `chat-runtime.test.ts`. |
| `gemini-3.5-flash` answered 503 ("high demand") during the drill; the primary must not be the only model. | Deployment now uses `gemini-2.5-flash` with `beam-free` (OpenCode) as the fallback; both verified live. |
| MCP `tools/list` answers without a key (tool calls are still refused). | Accepted: capability disclosure only, no data. Harden with auth if the port is public. |
| An agent key with an empty allowlist gets JSON-RPC `-32601 Method not found` instead of an empty tool list. | Cosmetic; the security outcome (no tools) is correct. |
| Mobile touch targets: New agent 36 px, sidebar toggle 32 px, Post status 32 px. | Open: below the 44 px rule; fix before the mobile-first onboarding flow is demoed. |
| Sidebar nav is scrollable but the scrollbar is hidden; at 800 px height Workers/Apps/Event monitor/API docs sit below the fold with no visual cue. | Open: UX, not a blocker. |
| Route 404s are logged at `level: 50` (error), so a verifier's expected 404s look like incidents. | Open: log hygiene. |
| **The test suite wrote to the deployment's real `data/audit.db`**: 1,779 fixture rows (`list-test`, `restart-test`, …) plus earlier runs, and every future run added more. The audit page is a user-facing surface. | Fixed: the test preload sets `BUNWA_STORAGE_DIR` to a temp dir, so audit/sending-limit/template SQLite files are isolated. Historical fixture rows removed; `calltest`/`bunweb` history kept. |
| `GET /api/infra/config` reports `type: null` for the live SQLite driver. | Open (known: the endpoint reports defaults, not live overrides). |
| Templates list returns a bare array and create/update return the row, not `{ template }`. | Documented shape; clients must not assume a wrapper. |

Verified working end to end: agent create/update, wizard (six steps, prompt builder, skills, review), skills CRUD, knowledge ingest + vector search + RAG in the reply, effective prompt with profile, profiles (facts, extract-ready, summary, segments, prompt context), conversations + transcript, analytics (per agent and dashboard), live engagement, events, model roles + probe, tools preview (Fish/Google/MCP adapters), attachments (TXT, PDF, DOCX path, image through the vision model), external MCP server (register, refresh, namespaced tools, call, delete), agent MCP keys and allowlist isolation, templates, webhooks (delivery + HMAC absent without a secret), sessions lifecycle and the not-ready 422, STT (Whisper 429 -> Gemini transcript in 2 s), TTS (Fish free model), and the Fish call bridge both ways (caller speech transcribed, agent audio returned, 1588 ms first response).

## 0.8 Open after the 2026-12-02 QA and UI/API audits

The two dated audit logs were retired from `docs/`; everything they left unresolved is kept here.
Their fixed findings (WEBJS document direction, knowledge-search relevance, prompt-injection
boundaries, session file permissions, call supervision, dependency upgrade) are in git history and
[[Fix History]].

| Finding | Status |
|---|---|
| `callpeer` has no inbound auto-answer watcher; only `personal` runs one. | Open |
| Attachment resolution logs "timed out" even after a successful resolution — a timer is not cleared. Cosmetic but noisy. | Open |
| Real-phone document test and a long-call/reconnect test are still outstanding. `scripts/call-supervisor.ts` restarts an exited agent but cannot rescue a hung live socket. | Open |
| No automated contract test against the published OpenAPI document. The route-coverage drift test fails on an undocumented route, but does not validate request/response shapes. | Open |
| `Idempotency-Key` storage is process-local: a retry after a restart can send twice. A durable key store belongs behind the shared database for multi-instance deployments. | Open |
| No automated axe/visual-regression/e2e suite; the UI audit was CDP + computed-style evidence, not a permanent gate. | Open |
| Mobile chat controls were not part of the touch audit and may still be under 44 px (see also 0.7). | Open |
| Plaintext WhatsApp session files (owner-only since 0.5), unofficial engines, prompt-injection defense-in-depth, and no MFA/key-rotation drill remain app-level security gaps. TLS is handled by the hosting layer. | Accepted / open |
| Runtime env vars are `BUNWA_*` and webhook headers `X-BUNWA-*`; a deployment still using the old prefix or verifying `X-WAHA-*` must update. | Migration note |
| 9 dependency advisories remain (4 high, 5 moderate), mostly Puppeteer's browser-download tooling and a Zod 3 copy pinned by Chromium Bidi. Direct Zod/Hono are current. | Tracked |

## Related

[[Roadmap]] · [[Testing]] · [[Dependency Injection]] · [[API Docs]] · [[OpenWA Parity]] · [[Plus Tier]]
