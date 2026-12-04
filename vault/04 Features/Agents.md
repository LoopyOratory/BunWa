# Agents

BunWa agents are the shared brain for WhatsApp chat and live calls. One agent owns:

- a base prompt (pasted or built with the guided questions)
- skills — focused instructions appended to the prompt at runtime
- knowledge sources — text or URLs used for retrieval
- analytics events — conversation starts, closes, conversions, reviews
- a user profile — durable facts about the person on the other end

## Quick setup

Two facts decide whether an agent can answer at all: a WhatsApp session must be
working, and the `chat` model role must be callable. `GET /api/agents/setup`
reports both and never returns a key:

```json
{
  "ready": false,
  "checks": [
    { "id": "session", "ok": true, "detail": "1 working session" },
    { "id": "chatModel", "ok": false, "detail": "No chat model role configured",
      "fix": { "label": "Set the chat model", "href": "/agents" } }
  ],
  "sessions": ["vivita"]
}
```

`POST /api/agents` takes a quick form — `{ name, purpose, sessions?, template? }`.
It composes the prompt from the purpose (or from a starter listed by
`GET /api/agents/templates`: support, sales, faq, booking), binds the sessions,
creates the agent **active**, and returns `{ agent, handoff, next }`. With no
session named it uses the only working session; with several it asks which. It
answers **422** with the checks when setup is not ready, so an agent that cannot
speak is never created. The older shape (`prompt`, `model`, `settings`) is
unchanged and still accepted.

An agent with sessions is created active; only an unbound agent stays a draft.
**Pause stops the chat runtime** — a paused agent keeps its bindings but neither
subscribes nor answers until it is resumed. A draft that is bound still answers
(the draft label predates the binding switch), which is why new bound agents are
created active instead.

## Storage

The agent store runs on Postgres or SQLite through the same SQL layer:

| Driver | Configuration |
| --- | --- |
| Postgres | `BUNWA_DATABASE_URL` |
| SQLite | `BUNWA_AGENT_DB_PATH` (default `data/bunwa-agent.sqlite`) |

Tables:

- `bunwa_agents`
- `bunwa_agent_skills`
- `bunwa_knowledge_sources`
- `bunwa_user_profiles`
- `bunwa_user_profile_facts`
- `bunwa_user_profile_summaries`
- `bunwa_user_segments`
- `bunwa_conversations`
- `bunwa_analytics_events`

The SQLite path is the lighter build. The Postgres build is the production default.

## Redis

Redis is optional and used only as a cache. Set `BUNWA_REDIS_URL`
(or `REDIS_URL`) to enable it; without a URL every read falls back to the
database. Bun's built-in Redis client is used, so this adds no dependency.

Cached today: the agent analytics summary (10 s TTL). Cache failures are
ignored — Redis is never the source of truth.

## Model provider

`GET /api/agents/models/settings` returns the primary and fallback provider
settings. The API never returns the stored keys; it only reports whether one is
present.

`PUT /api/agents/models/settings` updates the provider, base URL, model, and
fallback model. Keys are write-only: omit them to keep the stored value, or send
`null` to clear.

`POST /api/agents/models/settings/test` calls the configured primary and
fallback models with a tiny prompt and reports each result in plain words.

Supported provider types today:

- `openai-compatible`
- `anthropic`

Agents also carry their own `model` and `fallbackModel` fields, so each bot can
choose different models on the same provider connection.

### Voice and call models

Voice and call have their own provider settings, separate from chat:

- `GET /api/agents/models/roles` lists every configured role.
- `GET /api/agents/models/roles/voice`
- `PUT /api/agents/models/roles/voice`
- `GET /api/agents/models/roles/call`
- `PUT /api/agents/models/roles/call`

Supported providers for voice and call:

- Fish Audio
- ElevenLabs
- Google
- GPT / OpenAI-compatible

Each role stores its own base URL, API key, model, fallback provider, fallback
base URL, fallback API key, and fallback model.

## MCP skills

BunWa's MCP server exposes WhatsApp capabilities as tools. The Agents dashboard
lists every tool the server publishes, grouped by category, so the admin can
select exactly which ones an agent may call.

`GET /api/mcp/tools` returns the full catalogue.
`GET /api/agents/:id/mcp` returns the agent's MCP settings.
`PUT /api/agents/:id/mcp` updates them:

```json
{
  "enabled": true,
  "allowedTools": ["MessageSendText", "SessionGet"],
  "deniedTools": [],
  "destructiveOps": false
}
```

`enabled: false` keeps the selections but stops the agent from calling MCP.
An empty `allowedTools` list means the agent has no MCP access.

## External MCP servers

BunWa can also call tools hosted on third-party MCP servers:

- `GET /api/mcp/external/servers`
- `POST /api/mcp/external/servers`
- `PUT /api/mcp/external/servers/:id`
- `DELETE /api/mcp/external/servers/:id`
- `POST /api/mcp/external/servers/:id/refresh`

Each server stores:

- `name`
- `description`
- `url` (the remote MCP endpoint)
- `headers` (auth tokens and other JSON headers; encrypted at rest)
- `enabled`
- `lastRefreshedAt` / `lastError`

Header values are sealed with AES-256-GCM before they are written. The list
endpoint returns `headerNames` only; `GET /api/mcp/external/servers/:id/headers`
is the admin-only reveal action. The same rule applies to every issued key:
authentication uses a SHA-256 hash, and an encrypted copy exists only for the
admin "view key" action.

Refreshing a server connects to it with the MCP client, imports its tool list,
and caches the tools locally. External tools are namespaced as
`ext__<serverId>__<tool>` so two servers can expose the same remote name without
colliding with each other or with BunWa's built-in tools. The original name is
kept as `remoteName`, and older allowlists that stored the raw name still work.

## Agent tool keys

Live agents that call tools over MCP use a per-agent key:

- `POST /api/agents/:id/mcp/key` issues `sk_agent_...` and returns it once.
- `GET /api/agents/:id/mcp/key` reveals the sealed copy to an authenticated admin.
- `DELETE /api/agents/:id/mcp/key` revokes it.

An agent key is an explicit allowlist: it can only see and call the tools in
`settings.mcp.allowedTools`, it cannot call session-scoped tools (use a session
MCP key for those), and an empty allowlist means no access. Every issued key is
stored as a hash; the sealed copy is only for the dashboard reveal action.

## Knowledge base

Agents can carry text pasted in the dashboard or documents uploaded as PDF,
DOCX, TXT, Markdown, CSV, or JSON. The built-in embedding model is
`bge-small-en-v1.5` (BAAI, MIT): 384 dimensions, 8-bit ONNX, pinned and
SHA-256 checked, fetched at Docker build time into `.cache/models`. No hosted
embedding service is required.

On save the source is split into ~900-character chunks with 120 characters of
overlap (paragraph and sentence boundaries first), embedded locally, and
written to the vector index:

- SQLite: `bunwa_knowledge_vec`, a `sqlite-vec` `vec0` table using cosine distance.
- Postgres: `bunwa_knowledge_chunks.embedding vector(384)` via pgvector.

`GET /api/agents/:id/knowledge` returns source status, `chunkCount`, and the
embedding model. `GET /api/agents/:id/knowledge/:sourceId/chunks` returns the
text the retriever sees. `GET /api/agents/:id/knowledge/search?q=…` runs a
query. `GET /api/agents/:id/effective-prompt?query=…` appends the top four
matching passages under `## Knowledge`.

The dashboard Knowledge tab shows an indexing spinner, the chunk count, the
model name, any failure reason, and a **View chunks** dialog. The agent wizard
accepts pasted text immediately; uploaded files are indexed after the agent is
created. Scanned PDFs need OCR and are rejected with a clear message.

## Documents and images sent by customers

Agents can read WhatsApp attachments, not just text. Two surfaces share one
reader (`src/core/agent/attachment-reader.ts`):

- `POST /api/agents/:id/attachments` accepts a multipart `file` and optional
  `caption` and returns `{ attachment: { kind, filename, mimetype, sizeBytes,
  text, truncated, image?, metadata } }`. The dashboard exposes this as
  **Read a document or image** on the agent's Tools tab.
- MCP tool `MessageReadAttachment` takes `chatId` and `messageId`, downloads the
  message media, and returns the same result. It is session-scoped. An
  `sk_agent_` key may call it when the agent's MCP settings include a `session`
  binding (Tools tab → **WhatsApp session**); without a binding the tool is
  neither listed nor callable for that key.

Documents are extracted locally with unpdf (PDF) and mammoth (DOCX); TXT,
Markdown, CSV, and JSON are decoded as text. Images are rotated, resized to at
most 1800 px on the long edge, converted to JPEG, and sent to a vision model.
The prompt asks for a short description, exact visible text (amounts, dates,
IDs), and key fields for receipts, invoices, orders, and labels. Scanned PDFs
are still rejected until OCR is added.

The vision model is the **Vision model** role in **Model roles**. If that role
is blank, the chat model is used, so a single Gemini/GPT-4o/Claude setup works
without a second configuration. The role has its own provider, model, and
fallback; providers are limited to OpenAI-compatible, Anthropic, and Google.
Limits are 16 MB per attachment and 24,000 characters of returned text
(documents are also capped at 10 MB by the extractor).

Voice notes are transcribed by the **STT model** role (OpenAI-compatible
`POST {baseUrl}/audio/transcriptions`). When that endpoint fails — a
rate-limited key answers 429, the provider is down — `src/core/agent/stt.ts`
falls back to Gemini chat completions with the audio inlined as 16 kHz mono WAV
(ffmpeg, the same binary `sendVoice` already requires). The key comes from
`GEMINI_API_KEY`/`GOOGLE_API_KEY`, or the vision role's stored key when no env
key exists; `BUNWA_STT_GEMINI_MODEL` (default `gemini-2.5-flash`) picks the
model. A failure of both legs leaves the reply text with a
"[customer sent a voice note that could not be read]" note — never a dropped
conversation.

## Analytics dashboard

`GET /api/agents/analytics/dashboard?range=24h|7d|30d|90d&channel=all|whatsapp|voice&agentId=…`
returns one payload for the admin page at `/agent-analytics`:

- KPIs with current value, previous-period value, delta, and sample size:
  conversations, resolution rate, CSAT, median first response, handoffs, and
  cost per conversation.
- A bucketed series of started, engaged, resolved, converted, handoff, review,
  rating, response-time and cost points.
- The conversation funnel: started → engaged → qualified → resolved → converted.
- A per-agent leaderboard, attention items, topic breakdown, tool health,
  knowledge gaps, CSAT distribution and recent conversations.
- `POST /api/agents/events` records the runtime events the dashboard needs:
  `message.inbound`, `message.outbound`, `agent.reply`, `model.call`,
  `model.error`, `tool.call`, `knowledge.search`, `handoff.requested`,
  `conversion`, and `review.*`.

Conversation metadata can carry `engaged`, `messageCount`, `qualified`,
`outcome`, `topic`, `firstResponseMs`, `costCents`, and `currency` until the
runtime writes native metric columns. A missing rate is returned as `null`, not
zero; the UI shows “—”. The current implementation reads rows in the selected
window and computes in `src/core/agent/agent.analytics.ts`; daily rollups are the
next step for very large histories.

## Chat history and live transcripts

The analytics page includes a TanStack table over every conversation in the
selected range. Rows show contact, agent, channel, status, last message,
message count, outcome, rating, and start time; clicking a row (or its arrow)
opens a transcript sheet that refreshes every few seconds while **Live
refresh** is on. The table defaults to 25 rows and supports 25/50/100 per page.

- `GET /api/agents/conversations?range=7d&agentId=…&channel=…&status=…&from=…&to=…&q=…&page=1&pageSize=10`
  returns `{ conversations, total, page, pageSize }`. `q` searches the
  conversation id, user id, metadata, and transcript text.
- `GET /api/agents/conversations/:id/messages?limit=200&before=…&after=…`
  returns the persisted transcript in chronological order.
- `POST /api/agents/conversations/:id/messages` appends one turn:
  `{ role: "customer" | "agent" | "system" | "tool", text, createdAt?, metadata? }`.

Messages live in `bunwa_conversation_messages` (one row per turn, indexed by
conversation and time), not in the analytics-event table. The runtime writes
each customer and agent turn with the conversation id; the admin UI is read-only.
Text is capped at 20,000 characters per message. There is no automatic retention
policy yet, so add one before high-volume production traffic.

## Runtime recorder

Call runtimes persist what actually happened, gated on `BUNWA_AGENT_ID` exactly like the activity heartbeat.

- `src/core/agent/runtime-recorder.ts` is the write side: `begin()` opens a voice conversation; `caller()`/`reply()` persist turns as `bunwa_conversation_messages` plus `message.inbound`/`message.outbound` events; the first `reply()` also posts `agent.reply` carrying `firstResponseMs` (the median-response-time KPI's real source); `end()` closes the conversation.
- `call-live.ts` records Gemini Live's input/output transcriptions; `fish-bridge.ts` records the Fish room's `lk.transcription` (`user_prod_*` = caller, `agent_prod_*` = agent).
- Every write is best-effort with a warn log — a dashboard that is down must never break a live call. Without agent config the recorder is a silent no-op. Cost stays unset rather than faked until a provider reports usage.
- Verify with `bun run verify:recorder` (live drill: seeded agent, four turns, full event chain, cleanup) and `bun test src/__tests__/runtime-recorder.test.ts`.

## Live activity indicator

"Is this agent on a call or chatting right now" is **heartbeat state, never a
stored field**: a live call dies with the process, so persisting it would lie
after every restart. The runtime reports a heartbeat every ~5 s while an
interaction is active; the server keeps an in-memory map and prunes entries
whose last beat is older than **15 s**, so a crashed runtime heals itself
instead of pinning a stale "on call" badge.

- `POST /api/agents/:id/activity` — `{ kind: "voice" | "chat", active: true |
  false, conversationId?, contact? }`. `active: true` upserts a heartbeat
  (preserving `since` while the kind is unchanged); `active: false` ends it.
  400 on a bad kind or missing `active`, 404 on an unknown agent.
- `GET /api/agents/activity` — every live engagement, pruned first.
- `GET /api/agents` now attaches `engaged` to each agent. A **paused agent
  never reports as live** — pausing means the operator stopped it. Deleting
  an agent clears its engagement.
- `GET /api/agents/analytics/dashboard` carries `liveNow`
  `{ count, voice, chat, agents[] }` so one request answers "who is busy
  right now" alongside the period metrics.
- `GET /api/agent-activity/stream?ticket=…` — ticket-authed SSE (same
  single-use `POST /api/ws/ticket` exchange as the /ws channel) that emits
  one `agent.activity` event per change, with a 15 s keepalive beat. It
  lives at its own prefix because the `/api/agents` router applies the
  API-key middleware to everything beneath it, which would 401 a
  header-less EventSource.

The dashboard consumes the stream through `useAgentActivityStream`
(trailing-edge debounce: bursts coalesce, the final event always lands)
with normal polling as the fallback. Indicators:

- **Agent cards and the agent detail dialog** — pulsing pill
  `On call · 2m 14s` / `Chatting with Ama · 45s` with a live elapsed
  ticker; clicking a card's pill opens that agent's analytics. The pill
  hides itself locally once a heartbeat is 15 s stale, even offline.
- **Agent analytics** — `N active` pill in the header (voice/chat split in
  its tooltip), a `live` dot in the leaderboard, and a pulsing status on
  the matching row in the chat-history table when the heartbeat carries a
  conversation id.

Runtime hooks: `scripts/call-live.ts` (Gemini Live) and
`scripts/fish-bridge.ts` (Fish) heartbeat `kind: "voice"` every 5 s and
send a final `active: false` on shutdown — **only when `BUNWA_AGENT_ID`
is exported**, so existing call runs are unchanged. The chat runtime sends
`kind: "chat"` with the conversation id when it lands (one call at the
reply site). Verified end to end: badge appears in ~0.4 s via SSE, clears
in ~0.4 s on end, self-heals at 15 s TTL, suppressed when paused.

## User profiles

A profile is a small set of decision-relevant facts about one person, shared by
chat and calls. It is not a biography: it should change how the agent replies,
not become a dossier.

Three layers:

- `bunwa_user_profiles` — identity, tags, preferences, important details, notes.
- `bunwa_user_profile_facts` — evidence-linked facts with `kind`, `key`, `value`,
  `confidence`, `source`, `evidence`, `sensitivity`, and `status`.
- `bunwa_user_segments` — computed labels such as `lifecycle=active` or
  `value=high`, each with a reason.

Facts are superseded, not overwritten: when a new value contradicts an active
fact with the same key, the old row becomes `superseded` and a new row becomes
`active`. Deleting a fact marks it `deleted` so the history survives.

### API

- `GET /api/agents/profiles?limit=100`
- `GET /api/agents/profiles/:userId`
- `PUT /api/agents/profiles/:userId`
- `GET /api/agents/profiles/:userId/facts`
- `POST /api/agents/profiles/:userId/facts`
- `PUT /api/agents/profiles/:userId/facts/:factId`
- `DELETE /api/agents/profiles/:userId/facts/:factId`
- `POST /api/agents/profiles/:userId/extract`
- `GET /api/agents/profiles/:userId/context`
- `GET|PUT /api/agents/profiles/:userId/summary`
- `POST /api/agents/profiles/:userId/summarize`
- `GET|POST /api/agents/profiles/:userId/segments`
- `DELETE /api/agents/profiles/:userId/segments/:segmentId`

`GET /context` returns the block the agent should receive:

```text
<user_profile>
Identity: Ama Mensah; 233500009999.
Tags: vip, repeat buyer.
Preferences: language: English; channel: WhatsApp voice notes.
Important: plan: Gold; renewal: 2026-12-01.
Communication: tone=concise.
Goal: renewal=renew before December.
Segments: lifecycle=active.
Notes: Prefers short replies and voice notes over long texts.
</user_profile>
```

Only active facts with confidence `>= 0.7` are included. Facts marked
`sensitive` are excluded unless `?includeSensitive=1` is passed.

The runtime should call `GET /api/agents/:id/effective-prompt?userId=...` so the
agent prompt includes the `<user_profile>` block after its base prompt and
skills.

### Extraction

`POST /api/agents/profiles/:userId/extract` takes a conversation and writes new
facts:

```json
{
  "messages": [
    { "role": "user", "content": "Please keep replies short. I prefer voice notes." },
    { "role": "assistant", "content": "Got it." }
  ]
}
```

It uses the configured chat model (OpenAI-compatible, Anthropic, or Google),
falls back to the configured fallback model, and returns the saved facts. The
prompt caps the result at eight facts, requires evidence, and forbids inferring
sensitive traits.

### Dashboard

The **User profiles** page lists profiles, searches by name/phone/id/tag, and
opens a detail dialog with four tabs:

- **Overview** — identity, tags, preferences, important details, summary editor.
- **Facts** — paste a conversation to extract facts, or add one manually; each
  fact shows confidence, sensitivity, evidence, and source.
- **Segments** — add or remove lifecycle/value/engagement labels.
- **Prompt context** — the exact `<user_profile>` block, with copy.

## Tool compatibility

The same tool definition drives Fish webhook tools and Google function
declarations. The canonical shape lives in `src/core/tools/tool.types.ts`; the
validators and adapters are in the same folder.

- `POST /api/agents/tools/preview` validates a canonical tool and returns the
  Fish payload, the Google declaration, the Google OpenAPI variant, and the MCP
  descriptor.
- `toFishWebhookTool` maps to Fish's workspace webhook-tool payload with
  `parameter_mode: "strict"`, `execution_mode`, timeout, headers, body template
  and pre-tool speech. It refuses localhost/private URLs because Fish's hosted
  runtime cannot reach them.
- `toGoogleFunctionDeclaration` uses `parametersJsonSchema` by default, sets
  `behavior` to `BLOCKING` for blocking tools and `NON_BLOCKING` otherwise, and
  attaches the shared `{ ok, speak, data, error }` response schema.
- `toMcpToolDescriptor` exposes the same definition to ADK through
  `McpToolset`.

Parameter names must satisfy both providers: start with a letter or underscore,
then letters, digits or underscores, max 64 characters. The tool name uses the
same rule, max 64 characters.

The **Tools** step in the agent wizard shows a short setup guide with tabs for
the shared contract, Fish Audio and Google Live.

## Building an agent

`GET /api/agents/builder/questions` returns the question list.
`POST /api/agents/builder/next` takes the answers so far and returns the next
question plus a live prompt preview.
`POST /api/agents/builder/prompt` returns the composed prompt.

The admin can switch to paste mode at any time and edit the prompt directly.

## Creating an agent

`POST /api/agents` accepts the agent fields plus optional `skills` and
`knowledge` arrays, so the whole wizard can be submitted in one request.

```json
{
  "name": "Vei's Support",
  "prompt": "You are…",
  "model": "gemini-3.8-flash",
  "voice": "Aoede",
  "settings": { "reviewEnabled": true },
  "skills": [{ "name": "Order lookup", "instructions": "…" }],
  "knowledge": [{ "name": "Refund policy", "kind": "text", "content": "…" }]
}
```

## Effective prompt

`GET /api/agents/:id/effective-prompt` returns the base prompt with every
enabled skill appended under `## Skills`. The runtime should use this value,
not the raw `prompt` field.

## Analytics and reviews

Events are generic and queryable:

- `conversation.started`
- `conversation.closed`
- `conversion`
- `review.requested`
- `review.submitted`

`GET /api/agents/analytics` returns agents, conversations, closed
conversations, conversions, conversion rate, review count, average rating,
and event counts.

### Review before close

`POST /api/agents/conversations/:id/schedule-close` schedules two timers:

1. a review message at `closesInSeconds - reviewLeadSeconds` (default 10 s
   before close)
2. the conversation close at `closesInSeconds`

```json
{
  "session": "calltest",
  "chatId": "233500000000@c.us",
  "closesInSeconds": 60,
  "reviewLeadSeconds": 10,
  "message": "How would you rate this chat? Reply 1–5."
}
```

Review collection is enabled per agent (`settings.reviewEnabled`) and can be
overridden per conversation (`reviewEnabled`). A conversation with reviews
disabled still closes on schedule, but no review message is sent.

## Replying on WhatsApp

A chat-bound agent answers inbound messages on one or more sessions. The binding lives in
`settings.chat`:

```json
{ "chat": { "enabled": true, "sessions": ["personal", "support"] } }
```

Old agents with a single `session` value are still read. A session can belong to only one agent:
the dashboard's session picker blocks a second claim with an inline warning instead of letting two
agents answer the same number.

## Human handoff

When a customer asks for a person, the runtime can find or create a WhatsApp group containing the
customer and the admins, then pause the agent on that chat. Settings live in `settings.handoff`:

```json
{
  "handoff": {
    "enabled": true,
    "session": "calltest",
    "admins": ["233500000000"],
    "groupName": "Support handoff",
    "createIfMissing": true
  }
}
```

Leave `groupName` empty for the deterministic default. A human reply in the chat also pauses the
agent; both paths use `BUNWA_CHAT_HAND_BACK_MINUTES` (default 30). Re-run the lookup with
`POST /api/agents/:id/handoff/group`, which stores the resolved `groupId`.

## Skill imports

`POST /api/agents/skills/parse` accepts multipart `.md` or `.zip` uploads and returns parsed skills
for the wizard without saving them. A zip may contain flat `.md` files or one `<skill>/SKILL.md` per
skill; `__MACOSX` and dotfile segments are ignored. The zip central directory is preflighted before
inflating (entry count, uncompressed size and compression-ratio guards).

## Admin UI

`/agents` in the BunWa dashboard:

- lists agents with status and analytics
- creates an agent through a five-step wizard
- lets the admin build the prompt with questions or paste one
- adds skills and knowledge before creation, including `.md`/`.zip` skill imports
- opens an agent to edit the prompt, manage skills/knowledge, choose the reply sessions and
  inspect analytics

The page is admin-only; BunWa's existing dashboard shell and visual language
are preserved.
