export interface SessionConfig extends Record<string, unknown> {
  engine?: string
}

export interface Session {
  name: string
  status: "STOPPED" | "STARTING" | "WORKING" | "SCAN_QR_CODE" | "FAILED"
  config: SessionConfig
  me?: { id: string; pushName?: string; isBusiness?: boolean; isEnterprise?: boolean }
  presence?: unknown
  timestamps?: { activity: number }
}

/** A uploaded file as the BunWa REST API expects it (base64 data). */
export interface UploadFile {
  mimetype: string
  filename: string
  data: string
}

/** A Chatwoot-style app record returned by GET /api/apps. */
export interface AppRecord extends Record<string, unknown> {
  id: string
  app: string
  session?: string
  enabled: boolean
  config?: Record<string, unknown>
}

export interface Worker {
  name: string
  apiUrl: string
  engine: string
  version: string
  tier: string
  uptime: string
  sessions: number
  connected: boolean
}

export interface ServerVersion {
  version: string
  engine: string
  tier: string
}

/* ── Analytics (GET /api/dashboard/analytics, /api/dashboard/errors) ── */

export interface AnalyticsData {
  generatedAt: string
  range: { key: DashboardRange; from: string; to: string; bucketMs: number }
  session: string | null
  sessions: Array<{
    name: string
    status: string
    engine: string
    /** Sending-limit usage now; a cap of 0 means no limit. Null when the policy is unavailable. */
    limits: {
      enabled: boolean
      minute: { used: number; cap: number }
      hour: { used: number; cap: number }
      day: { used: number; cap: number }
      newChats: { used: number; cap: number }
    } | null
  }>
  totals: DashboardCounts
  perSession: Array<DashboardCounts & { session: string }>
  series: {
    bucketStart: number[]
    sent: number[]
    /** Includes refused. */
    failed: number[]
    refused: number[]
    webhookDelivered: number[]
    webhookFailed: number[]
  }
  failureReasons: Array<{ reason: string; count: number; lastAt: string; session: string | null; example: string | null }>
  webhooks: { failing: Array<{ session: string | null; url: string | null; count: number; lastAt: string; lastError: string | null }> }
  features: Array<{ feature: string; channel: "api" | "mcp"; sent: number; failed: number; refused: number }>
  byHour: { sent: number[]; failed: number[] }
  stability: Array<{ session: string; connected: number; disconnected: number; qr: number; stopped: number; errors: number }>
  mcp: { calls: number; failed: number; tools: Array<{ tool: string; calls: number; failed: number }> }
  auth: { failed: number }
}

export interface CalendarMonth {
  /** YYYY-MM */
  month: string
  days: Array<{ date: string; sent: number; failed: number }>
}

export type ErrorKind = "send" | "refused" | "webhook" | "mcp" | "session" | "auth"

export interface ErrorReport {
  total: number
  byKind: Record<ErrorKind, number>
  rows: Array<{
    id: string
    at: string
    kind: ErrorKind
    action: string
    severity: string
    session: string | null
    errorMessage: string | null
    statusCode: number | null
    path: string | null
    metadata: Record<string, unknown> | null
  }>
}

/* ── Ops dashboard summary (GET /api/dashboard/summary) ─────────────── */

export type DashboardRange = "1h" | "24h" | "7d" | "30d"

export interface SessionResourceUsage {
  name: string
  engine: string
  status: string
  processes: number
  rssBytes: number
  cpuPercent: number
  diskBytes: number
  inProcess: boolean
}

export interface ResourceSnapshot {
  generatedAt: string
  process: {
    pid: number
    uptimeSeconds: number
    rssBytes: number
    heapUsedBytes: number
    heapTotalBytes: number
    cpuPercent: number
  }
  system: {
    cpuCount: number
    load: { one: number; five: number; fifteen: number }
    memory: { totalBytes: number; usedBytes: number; availableBytes: number }
    swap: { totalBytes: number; usedBytes: number }
    disk: { path: string; totalBytes: number; usedBytes: number; availableBytes: number } | null
  }
  sessions: SessionResourceUsage[]
}

export interface DashboardCounts {
  sent: number
  failed: number
  /** Sends the sending policy refused; already included in `failed`. */
  refused: number
  webhookDelivered: number
  webhookFailed: number
}

export interface LimitGauge {
  label: string
  used: number
  cap: number
  ratio: number
}

export interface DashboardSession {
  name: string
  engine: string
  status: Session["status"]
  statusSince: string | null
  lastActivityAt: string | null
  account: { id: string; pushName?: string } | null
  autoStart: boolean
  counts: DashboardCounts
  limits: {
    enabled: boolean
    nearest: LimitGauge | null
    day: LimitGauge
    newChats: LimitGauge
    warmup: { ageDays: number; warmupDays: number; factor: number; done: boolean }
    quietHoursUntil: string | null
  } | null
}

export interface AttentionItem {
  id: string
  severity: "error" | "warning"
  kind: "session" | "limit" | "webhook" | "sends"
  session: string | null
  title: string
  detail: string
  action: "qr" | "start" | "restart" | "limits" | "webhooks" | "logs"
}

export interface DashboardSummary {
  generatedAt: string
  range: { key: DashboardRange; from: string; to: string; bucketMs: number }
  server: {
    version: string
    tier: string
    engine: string
    uptimeSeconds: number
    workers: number
    store: { driver: "sqlite" | "postgres"; ok: boolean; error?: string; checkedAt: string }
  }
  sessions: DashboardSession[]
  attention: AttentionItem[]
  totals: DashboardCounts
  series: {
    bucketStart: number[]
    sent: number[]
    failed: number[]
    webhookDelivered: number[]
    webhookFailed: number[]
  }
  failureReasons: Array<{ reason: string; count: number; lastAt: string; session: string | null; example: string | null }>
  webhooks: {
    delivered: number
    failed: number
    failing: Array<{ session: string | null; url: string | null; count: number; lastAt: string; lastError: string | null }>
  }
}

export interface AuditEntry {
  id: string
  action: string
  severity: "info" | "warn" | "error" | string
  sessionName?: string
  apiKeyName?: string
  ipAddress?: string
  statusCode?: number
  errorMessage?: string
  createdAt: string
}

export interface QRCodeResponse {
  qr?: { raw: string }
}

export interface ScreenshotResponse {
  screenshot?: string
}

export interface ChatOverview {
  id: string
  name: string
  picture?: string
  unreadCount?: number
  /** WhatsApp username of the chat, when the overview carries one */
  username?: string
  lastMessage?: {
    id: string
    timestamp: number
    from: string
    fromMe: boolean
    body: string
  }
}

export interface Message {
  id: string
  timestamp: number
  from: string
  fromMe: boolean
  to: string
  body: string
  hasMedia: boolean
  ack: number
  ackName: string
  replyTo?: string | null
  reactions?: { key?: { id?: string; fromMe?: boolean; remoteJid?: string }; text?: string; senderTimestampMs?: number }[]
  /** Structured selection from an interactive reply (button tap, list row or flow) */
  interactive?: {
    type: "button" | "list" | "flow"
    selectedId: string | null
    selectedText: string | null
    repliedToMessageId: string | null
  } | null
  /** WhatsApp username of the sender, when the message carried one */
  username?: string | null
}

export interface Contact {
  id: string
  name?: string
  notify?: string
  verifiedName?: string
  imgUrl?: string | null
  status?: string
  /** WhatsApp username, when the contact record carries one */
  username?: string
}

export interface Group {
  id: string
  subject: string
  owner?: string
  creation?: number
  participants: GroupParticipant[]
  desc?: string
}

export interface GroupParticipant {
  id: string
  admin?: 'admin' | 'superadmin' | null
}

export interface Channel {
  id: string
  name: string
  description?: string
  subscribersCount?: number
  verified?: boolean
}

export interface Label {
  id: string
  name: string
  color?: number
  count?: number
}

export interface Presence {
  id: string
  presences: Record<string, { lastKnownPresence: string }>
}

export interface WebhookFilterCondition {
  field: string
  operator: string
  value: string | string[] | boolean
  caseSensitive?: boolean
}

export interface Webhook {
  id: string
  enabled?: boolean
  method?: string
  url: string
  events: string[]
  hmac?: { key?: string }
  retries?: { attempts?: number; delaySeconds?: number; policy?: string }
  customHeaders?: { name: string; value: string }[]
  filters?: { conditions?: WebhookFilterCondition[] }
}

export interface RestApiKey {
  id: string
  session: string
  name: string
  prefix: string
  actions: string[]
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
  canReveal?: boolean
}

const API_BASE = window.location.origin

function getDashboardAuth(): string | null {
  return localStorage.getItem("bunwa_dashboard_auth") ?? localStorage.getItem("waha_dashboard_auth")
}

/**
 * Auth headers for every API call.
 *
 * The console signs in with the dashboard credentials, which the server accepts
 * as admin-equivalent. A real API key can be supplied through localStorage
 * (`bunwa-api-key`) for deployments that require one.
 *
 * We deliberately never send a placeholder key: a wrong `x-api-key` is rejected
 * before Basic auth is considered, so a hardcoded fallback breaks every request
 * on a server that has a real BUNWA_API_KEY set.
 */
export function getApiAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {}
  const dashboardAuth = getDashboardAuth()
  if (dashboardAuth) {
    headers["Authorization"] = `Basic ${dashboardAuth}`
  }
  // bunwa-api-key is canonical; the waha-api-key spelling stays readable
  // so existing operator setups keep working after the rename.
  const apiKey = localStorage.getItem("bunwa-api-key") ?? localStorage.getItem("waha-api-key")
  if (apiKey) {
    headers["x-api-key"] = apiKey
  }
  return headers
}

/** Error from the API that preserves status + Retry-After for policy-blocked sends. */
export class ApiError extends Error {
  readonly status: number
  readonly retryAfterSeconds?: number

  constructor(message: string, status: number, retryAfterSeconds?: number) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...getApiAuthHeaders() }

  const res = await fetch(`${API_BASE}${path}`, {
    headers: { ...headers, ...options?.headers },
    ...options,
  })
  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: "Request failed" }))
    const header = Number(res.headers.get("Retry-After"))
    const retryAfterSeconds = typeof error.retryAfterSeconds === "number"
      ? error.retryAfterSeconds
      : Number.isFinite(header) && header > 0 ? header : undefined
    throw new ApiError(error.message || `HTTP ${res.status}`, res.status, retryAfterSeconds)
  }
  return res.json()
}

/** Fetch an image (blob) through the authenticated API, return an object URL */
export async function fetchImageBlobUrl(imageUrl: string): Promise<string | null> {
  if (!imageUrl) return null
  const url = imageUrl.startsWith("http") ? imageUrl : `${API_BASE}${imageUrl}`
  try {
    const res = await fetch(url, { headers: getApiAuthHeaders() })
    if (!res.ok) return null
    const blob = await res.blob()
    return URL.createObjectURL(blob)
  } catch {
    return null
  }
}

export interface SendingPolicyOverrides {
  maxPerMinute?: number
  maxPerHour?: number
  maxPerDay?: number
  newChatsPerDay?: number
  reachoutMinIntervalSeconds?: number
  warmupDays?: number
  warmupFloorPercent?: number
  /** 'HH:MM-HH:MM' local quiet window; '' disables quiet hours */
  quietHours?: string
  enabled?: boolean
}

export interface SendingPolicyUsage {
  counts: { lastMinute: number; lastHour: number; lastDay: number; newChatsLastDay: number }
  effective: {
    maxPerMinute: number
    maxPerHour: number
    maxPerDay: number
    newChatsPerDay: number
    reachoutMinIntervalSeconds: number
    warmupDays: number
    warmupFloorPercent: number
    quietHours: string
    enabled: boolean
  }
  warmup: { firstSeenAt: string | null; ageDays: number; factor: number }
  nextAllowedAt: {
    minuteCap: string | null
    hourCap: string | null
    dayCap: string | null
    newChatsPerDay: string | null
    reachout: string | null
    quietHours: string | null
  }
}

export interface HistorySyncStatus {
  state: "idle" | "syncing" | "complete" | "unsupported"
  progress: number | null
  messages: number
  chats: number
  completedAt: string | null
}

export interface SendingPolicyState {
  session: string
  bypassed: boolean
  overrides: SendingPolicyOverrides
  usage: SendingPolicyUsage
}

export const api = {
  // ==================== SESSIONS ====================
  getVersion: () => request<ServerVersion>("/api/version"),
  getSessions: () => request<Session[]>("/api/sessions"),
  getSession: (name: string) => request<Session>(`/api/sessions/${name}`),
  createSession: (name: string) =>
    request<Session>("/api/sessions", { method: "POST", body: JSON.stringify({ name }) }),
  createSessionWithConfig: (name: string, config?: Record<string, unknown>) =>
    request<Session>("/api/sessions", { method: "POST", body: JSON.stringify({ name, ...(config ? { config } : {}) }) }),
  startSession: (name: string) =>
    request<Session>(`/api/sessions/${name}/start`, { method: "POST" }),
  stopSession: (name: string) =>
    request<Session>(`/api/sessions/${name}/stop`, { method: "POST" }),
  restartSession: (name: string) =>
    request<Session>(`/api/sessions/${name}/restart`, { method: "POST" }),
  logoutSession: (name: string) =>
    request<Session>(`/api/sessions/${name}/logout`, { method: "POST" }),
  deleteSession: (name: string) =>
    request<void>(`/api/sessions/${name}`, { method: "DELETE" }),
  updateSession: (name: string, config: Record<string, unknown>) =>
    request<Session>(`/api/sessions/${name}`, { method: "PUT", body: JSON.stringify({ config }) }),
  getQRCode: (name: string) => request<QRCodeResponse>(`/api/${name}/auth/qr`),
  getHistorySync: (name: string) => request<HistorySyncStatus>(`/api/${name}/sync`),
  requestPairingCode: (session: string, phoneNumber: string) =>
    request<{ code?: string }>(`/api/${session}/auth/request-code`, {
      method: "POST",
      body: JSON.stringify({ phoneNumber }),
    }),
  getScreenshot: (name: string) => request<ScreenshotResponse>(`/api/${name}/screenshot`),
  getWorkers: () => request<Worker[]>("/api/workers"),
  getDashboardSummary: (range: DashboardRange, session?: string) => {
    const q = new URLSearchParams({ range })
    if (session) q.set("session", session)
    return request<DashboardSummary>(`/api/dashboard/summary?${q.toString()}`)
  },
  getDashboardResources: () => request<ResourceSnapshot>("/api/dashboard/resources"),
  getAnalytics: (range: DashboardRange, session?: string) => {
    const q = new URLSearchParams({ range })
    if (session) q.set("session", session)
    return request<AnalyticsData>(`/api/dashboard/analytics?${q.toString()}`)
  },
  getCalendar: (month: string, session?: string) => {
    const q = new URLSearchParams({ month })
    if (session) q.set("session", session)
    return request<CalendarMonth>(`/api/dashboard/calendar?${q.toString()}`)
  },
  getErrorReport: (params: { range: DashboardRange; session?: string; kind?: ErrorKind; q?: string; limit?: number; offset?: number }) => {
    const q = new URLSearchParams({ range: params.range })
    if (params.session) q.set("session", params.session)
    if (params.kind) q.set("kind", params.kind)
    if (params.q) q.set("q", params.q)
    if (params.limit !== undefined) q.set("limit", String(params.limit))
    if (params.offset !== undefined) q.set("offset", String(params.offset))
    return request<ErrorReport>(`/api/dashboard/errors?${q.toString()}`)
  },
  getAudit: (params?: { limit?: number; offset?: number; severity?: string }) => {
    const q = new URLSearchParams()
    q.set("limit", String(params?.limit ?? 200))
    if (params?.offset) q.set("offset", String(params.offset))
    if (params?.severity && params.severity !== "all") q.set("severity", params.severity)
    return request<AuditEntry[]>(`/api/audit?${q}`)
  },

  // ==================== CHATS ====================
  getChats: (session: string, limit = 50, offset = 0) =>
    request<ChatOverview[]>(`/api/${session}/chats?limit=${limit}&offset=${offset}`),
  getChatsOverview: (session: string, limit = 50, offset = 0) =>
    request<ChatOverview[]>(`/api/${session}/chats/overview?limit=${limit}&offset=${offset}`),
  getMessages: (session: string, chatId: string, limit = 50, offset = 0) =>
    request<Message[]>(`/api/${session}/chats/${encodeURIComponent(chatId)}/messages?limit=${limit}&offset=${offset}&downloadMedia=false`),
  deleteChat: (session: string, chatId: string) =>
    request<void>(`/api/${session}/chats/${encodeURIComponent(chatId)}`, { method: "DELETE" }),
  readChatMessages: (session: string, chatId: string) =>
    request<unknown>(`/api/${session}/chats/${encodeURIComponent(chatId)}/read`, { method: "POST" }),
  getContactPicture: (session: string, contactId: string) =>
    request<{ profilePictureURL?: string }>(`/api/contacts/profile-picture?session=${encodeURIComponent(session)}&contactId=${encodeURIComponent(contactId)}`, { method: "GET" }),
  /** Same-origin proxy: WhatsApp CDN URLs do not send CORS headers. */
  getContactPictureImageUrl: (session: string, contactId: string) =>
    `${API_BASE}/api/contacts/profile-picture/image?session=${encodeURIComponent(session)}&contactId=${encodeURIComponent(contactId)}`,
  editMessage: (session: string, chatId: string, messageId: string, text: string) =>
    request<unknown>(`/api/${session}/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`, {
      method: "PUT",
      body: JSON.stringify({ text }),
    }),
  deleteMessage: (session: string, chatId: string, messageId: string) =>
    request<void>(`/api/${session}/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`, {
      method: "DELETE",
    }),
  pinMessage: (session: string, chatId: string, messageId: string) =>
    request<unknown>(`/api/${session}/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/pin`, {
      method: "POST",
    }),
  unpinMessage: (session: string, chatId: string, messageId: string) =>
    request<unknown>(`/api/${session}/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/unpin`, {
      method: "POST",
    }),
  archiveChat: (session: string, chatId: string) =>
    request<unknown>(`/api/${session}/chats/${encodeURIComponent(chatId)}/archive`, { method: "POST" }),
  unarchiveChat: (session: string, chatId: string) =>
    request<unknown>(`/api/${session}/chats/${encodeURIComponent(chatId)}/unarchive`, { method: "POST" }),
  unreadChat: (session: string, chatId: string) =>
    request<unknown>(`/api/${session}/chats/${encodeURIComponent(chatId)}/unread`, { method: "POST" }),

  // ==================== CHATTING ====================
  sendText: (session: string, chatId: string, text: string, replyTo?: string) =>
    request<unknown>("/api/sendText", {
      method: "POST",
      body: JSON.stringify({ session, chatId, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
    }),
  sendSeen: (session: string, chatId: string) =>
    request<unknown>("/api/sendSeen", {
      method: "POST",
      body: JSON.stringify({ session, chatId }),
    }),
  sendImage: (session: string, chatId: string, file: string | { mimetype: string; filename: string; data: string }, caption?: string) =>
    request<unknown>("/api/sendImage", {
      method: "POST",
      body: JSON.stringify({ session, chatId, file, caption }),
    }),
  sendFile: (session: string, chatId: string, file: string | { mimetype: string; filename: string; data: string }, caption?: string) =>
    request<unknown>("/api/sendFile", {
      method: "POST",
      body: JSON.stringify({ session, chatId, file, caption }),
    }),
  sendVoice: (session: string, chatId: string, file: string | { mimetype: string; filename: string; data: string }) =>
    request<unknown>("/api/sendVoice", {
      method: "POST",
      body: JSON.stringify({ session, chatId, file }),
    }),
  sendVideo: (session: string, chatId: string, file: string | { mimetype: string; filename: string; data: string }, caption?: string, replyTo?: string) =>
    request<unknown>("/api/sendVideo", {
      method: "POST",
      body: JSON.stringify({ session, chatId, file, caption, ...(replyTo ? { reply_to: replyTo } : {}) }),
    }),
  sendLocation: (session: string, chatId: string, latitude: number, longitude: number, title?: string) =>
    request<unknown>("/api/sendLocation", {
      method: "POST",
      body: JSON.stringify({ session, chatId, latitude, longitude, title }),
    }),
  sendPoll: (session: string, chatId: string, poll: Record<string, unknown>) =>
    request<unknown>("/api/sendPoll", {
      method: "POST",
      body: JSON.stringify({ session, chatId, poll }),
    }),
  sendButtons: (session: string, chatId: string, body: string, buttons: { id: string; text: string }[]) =>
    request<unknown>("/api/sendButtons", {
      method: "POST",
      body: JSON.stringify({
        session,
        chatId,
        body,
        buttons: buttons.map((b) => ({ type: "reply", id: b.id, text: b.text })),
      }),
    }),
  sendContactVcard: (session: string, chatId: string, contacts: Array<Record<string, unknown>>) =>
    request<unknown>("/api/sendContactVcard", {
      method: "POST",
      body: JSON.stringify({ session, chatId, contacts }),
    }),
  sendLinkPreview: (session: string, chatId: string, url: string, title?: string) =>
    request<unknown>("/api/sendLinkPreview", {
      method: "POST",
      body: JSON.stringify({ session, chatId, url, title }),
    }),
  startTyping: (session: string, chatId: string) =>
    request<void>("/api/startTyping", {
      method: "POST",
      body: JSON.stringify({ session, chatId }),
    }),
  stopTyping: (session: string, chatId: string) =>
    request<void>("/api/stopTyping", {
      method: "POST",
      body: JSON.stringify({ session, chatId }),
    }),
  setReaction: (session: string, chatId: string, messageId: string, reaction: string) =>
    request<unknown>("/api/reaction", {
      method: "PUT",
      body: JSON.stringify({ session, chatId, messageId, reaction }),
    }),
  setStar: (session: string, chatId: string, messageId: string, star: boolean) =>
    request<unknown>("/api/star", {
      method: "PUT",
      body: JSON.stringify({ session, chatId, messageId, star }),
    }),
  forwardMessage: (session: string, chatId: string, messageId: string) =>
    request<unknown>("/api/forwardMessage", {
      method: "POST",
      body: JSON.stringify({ session, chatId, messageId }),
    }),
  reply: (session: string, chatId: string, text: string, replyTo: string) =>
    request<unknown>("/api/reply", {
      method: "POST",
      body: JSON.stringify({ session, chatId, text, reply_to: replyTo }),
    }),
  checkNumberStatus: (session: string, phone: string) =>
    request<{
      exists: boolean | null
      status?: "resolved" | "not_resolvable" | "could_not_check"
      reason?: string
      isBusiness: boolean
      canReceiveMessage: boolean
      number: string
      username?: string
      usernameState?: string | null
      lid?: string | null
      pushName?: string | null
    }>(
      `/api/checkNumberStatus?session=${encodeURIComponent(session)}&phone=${encodeURIComponent(phone)}`,
    ),

  // ==================== CONTACTS ====================
  getContacts: (session: string, limit = 50, offset = 0) =>
    request<Contact[]>(`/api/contacts/all?session=${session}&limit=${limit}&offset=${offset}`),
  getContact: (session: string, contactId: string) =>
    request<Contact>(`/api/contacts?session=${session}&contactId=${contactId}`),
  blockContact: (session: string, contactId: string) =>
    request<unknown>("/api/contacts/block", {
      method: "POST",
      body: JSON.stringify({ session, contactId }),
    }),
  unblockContact: (session: string, contactId: string) =>
    request<unknown>("/api/contacts/unblock", {
      method: "POST",
      body: JSON.stringify({ session, contactId }),
    }),

  // ==================== GROUPS ====================
  getGroups: (session: string) =>
    request<Group[]>(`/api/${session}/groups`),
  createGroup: (session: string, name: string, participants: string[]) =>
    request<Group>("/api/" + session + "/groups", {
      method: "POST",
      body: JSON.stringify({ name, participants }),
    }),
  leaveGroup: (session: string, id: string) =>
    request<unknown>(`/api/${session}/groups/${id}/leave`, { method: "POST" }),
  getGroupParticipants: (session: string, id: string) =>
    request<GroupParticipant[]>(`/api/${session}/groups/${id}/participants`),
  addParticipants: (session: string, id: string, participants: string[]) =>
    request<unknown>(`/api/${session}/groups/${id}/participants/add`, {
      method: "POST",
      body: JSON.stringify({ participants }),
    }),
  removeParticipants: (session: string, id: string, participants: string[]) =>
    request<unknown>(`/api/${session}/groups/${id}/participants/remove`, {
      method: "POST",
      body: JSON.stringify({ participants }),
    }),
  setGroupDescription: (session: string, id: string, description: string) =>
    request<unknown>(`/api/${session}/groups/${id}/description`, {
      method: "PUT",
      body: JSON.stringify({ description }),
    }),
  setGroupSubject: (session: string, id: string, subject: string) =>
    request<unknown>(`/api/${session}/groups/${id}/subject`, {
      method: "PUT",
      body: JSON.stringify({ subject }),
    }),
  getInviteCode: (session: string, id: string) =>
    request<{ inviteCode: string }>(`/api/${session}/groups/${id}/invite-code`),

  // ==================== CHANNELS ====================
  getChannels: (session: string) =>
    request<Channel[]>(`/api/${session}/channels`),
  getChannel: (session: string, id: string) =>
    request<Channel>(`/api/${session}/channels/${id}`),
  followChannel: (session: string, id: string) =>
    request<unknown>(`/api/${session}/channels/${id}/follow`, { method: "POST" }),
  unfollowChannel: (session: string, id: string) =>
    request<unknown>(`/api/${session}/channels/${id}/unfollow`, { method: "POST" }),
  muteChannel: (session: string, id: string) =>
    request<unknown>(`/api/${session}/channels/${id}/mute`, { method: "POST" }),
  unmuteChannel: (session: string, id: string) =>
    request<unknown>(`/api/${session}/channels/${id}/unmute`, { method: "POST" }),

  // ==================== LABELS ====================
  getLabels: (session: string) =>
    request<Label[]>(`/api/${session}/labels`),
  putLabelsToChat: (session: string, chatId: string, labels: string[]) =>
    request<unknown>(`/api/${session}/labels/chats/${encodeURIComponent(chatId)}`, {
      method: "PUT",
      body: JSON.stringify({ labels }),
    }),
  getChatsByLabelId: (session: string, labelId: string) =>
    request<ChatOverview[]>(`/api/${session}/labels/${labelId}/chats`),

  // ==================== PROFILE ====================
  getProfile: (session: string) =>
    request<unknown>(`/api/${session}/profile`),
  setProfileName: (session: string, name: string) =>
    request<unknown>(`/api/${session}/profile/name`, {
      method: "PUT",
      body: JSON.stringify({ name }),
    }),
  setProfileStatus: (session: string, status: string) =>
    request<unknown>(`/api/${session}/profile/status`, {
      method: "PUT",
      body: JSON.stringify({ status }),
    }),

  // ==================== PRESENCE ====================
  setPresence: (session: string, presence: string, chatId?: string) =>
    request<unknown>(`/api/${session}/presence`, {
      method: "POST",
      body: JSON.stringify({ presence, chatId }),
    }),
  getPresences: (session: string) =>
    request<Presence[]>(`/api/${session}/presence`),
  /** Current presence for one chat (the chat id is usually the contact jid). */
  getPresence: (session: string, chatId: string) =>
    request<Presence>(`/api/${session}/presence/${encodeURIComponent(chatId)}`),
  /** Ask the engine to stream presence updates for this chat (typing/online). */
  subscribePresence: (session: string, chatId: string) =>
    request<{ result: boolean }>(`/api/${session}/presence/${encodeURIComponent(chatId)}/subscribe`, {
      method: "POST",
    }),

  // ==================== STATUS ====================
  postTextStatus: (session: string, text: string) =>
    request<unknown>(`/api/${session}/status/text`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  postImageStatus: (session: string, file: UploadFile, caption?: string) =>
    request<unknown>(`/api/${session}/status/image`, {
      method: "POST",
      body: JSON.stringify({ file, caption }),
    }),
  postVideoStatus: (session: string, file: UploadFile, caption?: string) =>
    request<unknown>(`/api/${session}/status/video`, {
      method: "POST",
      body: JSON.stringify({ file, caption }),
    }),
  postVoiceStatus: (session: string, file: UploadFile) =>
    request<unknown>(`/api/${session}/status/voice`, {
      method: "POST",
      body: JSON.stringify({ file }),
    }),
  deleteStatus: (session: string, messageId: string) =>
    request<unknown>(`/api/${session}/status/delete`, {
      method: "POST",
      body: JSON.stringify({ messageId }),
    }),

  // ==================== APPS ====================
  getApps: () => request<AppRecord[]>("/api/apps"),
  getApp: (id: string) => request<AppRecord>(`/api/apps/${id}`),
  createApp: (config: Record<string, unknown>) =>
    request<AppRecord>("/api/apps", { method: "POST", body: JSON.stringify(config) }),
  updateApp: (id: string, config: Record<string, unknown>) =>
    request<AppRecord>(`/api/apps/${id}`, { method: "PUT", body: JSON.stringify(config) }),
  deleteApp: (id: string) =>
    request<void>(`/api/apps/${id}`, { method: "DELETE" }),

  // ==================== LIDs ====================
  /** Resolve a LID to phone number */
  getLidPhoneNumber: (session: string, lid: string) =>
    request<string | null>(`/api/${session}/lids/${encodeURIComponent(lid)}`),
  /** Get all LID mappings */
  getLids: (session: string, limit = 200, offset = 0) =>
    request<unknown[]>(`/api/${session}/lids?limit=${limit}&offset=${offset}`),

  // ==================== INFRASTRUCTURE ====================
  getInfraConfig: () =>
    request<Record<string, unknown>>(`/api/infra/config`),
  saveInfraConfig: (config: object) =>
    request<unknown>(`/api/infra/config`, { method: "PUT", body: JSON.stringify(config) }),
  /** Try a PostgreSQL connection with the given settings before saving. */
  testDatabase: (database: Record<string, unknown>) =>
    request<{ ok: boolean; version?: string; message?: string }>(`/api/infra/database/test`, { method: "POST", body: JSON.stringify(database) }),
  restartServer: () =>
    request<unknown>(`/api/infra/restart`, { method: "POST" }),

  // ==================== WEBHOOKS ====================
  getWebhooks: (session: string) =>
    request<Webhook[]>(`/api/sessions/${session}/webhooks`),
  createWebhook: (session: string, config: Record<string, unknown>) =>
    request<Webhook>(`/api/sessions/${session}/webhooks`, { method: "POST", body: JSON.stringify(config) }),
  updateWebhook: (session: string, id: string, config: Record<string, unknown>) =>
    request<Webhook>(`/api/sessions/${session}/webhooks/${id}`, { method: "PUT", body: JSON.stringify(config) }),
  deleteWebhook: (session: string, id: string) =>
    request<void>(`/api/sessions/${session}/webhooks/${id}`, { method: "DELETE" }),
  testWebhook: (session: string, id: string) =>
    request<unknown>(`/api/sessions/${session}/webhooks/${id}/test`, { method: "POST" }),

  // ==================== SENDING POLICY ====================
  /** Anti-ban sending policy for a session: overrides + live usage counters */
  getSendingPolicy: (name: string) =>
    request<SendingPolicyState>(`/api/sessions/${name}/policy`),
  /** Replace the per-session policy overrides (an empty object clears them) */
  setSendingPolicy: (name: string, overrides: SendingPolicyOverrides) =>
    request<{ session: string; overrides: SendingPolicyOverrides; usage: SendingPolicyUsage }>(
      `/api/sessions/${name}/policy`,
      { method: "PUT", body: JSON.stringify(overrides) },
    ),

  // ==================== REST API KEYS ====================
  /** List per-session REST API key metadata (the hash is never returned) */
  getRestApiKeys: (name: string) =>
    request<{ keys: RestApiKey[] }>(`/api/sessions/${name}/api-keys`),
  /** Create a per-session REST API key (plaintext is returned once) */
  createRestApiKey: (name: string, body: { name?: string; actions?: string[] }) =>
    request<RestApiKey & { key: string }>(`/api/sessions/${name}/api-keys`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  /** Reveal a sealed REST API key to an authenticated admin */
  revealRestApiKey: (session: string, id: string) =>
    request<RestApiKey & { key: string }>(`/api/sessions/${session}/api-keys/${id}/reveal`),
  /** Revoke a per-session REST API key */
  revokeRestApiKey: (session: string, id: string) =>
    request<RestApiKey>(`/api/sessions/${session}/api-keys/${id}`, { method: "DELETE" }),
  /** Rotate a per-session REST API key (plaintext is returned once) */
  rotateRestApiKey: (session: string, id: string) =>
    request<RestApiKey & { key: string }>(`/api/sessions/${session}/api-keys/${id}/rotate`, { method: "POST" }),

  // ==================== MCP ====================
  /** Get all registered MCP tools with categories */
  getMcpTools: () => request<{ tools: unknown[]; byCategory: Record<string, unknown[]> }>("/api/mcp/tools"),
  /** Get MCP config for a session */
  getSessionMcp: (name: string) =>
    request<{ enabled: boolean; allowedTools: string[]; deniedTools: string[]; destructiveOps: boolean; hasApiKey?: boolean; canRevealKey?: boolean; apiKeyPrefix?: string | null; apiKeyCreatedAt?: string | null }>(`/api/sessions/${name}/mcp`),
  /** Update MCP config for a session */
  updateSessionMcp: (name: string, config: { enabled?: boolean; allowedTools?: string[]; deniedTools?: string[]; destructiveOps?: boolean }) =>
    request<void>(`/api/sessions/${name}/mcp`, { method: "PUT", body: JSON.stringify(config) }),

  /** Generate a new per-session MCP key (returns plaintext once, stores hash) */
  generateMcpKey: (name: string) =>
    request<{ key: string; prefix: string; createdAt: string; connection: { stdio: { command: string; args: string[]; env: Record<string, string> }; http: { url: string; headers: Record<string, string> } } }>(
      `/api/sessions/${name}/mcp/generate-key`,
      { method: "POST" }
    ),
  /** Reveal the sealed MCP key to an authenticated admin */
  revealMcpKey: (name: string) =>
    request<{ key: string; prefix: string | null; createdAt: string | null }>(`/api/sessions/${name}/mcp/key`),
}
