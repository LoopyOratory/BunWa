# BunWa test log — 2026-12-02

Environment: local BunWa server `http://127.0.0.1:3001`, QA SQLite store, full Google Chrome under Xvfb, Fish Audio agents, Gemini Live.

## Sessions

| Session | Account | Engine | Status | Calls |
|---|---|---|---|---|
| `personal` | 233509981202 (GH_Alerts) | WEBJS | WORKING | yes |
| `callpeer` | 233205167388 (Mr. T) | WEBJS | WORKING | yes |
| `calltest` | 233209933350 (EkoSystems) | WEBJS | WORKING | no — WhatsApp Business |
| `bunweb` | 233209933350 | BUNWEB | STOPPED | n/a |

## Passed

- Full test suite: **915 passed / 4 skipped / 0 failed**, 919 tests across 116 files, 3,814 expectations, ~17s.
- WEBJS outbound to self: text, image, voice note, PDF document — all reached `ack: READ`.
- WEBJS inbound on the chat-bound `calltest` session:
  - text message → human-paced reply in ~25s
  - voice note → STT → relevant reply in ~22s
  - image → vision → relevant reply in ~23s
- Sessions:
  - `/api/sessions/personal/restart` → `WORKING` in ~7.5s, same account, no QR.
  - Full server restart → credentials survived; `personal` did not auto-start because `autoStart` was false; manual start returned `WORKING` in ~5s, no QR.
  - `personal` now has `autoStart: true` persisted through `PUT /api/sessions/personal`. A later server restart auto-started it: `STARTING` → `WORKING` in ~5s with no QR; `calltest` also auto-started, `callpeer` stayed stopped (autoStart false).
- RAG / knowledge base:
  - Built-in `bge-small-en-v1.5` embedding model loaded; 384-dimension vectors; sqlite-vec search working.
  - Text source add → embed → `ready` → search → delete passed. A test fact (KIWI-42) was ranked first with score 0.69.
  - PDF upload through `/knowledge/upload` extracted text, stored metadata, embedded it, and returned it in search; delete passed.
  - Long document produced 3 ordered chunks; `/knowledge/:sourceId/chunks` returned them; search hit the correct chunk.
  - `effective-prompt?query=...` injected the matching knowledge passage; this was verified directly.
  - End-to-end chat RAG: added the unique fact “VIP pickup code MANGO-77 / Osu branch” to the Vivita agent, sent “What is the VIP pickup code?” from `personal` to the bound `calltest` session, and got back “The VIP pickup code is MANGO-77…”. Source was deleted afterward.
  - Agent isolation: Vivita returned no hits for a QA-only fact.
  - Skills prompt injection and user-profile prompt injection both verified through `effective-prompt`.
  - Empty/whitespace knowledge content now returns HTTP 400 after the route fix; missing content also 400.
- Vivita live wiring test:
  - Added knowledge **“Vivita returns and delivery”** (`ready`, 1 chunk) with 7-day returns, unused/original packaging, Kumasi 2–5 business days, MoMo 0209933360.
  - Added enabled skill **“Order pickup”**: ask for order ID, confirm branch, teammate checks availability, never promise a pickup time.
  - `effective-prompt` contained both the knowledge passage and the skill.
  - Sent two messages from `personal` to the chat-bound `calltest` session:
    - return/delivery question → reply gave the exact 7-day and 2–5 business day facts.
    - pickup request → reply asked for the order ID and branch, and said a teammate would check availability.
  - Knowledge source and skill remain attached to Vivita.
- UI/UX quality pass:
  - Audited 15 routes at 1440×900 and key routes at 390×844 with CDP; **0 console errors, 0 failed requests, 0 horizontal overflow**.
  - All pages have one `h1`, ordered headings, no unlabeled icon buttons or inputs, and no images missing `alt`.
  - Fixed light/dark contrast tokens (primary text now ≥4.5:1), skip-link contrast, chat secondary/accent contrast, login placeholder/autofocus, and long agent-name disclosure.
  - Route-level lazy loading reduced the initial JS bundle from ~1.65 MB to ~531 KB; all routes still load with zero console/network errors.
  - Mobile touch-target audit after emulation: 0 targets under 44×44 on the tested mobile pages.
- Calls, between two controlled WEBJS sessions:
  - `personal` → `callpeer`: rang, `callpeer` accepted, both connected, ended cleanly.
  - `callpeer` → `personal`: rang, personal auto-accepted in under 1s, both connected, ended cleanly.
  - Both sessions: `webjs`, `shims`, `audioTap` true; all VoIP modules loaded.
  - Business guard: `calltest` reports `isBusiness:true`, `calls:false`; `/api/calltest/calls/start` returns HTTP 409 with reason `whatsapp_business`.
- Session-to-session matrix (2026-12-02):
  - Started `callpeer` (233205167388 / Mr. T) for the test; it reached `WORKING`, `isBusiness:false`, `calls:true`.
  - Messaging: `personal → callpeer`, `callpeer → personal`, and `calltest → callpeer` all delivered with the expected body; target rows read back correctly.
  - `callpeer → calltest` was refused **429** by the sending policy (new reachout / cooldown), which is the designed anti-ban behavior, not a transport failure.
  - Calling: `personal → callpeer` and `callpeer → personal` both rang, were accepted, reached `connected:true` on both sides, and ended cleanly; no active calls remained.
  - `callpeer` was stopped afterward to restore the pre-test state; `personal` and `calltest` remain `WORKING`. `calltest` is a WhatsApp Business account, so calls on that session remain correctly unsupported.
- Groups: list, group info, and participants read correctly.
- User confirmed **blue read ticks work**.
- Agent-to-agent call: Gemini Live (personal) ↔ Fish Audio S2.1 Pro (callpeer), one controlled call, separated virtual sinks, manually ended; both sessions remained WORKING and no calls were left active. Transcript showed a coherent tomato-plant conversation.

## Failed / known issues

- **WEBJS inbound documents: fixed.** `message_create` can report `fromMe:false` for an outgoing LID message while its serialized id starts `true_`; the engine now derives direction from the id, so it no longer answers its own document/image echo. A controlled PDF send was processed once as a document with no phantom image event.
- **Knowledge search relevance: fixed.** Retrieval now has an absolute floor plus a lexical-overlap gate for mid-confidence hits and a strong-semantic bypass. Live: "What is the return window?" returned the policy chunk; "purple elephant quantum banana" and "MANGO-77" returned zero hits. Configurable with `BUNWA_KNOWLEDGE_MIN_SCORE` / `BUNWA_KNOWLEDGE_STRONG_SCORE`.
- **Frontend ESLint: clean.** `eslint src` exits 0 after replacing the API boundary's `any` types with `unknown`/interfaces, deferring reset effects, and documenting the remaining compiler-advisory disables. TypeScript build and Vite build pass.
- **Prompt-injection boundaries: added.** Knowledge and user-profile blocks are wrapped in explicit untrusted-data tags, with a system-level rule to ignore instructions inside them; the prompt inspector shows the policy and boundaries.
- **Session credentials: tightened.** Session trees are chmod 700/600 at boot and the process umask is 077; they remain plaintext by design for WhatsApp's engines.
- **Call supervision: added.** `scripts/call-supervisor.ts` restarts an exited Gemini/Fish agent with exponential backoff and a restart ceiling.
- **Dependencies: critical removed.** `bun audit` is down to 9 residual advisories (4 high, 5 moderate), mostly Puppeteer install-time tooling and a Zod 3 copy pinned by Chromium Bidi.
- `callpeer` has no inbound auto-answer watcher; only `personal` runs one.
- Attachment resolution logs “timed out” even after a successful resolution; likely a timer that is not cleared. Cosmetic, but noisy.
- Real-phone document and long-call/reconnect tests are still pending; the committed supervisor restarts exited processes but cannot rescue a hung live socket by itself.

## Security review (2026-12-02)

Code-level controls observed:
- API auth is enabled (`BUNWA_ALLOW_NO_AUTH` empty); no-key and wrong-key requests both return 401. Master key, dashboard Basic auth, and scoped per-session REST keys are supported with timing-safe comparison.
- SSRF guard blocks private/loopback/link-local targets, revalidates redirects, and pins DNS; webhooks use HMAC signing and idempotency keys.
- Upload references and names use safe segments, rejecting traversal; upload bodies have explicit size limits.
- Dashboard login is rate-limited to 10 attempts/minute.

Gaps found:
- **Secrets were world-readable**: `.env`, `qa.env`, WhatsApp `creds.json`, session index, and SQLite DB were mode 644. Fixed to 600; `.sessions` dirs to 700. API still 200 after change.
- **Dashboard password was only 4 characters** and the username is a default-looking short name. Rate limiting helps but this is not acceptable if the dashboard is reachable. **Rotated to a 32-character random value stored in a 600 file; the old credential now returns 401.**
- **`BUNWA_KEY_ENCRYPTION_SECRET` was identical to `BUNWA_API_KEY`** in an earlier env. They are now separate values; keep the encryption secret backed up because rotating it makes sealed keys unreadable.
- TLS/reverse proxy is handled by the hosting layer and is excluded from the app score. The app still sends security headers and supports HSTS via `BUNWA_ENABLE_HSTS=true`; configure the edge to strip/forward client IPs and set `TRUSTED_PROXIES` if the rate limiter must see per-client addresses.
- Unofficial WhatsApp Web engines store plaintext session auth and carry account-ban/account-takeover risk; production should use the Cloud API or isolate the host tightly.
- RAG/skills are injected into prompts without source trust boundaries; malicious knowledge uploads can prompt-inject the agent. Uploads require server-level auth, but admin accounts must be trusted.
- Dependency audit was run and the critical `cross-spawn` finding was fixed. **9 residual advisories remain** (4 high, 5 moderate), mostly inside Puppeteer's browser-download tooling and a transitive Zod copy; no external penetration test, MFA, or full key-rotation drill yet.

## Pending user tests

- Real inbound call to `personal` from a phone using the Fish voice, including natural interruption/barge-in.
- Calls longer than ~10 minutes, including live-socket expiry/reconnect.
- WEBJS PDF/document from a real phone to reproduce the document bug.
- Gemini API billing top-up and paid-model confirmation in the user’s Google account.
- Production deployment, Cloud API path, video/group calls, hold/transfer/DTMF.

## Code state at logging time

Committed in `9a18039` and pushed to `origin/main`:
- Every environment variable and webhook header uses `BUNWA_*` / `X-BUNWA-*`; the legacy env alias and old localStorage key migration were removed.
- WEBJS direction normalization, hybrid RAG relevance, prompt boundaries, owner-only session trees, call supervisor.
- Frontend API types and lint cleanup; dependency updates.
- Security headers, `Idempotency-Key` replay protection, consistent JSON errors and API 404 JSON.
- Dashboard credential rotated.
- UI contrast, lazy loading and error-shape changes from the quality pass.

Working tree is clean after the commit and frontend rebuild.
