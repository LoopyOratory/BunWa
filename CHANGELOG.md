# Changelog

All notable changes to BunWa are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
calendar versioning: `YYYY.MINOR.PATCH`, where the minor number rises with
feature rounds and the patch with fixes inside a round. See
[RELEASING.md](RELEASING.md) for how a release is cut.

## [Unreleased]

### Added

- **Uploads for media sends.** `POST /api/{session}/uploads/tickets` (and the MCP tool
  `UploadCreateTicket`) returns a single-use URL; `curl -T` the file to it with no API key, or
  post multipart to `POST /api/{session}/uploads`. Every image, file, voice and video send (REST
  and MCP, plus status posts) accepts `upload:<id>`. Uploads are kept a day
  (`UPLOAD_TTL_SECONDS`) and capped at 100 MB (`UPLOAD_MAX_BYTES`); every other route keeps 10 MB.
- **NOWEB history sync you can see.** Full history sync is on by default for sessions that don't
  set it, a tracker records batches/messages/progress, and the status is available at
  `GET /api/{session}/sync`, as the `session.sync` event, through the `SessionSyncStatus` MCP tool
  and on the dashboard session card.
- **WhatsApp username addressing.** Handles are recognised and validated in the
  API, resolved to an address through a USync lookup and cached, accepted by every
  send route, `reply`, `forwardMessage`, `checkNumberStatus` and the typing and
  star routes, and surfaced on inbound messages as `username`. MCP parameter
  descriptions, the console's target fields and the docs state where a handle is
  accepted. Resolution is unit tested against a stubbed socket; it has not yet
  been confirmed against a live account.
- **Database conformance suite** covering session stores, templates, the sending
  policy ledger and audit across SQLite and Postgres, run offline through in
  process PGlite with a real Postgres available through
  `BUNWA_TEST_POSTGRES_URL`. A skipped Postgres half reports itself as skipped
  rather than passed.
- **`scripts/verify-endpoints.ts`**: discovers the mounted routes and exercises
  them read only by default, with a guarded write pass for a live session. It
  exits non-zero on a 5xx so it can gate a deploy.

### Fixed

- NOWEB never received full history: Baileys skips `FULL` history batches unless
  `shouldSyncHistoryMessage` accepts them.
- History sync stored messages from chats the session ignores.
- WEBJS could crash sending a file whose `data` was raw bytes containing a comma.
- 14 group tests failed in a full test run because they depended on the shared DI container.
- **The chat page reconnected its socket in a loop.** The hook's cleanup closed
  a socket whose `onclose` then armed a reconnect timer, so an unowned socket was
  opened every three seconds and retries could run alongside a connecting one.
  The socket now has a single owner per session, reconnects only for a connection
  lost while mounted, and its events share one de-duplicated refresh path with
  the poll. A hook test mounts, re-renders and unmounts, and asserts exactly one
  socket is constructed.
- **Animation jitter on the chat route.** The composer remounted an icon on every
  content change, transitions ran on `width` and `transition-all`, the sidebar
  animated its own width and reflowed the message pane, and dialog spinners
  shifted their labels. Icons now cross fade in a fixed slot, the progress bar
  scales instead of resizing, and transitions name their properties.
- **Four routes answered 500 without a session:** `checkNumberStatus`,
  `new-message-id`, `contacts/check-exists` and `contacts/profile-picture`. An
  unknown session is a 404 naming it, a known but not connected session is a 422
  telling the caller to start it, applied through the shared session guard so
  every route using it benefits.
- **Two cross driver data bugs:** SQLite never deleted a chat label association
  because it filtered `messageId = NULL`, and Postgres ignored the association
  type where SQLite filters it. Both now match the SQLite contract, covered by
  the shared conformance suite.
- The chat route reports an unreachable database as a database problem and points
  at `BUNWA_DATABASE_URL`, instead of the generic store message.
- The sessions list account column populates from the session detail payload
  rather than always showing a dash.

### Known issues

- Handle resolution for WhatsApp usernames is unit tested against a stubbed
  socket but not yet confirmed against a live account.
- The verifier's write pass has not been run against a paired session.
- The dashboard fetches each working session's detail once per poll to fill the
  account column. Adding `me` to the sessions list payload would remove those
  requests.

## [2026.10.0] - 2026-10-04

First tagged release since 2026.5.1. Covers the reliability, security and
deployment work done against a live shop deployment.

### Added

- **Anti-ban sending policy.** Per-session sliding windows for minute, hour and
  day caps, a reachout timelock for chats the session has never written to, a
  new-chat daily quota, a 14 day warm-up ramp with a floor, quiet hours, a
  global switch and a per-session bypass list. Enforced at every NOWEB send
  method, so REST, bulk and MCP are all covered, and surfaced as HTTP 429 with
  `Retry-After`. Endpoints: `GET` and `PUT /api/sessions/:session/policy`, plus
  `GET /api/sessions/:session/policy/usage`.
- **Per-session REST API keys** with action allowlists, modelled on the existing
  per-session MCP keys. The master `BUNWA_API_KEY` and dashboard credentials keep
  full admin; scoped keys are limited to their own session and their listed
  actions, cannot reach any server level route, cannot manage keys, and are
  stored hashed. Managed from the session settings Access tab.
- **Template editing and use.** `PUT /api/sessions/:session/templates/:id`,
  `POST /api/sessions/:session/templates/:id/preview` and
  `POST /api/sessions/:session/templates/:id/send`, with the id segment also
  accepting a template name. Template list and single template responses now
  report the variables a template expects.
- **Structured interactive replies.** Messages that came from a button, list or
  flow selection now carry
  `interactive: {type, selectedId, selectedText, repliedToMessageId}`.
- **Templates and send from the console:** a variables dialog on the Templates
  page, and a template picker in the chat composer that previews through the
  server and sends to the open chat.
- **Four Compose deployments:** `docker-compose.yml` (SQLite default),
  `docker-compose.postgres.yml` (Postgres as the default database),
  `docker-compose.coolify.yml` and `docker-compose.1panel.yml`, all with a
  read-only root filesystem, no Linux capabilities, no-new-privileges, resource
  limits, a health check and environment guarded secrets.
- **`.env.example.minimal`** with only the values a production deployment needs.
- **Boot storage report and verification.** Startup logs the resolved driver and
  each database target with the password redacted, and verifies the database
  before serving: schema is created eagerly and an unreachable database stops
  startup with the real error.
- **n8n community node** in `integrations/n8n-nodes-bunwa`: 10 resources plus a
  trigger that registers its own webhook subscription and surfaces tapped button
  and list ids as `interactive.selectedId`, with install, test and publish
  tooling.
- **Project vault** in `vault/`: architecture, engines, the endpoint reference,
  features, MCP tools, security model, an honest gap list, an upstream watch
  against WAHA and OpenWA, plus an Obsidian canvas and base.
- Sessions list accepts a `name` filter.

### Changed

- **Templates follow the configured database.** They previously always used a
  local SQLite file, so they disappeared with the container on Postgres
  deployments. Session stores, templates, audit and the sending policy ledger
  now state which store they use at boot.
- **Chat route restyled to match WhatsApp Web:** conversation rail with search
  and filters, day separators, tailed bubbles in incoming grey and outgoing
  green, in-bubble timestamps with read ticks, quoted replies, reaction pills
  and a composer with an emoji picker and a microphone that becomes a send
  button.
- **Console design system:** semantic success, warning and error tokens wired
  into Tailwind, tinted shadows, a documented radius scale, tabular digits for
  numbers, one shared table shell, skeletons, empty states and error states with
  retry on every data view.
- **Bun 1.4.2 native APIs** replace Node equivalents: static serving with ETags
  and Range support, `Bun.CryptoHasher`, `Bun.S3Client` replacing the AWS SDK,
  `Bun.gzipSync`, `Bun.sleep` and `Bun.randomUUIDv7`. Runtime dependencies fell
  from 37 to 29.
- **Interactive messages are wrapped in the view once envelope**, which is what
  makes buttons and lists tappable. Verified live.
- **1Panel deployment pulls the published image** with named volumes, so no host
  directory preparation is required.
- Documentation: the README was rewritten with measured numbers, Mermaid diagrams
  for the architecture, request path, session lifecycle, button round trip and
  webhook delivery, plus a troubleshooting section.

### Fixed

- **Buttons and lists could not be tapped.** The payload was sent as a bare
  interactive message; WhatsApp clients only treat it as actionable inside the
  view once envelope.
- **`sendButtons` crashed on the Plus tier** whenever no header image was given,
  because the Plus `uploadMedia` override lost the Core guard.
- **`POST /api/sendSticker` always failed** with a 400: its route had no
  `:session` path parameter for the session resolver.
- **`GET /api/messages` returned an empty array** instead of messages.
- **An unknown `BUNWA_DATABASE_DRIVER` silently used SQLite.** Unrecognised values
  now stop the boot and name the accepted values.
- **The dashboard sent a hardcoded `x-api-key`**, which broke every data call on
  a server with a real key set.
- **The console explained a store-disabled or unreachable database** instead of
  showing a generic failure.
- Cross-chat edits and revokes are dropped rather than applied.
- Two long standing test failures caused by tsyringe resolving `AuditService`
  without an instance registration.
- Invalid CSS, a duplicated status dot block, an ineffective oklch glow, a
  global `!important` on input height, and JetBrains Mono never being loaded.

### Security

- Per-session REST keys cannot read or write another session, cannot reach server
  level routes, cannot manage key material and cannot probe for the existence of
  other sessions: denial responses are identical for missing and forbidden
  sessions.
- Failed authentication attempts, session lifecycle changes and webhook
  delivery outcomes are recorded in the audit log with retention.

[Unreleased]: https://github.com/LoopyOratory/BunWa/compare/v2026.10.0...HEAD
[2026.10.0]: https://github.com/LoopyOratory/BunWa/releases/tag/v2026.10.0
