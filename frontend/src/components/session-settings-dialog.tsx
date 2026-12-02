import { useState, useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { toast } from "sonner"
import { api, type Session, type SendingPolicyOverrides, type SendingPolicyState } from "@/lib/api"
import { errorMessage } from "@/lib/errors"
import { EmptyState, ErrorState, Skeleton } from "@/components/primitives"
import { Plus, Trash2, X, ChevronDown, ChevronRight, Check, MessageCircle, Search, Webhook, RefreshCw, KeyRound, Eye } from "lucide-react"

interface McpTool {
  name: string
  description?: string
  category?: string
  tier?: string
  destructive?: boolean
}

interface McpConnection {
  stdio?: unknown
  http?: unknown
}

interface SessionSettingsConfig extends Record<string, unknown> {
  webhooks?: WebhookConfig[]
  proxy?: { server?: string; username?: string; password?: string }
  noweb?: { store?: { enabled?: boolean; fullSync?: boolean }; markOnline?: boolean }
  engine?: string
  webjs?: { authTimeout?: number }
  client?: { deviceName?: string; browserName?: string }
  ignore?: { status?: boolean; groups?: boolean; channels?: boolean; broadcast?: boolean; dm?: boolean }
  debug?: { mode?: boolean }
  autoStart?: boolean
  metadata?: Record<string, unknown>
  mcp?: { enabled?: boolean; destructiveOps?: boolean; deniedTools?: string[]; allowedTools?: string[]; apiKeyHash?: string }
}

const WEBHOOK_EVENTS = [
  { value: "*", label: "All events" },
  { value: "session.status", label: "Session status" },
  { value: "message", label: "Message" },
  { value: "message.any", label: "Any message" },
  { value: "message.reaction", label: "Message reaction" },
  { value: "message.ack", label: "Message ACK" },
  { value: "message.ack.group", label: "Message ACK group" },
  { value: "message.waiting", label: "Message waiting" },
  { value: "message.revoked", label: "Message revoked" },
  { value: "message.edited", label: "Message edited" },
  { value: "state.change", label: "State change" },
  { value: "group.join", label: "Group join" },
  { value: "group.leave", label: "Group leave" },
  { value: "group.v2.join", label: "Group v2 join" },
  { value: "group.v2.leave", label: "Group v2 leave" },
  { value: "group.v2.update", label: "Group v2 update" },
  { value: "group.v2.participants", label: "Group v2 participants" },
  { value: "presence.update", label: "Presence update" },
  { value: "poll.vote", label: "Poll vote" },
  { value: "poll.vote.failed", label: "Poll vote failed" },
  { value: "chat.archive", label: "Chat archive" },
  { value: "call.received", label: "Call received" },
  { value: "call.accepted", label: "Call accepted" },
  { value: "call.rejected", label: "Call rejected" },
  { value: "label.upsert", label: "Label upsert" },
  { value: "label.deleted", label: "Label deleted" },
  { value: "label.chat.added", label: "Label chat added" },
  { value: "label.chat.deleted", label: "Label chat deleted" },
  { value: "event.response", label: "Event response" },
  { value: "event.response.failed", label: "Event response failed" },
  { value: "engine.event", label: "Engine event" },
]

/** A non-negative whole number from a number input; blank means "use the default". 0 stays 0. */
function wholeOrUndefined(value: string): number | undefined {
  if (value.trim() === "") return undefined
  const n = parseInt(value, 10)
  return Number.isFinite(n) && n >= 0 ? n : undefined
}

const RETRY_POLICIES = [
  { value: "linear", label: "Linear" },
  { value: "exponential", label: "Exponential" },
  { value: "constant", label: "Constant" },
]

const DEVICE_NAMES = [
  { value: "Ubuntu", label: "Ubuntu" },
  { value: "Mac OS", label: "Mac OS" },
  { value: "Windows", label: "Windows" },
  { value: "Linux", label: "Linux" },
]

const BROWSER_NAMES = [
  { value: "Chrome", label: "Chrome" },
  { value: "Firefox", label: "Firefox" },
  { value: "Safari", label: "Safari" },
  { value: "Edge", label: "Edge" },
]

const REST_KEY_ACTION_OPTIONS = [
  { value: "read", label: "Read" },
  { value: "list", label: "List" },
  { value: "retrieve", label: "Retrieve" },
  { value: "send", label: "Send" },
  { value: "create", label: "Create" },
  { value: "setting", label: "Settings" },
  { value: "delete", label: "Delete" },
  { value: "control", label: "Control" },
  { value: "app", label: "Apps" },
  { value: "manage", label: "Manage" },
]

// Limits apply exactly as typed: 1 means 1, 2 means 2, 0 means no limit.
const POLICY_NUMBER_FIELDS = [
  { key: "maxPerMinute", label: "Per minute", hint: "0 = no limit" },
  { key: "maxPerHour", label: "Per hour", hint: "0 = no limit" },
  { key: "maxPerDay", label: "Per 24 hours", hint: "0 = no limit" },
  { key: "newChatsPerDay", label: "New chats per day", hint: "0 = no limit" },
  { key: "reachoutMinIntervalSeconds", label: "Cold-outreach gap (seconds)", hint: "0 = no gap" },
  { key: "warmupDays", label: "Warm-up length (days)", hint: "0 = off, limits apply as set" },
  { key: "warmupFloorPercent", label: "Warm-up floor (%)", hint: "only while warm-up is on" },
] as const

/** A cap as shown to people: 0 is "no limit". */
function capLabel(cap: number): string {
  return cap > 0 ? String(cap) : "no limit"
}

function formatDuration(ms: number): string {
  if (ms <= 0) return "now"
  const seconds = Math.ceil(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

/** Human summary of every constraint currently blocking sends, or null. */
function policyBlockLine(usage: SendingPolicyState["usage"]): string | null {
  const next = (iso: string | null) =>
    iso ? `in ${formatDuration(new Date(iso).getTime() - Date.now())}` : null
  const parts: string[] = []
  const { nextAllowedAt } = usage
  if (nextAllowedAt.minuteCap) parts.push(`minute cap lifts ${next(nextAllowedAt.minuteCap)}`)
  if (nextAllowedAt.hourCap) parts.push(`hour cap lifts ${next(nextAllowedAt.hourCap)}`)
  if (nextAllowedAt.dayCap) parts.push(`daily cap lifts ${next(nextAllowedAt.dayCap)}`)
  if (nextAllowedAt.newChatsPerDay) parts.push(`new-chat quota resets ${next(nextAllowedAt.newChatsPerDay)}`)
  if (nextAllowedAt.reachout) parts.push(`cold-outreach timelock ends ${next(nextAllowedAt.reachout)}`)
  if (nextAllowedAt.quietHours) parts.push(`quiet hours end ${next(nextAllowedAt.quietHours)}`)
  return parts.length ? parts.join(" · ") : null
}

interface WebhookFilterCondition {
  field: string
  operator: string
  value: string | string[] | boolean
  caseSensitive?: boolean
}

interface WebhookConfig {
  id?: string
  enabled?: boolean
  method?: string
  url: string
  events: string[]
  hmac?: { key?: string }
  retries?: { attempts?: number; delaySeconds?: number; policy?: string }
  customHeaders?: { name: string; value: string }[]
  filters?: { conditions?: WebhookFilterCondition[] }
}

export type SessionSettingsTab = "webhooks" | "proxy" | "engine" | "ignore" | "sending" | "advanced" | "integrations" | "access"

interface SessionSettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  session: Session | null
  onSaved: () => void
  /** Tab to show when the dialog opens (default: webhooks). */
  initialTab?: SessionSettingsTab
}

function MultiSelect({
  value,
  onChange,
  options,
  placeholder,
}: {
  value: string[]
  onChange: (value: string[]) => void
  options: { value: string; label: string }[]
  placeholder: string
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", handler)
    return () => document.removeEventListener("mousedown", handler)
  }, [])

  const toggle = (opt: string) => {
    if (opt === "*") {
      onChange(value.length === options.length ? [] : options.map(o => o.value))
      return
    }
    onChange(value.includes(opt) ? value.filter(v => v !== opt) : [...value, opt])
  }

  const labels = value.map(v => options.find(o => o.value === v)?.label || v).slice(0, 4)
  const extra = value.length - 4

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="flex h-9 w-full items-center justify-between rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="truncate">{value.length === 0 ? placeholder : `${labels.join(", ")}${extra > 0 ? ` +${extra}` : ""}`}</span>
        <ChevronDown className="ml-2 size-4 shrink-0 opacity-50" strokeWidth={1.75} />
      </button>
      {open && (
        <div role="listbox" aria-multiselectable="true" className="absolute z-50 mt-1 w-full rounded-lg border bg-popover p-1 text-popover-foreground shadow-md">
          <ScrollArea className="h-56">
            {options.map(opt => {
              const selected = value.includes(opt.value)
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => toggle(opt.value)}
                  className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="mr-2 flex size-4 items-center justify-center rounded-sm border border-primary">
                    {selected && <Check className="size-3" strokeWidth={1.75} />}
                  </span>
                  <span>{opt.label}</span>
                </button>
              )
            })}
          </ScrollArea>
        </div>
      )}
    </div>
  )
}

export function SessionSettingsDialog({ open, onOpenChange, session, onSaved, initialTab }: SessionSettingsDialogProps) {
  const [loading, setLoading] = useState(false)
  const [activeTab, setActiveTab] = useState<SessionSettingsTab>(initialTab ?? "webhooks")
  // Each opening starts on the tab the caller asked for (the dashboard's
  // "Limits" and "Webhooks" actions jump straight to theirs).
  useEffect(() => {
    if (open) queueMicrotask(() => setActiveTab(initialTab ?? "webhooks"))
  }, [open, initialTab])

  const [webhooks, setWebhooks] = useState<WebhookConfig[]>([])
  const [proxyServer, setProxyServer] = useState("")
  const [proxyUsername, setProxyUsername] = useState("")
  const [proxyPassword, setProxyPassword] = useState("")
  const [storeEnabled, setStoreEnabled] = useState(false)
  const [fullSync, setFullSync] = useState(true)
  const [markOnline, setMarkOnline] = useState(true)
  const [engineType, setEngineType] = useState("noweb")
  const [authTimeout, setAuthTimeout] = useState("")
  const [deviceName, setDeviceName] = useState("")
  const [browserName, setBrowserName] = useState("")
  const [ignoreStatus, setIgnoreStatus] = useState(false)
  const [ignoreGroups, setIgnoreGroups] = useState(false)
  const [ignoreChannels, setIgnoreChannels] = useState(false)
  const [ignoreBroadcast, setIgnoreBroadcast] = useState(false)
  const [ignoreDm, setIgnoreDm] = useState(false)
  const [debugMode, setDebugMode] = useState(false)
  const [autoStart, setAutoStart] = useState(false)
  const [metadata, setMetadata] = useState<{ key: string; value: string }[]>([])

  // MCP settings
  const [mcpEnabled, setMcpEnabled] = useState(true)
  const [mcpDestructiveOps, setMcpDestructiveOps] = useState(false)
  const [mcpDeniedTools, setMcpDeniedTools] = useState<string[]>([])
  // Set over the API only (no control here); kept so a dashboard save never widens access.
  const mcpAllowedTools = useRef<string[]>([])
  const [mcpTools, setMcpTools] = useState<{ tools: McpTool[]; byCategory: Record<string, McpTool[]> } | null>(null)
  const [mcpLoading, setMcpLoading] = useState(false)
  const [mcpLoadError, setMcpLoadError] = useState(false)
  const [mcpReload, setMcpReload] = useState(0)
  const [mcpToolSearch, setMcpToolSearch] = useState("")
  const [mcpExpandedCategories, setMcpExpandedCategories] = useState<Record<string, boolean>>({})
  const [mcpShowManual, setMcpShowManual] = useState(false)
  const [mcpKey, setMcpKey] = useState<string | null>(null)
  const [mcpConnection, setMcpConnection] = useState<McpConnection | null>(null)
  const [mcpKeyRevealed, setMcpKeyRevealed] = useState(false)
  const [mcpKeyExists, setMcpKeyExists] = useState(false)
  const [mcpKeyPrefix, setMcpKeyPrefix] = useState<string | null>(null)
  const [mcpKeyRevealable, setMcpKeyRevealable] = useState(false)
  const [mcpRevealing, setMcpRevealing] = useState(false)

  // REST API keys
  const [restKeysData, setRestKeysData] = useState<{ session: string; keys: { id: string; name: string; prefix: string; actions: string[]; createdAt: string; lastUsedAt: string | null; revokedAt: string | null; canReveal?: boolean }[] } | null>(null)
  const [restKeysErrorSession, setRestKeysErrorSession] = useState<string | null>(null)
  const [restKeyReload, setRestKeyReload] = useState(0)
  const [restKeyName, setRestKeyName] = useState("")
  const [restKeyActions, setRestKeyActions] = useState<string[]>(["read", "send"])
  const [restKeyVisible, setRestKeyVisible] = useState<string | null>(null)
  const [restRevealedKey, setRestRevealedKey] = useState<{ id: string; key: string } | null>(null)
  const [restKeyCreating, setRestKeyCreating] = useState(false)

  // Chatwoot integration state
  const [chatwootEnabled, setChatwootEnabled] = useState(false)
  const [chatwootConfig, setChatwootConfig] = useState({
    url: "",
    accountId: 1,
    accountToken: "",
    inboxId: 1,
    inboxIdentifier: "",
    locale: "en-US",
  })
  const [chatwootAppId, setChatwootAppId] = useState<string | null>(null)
  const [chatwootLoaded, setChatwootLoaded] = useState(false)
  const [chatwootError, setChatwootError] = useState(false)
  const [chatwootReload, setChatwootReload] = useState(0)

  // Sending policy (anti-ban limits) — its own endpoint, separate from the session config
  const [policyState, setPolicyState] = useState<SendingPolicyState | null>(null)
  const [policyLoading, setPolicyLoading] = useState(false)
  const [policyLoadError, setPolicyLoadError] = useState(false)
  const [policyReload, setPolicyReload] = useState(0)
  const [policySaving, setPolicySaving] = useState(false)
  const [policyNum, setPolicyNum] = useState<Record<string, string>>({
    maxPerMinute: "", maxPerHour: "", maxPerDay: "", newChatsPerDay: "",
    reachoutMinIntervalSeconds: "", warmupDays: "", warmupFloorPercent: "",
  })
  const [policyQuietMode, setPolicyQuietMode] = useState<"inherit" | "custom" | "off">("inherit")
  const [policyQuietValue, setPolicyQuietValue] = useState("")
  const [policyEnabledMode, setPolicyEnabledMode] = useState<"inherit" | "on" | "off">("inherit")

  useEffect(() => {
    queueMicrotask(() => {
      if (session?.config) {
        const c = session.config as SessionSettingsConfig
      setWebhooks((c.webhooks ?? []).map((w) => ({
        id: w.id, enabled: w.enabled !== false, method: w.method || "POST", url: w.url || "", events: w.events || [],
        hmac: w.hmac, retries: w.retries, customHeaders: w.customHeaders || [],
        filters: w.filters,
      })) || [])
      setProxyServer(c.proxy?.server || "")
      setProxyUsername(c.proxy?.username || "")
      setProxyPassword(c.proxy?.password || "")
      setStoreEnabled(c?.noweb?.store?.enabled ?? false)
      setFullSync(c?.noweb?.store?.fullSync ?? true)
      setMarkOnline(c?.noweb?.markOnline ?? true)
      setEngineType((c?.engine || "noweb").toLowerCase())
      setAuthTimeout(c?.webjs?.authTimeout?.toString() || "")
      setDeviceName(c?.client?.deviceName ?? "")
      setBrowserName(c?.client?.browserName ?? "")
      setIgnoreStatus(c?.ignore?.status ?? false)
      setIgnoreGroups(c?.ignore?.groups ?? false)
      setIgnoreChannels(c?.ignore?.channels ?? false)
      setIgnoreBroadcast(c?.ignore?.broadcast ?? false)
      setIgnoreDm(c?.ignore?.dm ?? false)
      setDebugMode(c?.debug?.mode ?? false)
      setAutoStart(c?.autoStart ?? false)
      setMetadata(c.metadata ? Object.entries(c.metadata).map(([k, v]) => ({ key: k, value: String(v) })) : [])
      // MCP config (from session config; the dedicated endpoint overrides on mount)
      if (c?.mcp) {
        setMcpEnabled(c.mcp.enabled ?? true)
        setMcpDestructiveOps(c.mcp.destructiveOps ?? false)
        setMcpDeniedTools(c.mcp.deniedTools ?? [])
      }
      mcpAllowedTools.current = c?.mcp?.allowedTools ?? []
      }
    })
  }, [session])

  // Load Chatwoot app config for this session
  useEffect(() => {
    if (!open || !session) return
    queueMicrotask(() => {
      setChatwootLoaded(false)
      setChatwootError(false)
    })
    api.getApps().then((apps) => {
      const chatwoot = apps.find((a) => a.app === "chatwoot" && a.session === session.name)
      if (chatwoot) {
        const appConfig = (chatwoot.config ?? {}) as {
          url?: string
          accountId?: number
          accountToken?: string
          inboxId?: number
          inboxIdentifier?: string
          locale?: string
        }
        setChatwootAppId(chatwoot.id)
        setChatwootEnabled(chatwoot.enabled)
        setChatwootConfig({
          url: appConfig.url || "",
          accountId: appConfig.accountId || 1,
          accountToken: appConfig.accountToken || "",
          inboxId: appConfig.inboxId || 1,
          inboxIdentifier: appConfig.inboxIdentifier || "",
          locale: appConfig.locale || "en-US",
        })
      } else {
        setChatwootAppId(null)
        setChatwootEnabled(false)
      }
    }).catch(() => setChatwootError(true)).finally(() => setChatwootLoaded(true))
  }, [open, session, chatwootReload])

  // Load MCP tools list + session config
  useEffect(() => {
    if (!open || !session) return
    queueMicrotask(() => {
      setMcpLoading(true)
      setMcpLoadError(false)
    })
    Promise.all([
      api.getMcpTools(),
      api.getSessionMcp(session.name),
    ]).then(([tools, config]) => {
      setMcpTools(tools as { tools: McpTool[]; byCategory: Record<string, McpTool[]> })
      setMcpEnabled(config.enabled)
      setMcpDestructiveOps(config.destructiveOps)
      setMcpDeniedTools(config.deniedTools || [])
      mcpAllowedTools.current = config.allowedTools || []
      // Check if a key already exists (metadata only; plaintext is sealed)
      const hasKey = config.hasApiKey === true
      setMcpKeyExists(hasKey)
      setMcpKeyPrefix(config.apiKeyPrefix ?? null)
      setMcpKeyRevealable(config.canRevealKey === true)
      setMcpKeyRevealed(false)
      setMcpKey(null)
      setMcpConnection(null)
    }).catch(() => {
      setMcpLoadError(true)
    }).finally(() => setMcpLoading(false))
  }, [open, session, mcpReload])

  // Load REST API keys for this session
  useEffect(() => {
    if (!open || !session) return
    let cancelled = false
    api.getRestApiKeys(session.name).then(({ keys }) => {
      if (cancelled) return
      setRestKeysData({ session: session.name, keys })
      setRestKeysErrorSession(null)
    }).catch(() => {
      if (cancelled) return
      setRestKeysErrorSession(session.name)
    })
    return () => { cancelled = true }
  }, [open, session, restKeyReload])

  // Load the sending policy (overrides + live usage) for this session
  useEffect(() => {
    if (!open || !session) return
    queueMicrotask(() => {
      setPolicyLoading(true)
      setPolicyLoadError(false)
    })
    api.getSendingPolicy(session.name).then((policy) => {
      setPolicyState(policy)
      const o = policy.overrides || {}
      setPolicyNum({
        maxPerMinute: o.maxPerMinute != null ? String(o.maxPerMinute) : "",
        maxPerHour: o.maxPerHour != null ? String(o.maxPerHour) : "",
        maxPerDay: o.maxPerDay != null ? String(o.maxPerDay) : "",
        newChatsPerDay: o.newChatsPerDay != null ? String(o.newChatsPerDay) : "",
        reachoutMinIntervalSeconds: o.reachoutMinIntervalSeconds != null ? String(o.reachoutMinIntervalSeconds) : "",
        warmupDays: o.warmupDays != null ? String(o.warmupDays) : "",
        warmupFloorPercent: o.warmupFloorPercent != null ? String(o.warmupFloorPercent) : "",
      })
      setPolicyQuietMode(o.quietHours === undefined ? "inherit" : o.quietHours === "" ? "off" : "custom")
      setPolicyQuietValue(o.quietHours && o.quietHours !== "" ? o.quietHours : "")
      setPolicyEnabledMode(o.enabled === undefined ? "inherit" : o.enabled ? "on" : "off")
    }).catch(() => setPolicyLoadError(true)).finally(() => setPolicyLoading(false))
  }, [open, session, policyReload])

  // Clear revealed keys when dialog closes
  useEffect(() => {
    if (!open) {
      queueMicrotask(() => {
        setMcpKeyRevealed(false)
        setMcpKey(null)
        setMcpConnection(null)
        setRestKeyVisible(null)
      })
    }
  }, [open])

  /** Build the overrides body from the form fields (throws on bad input). */
  const buildPolicyOverrides = (): SendingPolicyOverrides => {
    const overrides: SendingPolicyOverrides = {}
    for (const { key } of POLICY_NUMBER_FIELDS) {
      const raw = (policyNum[key] ?? "").trim()
      if (!raw) continue
      const value = Number(raw)
      const label = POLICY_NUMBER_FIELDS.find((f) => f.key === key)?.label ?? key
      if (!Number.isFinite(value) || value < 0) {
        throw new Error(`Sending limits: "${label}" must be 0 or more`)
      }
      // A limit is a count: 2 means 2, so a fraction is a typo, not 1.
      if (key !== "reachoutMinIntervalSeconds" && !Number.isInteger(value)) {
        throw new Error(`Sending limits: "${label}" must be a whole number`)
      }
      ;(overrides as Record<string, number>)[key] = value
    }
    if (policyQuietMode === "custom") {
      const quiet = policyQuietValue.trim()
      if (quiet && !/^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/.test(quiet)) {
        throw new Error("Sending limits: quiet hours must look like 21:00-08:00")
      }
      overrides.quietHours = quiet
    } else if (policyQuietMode === "off") {
      overrides.quietHours = ""
    }
    if (policyEnabledMode === "on") overrides.enabled = true
    else if (policyEnabledMode === "off") overrides.enabled = false
    return overrides
  }

  const savePolicy = async (announce: boolean) => {
    if (!session) return
    const result = await api.setSendingPolicy(session.name, buildPolicyOverrides())
    setPolicyState((prev) => (prev ? { ...prev, overrides: result.overrides, usage: result.usage } : prev))
    if (announce) toast.success("Sending limits saved")
  }

  const handleSavePolicy = async () => {
    setPolicySaving(true)
    try {
      await savePolicy(true)
    } catch (e) {
      toast.error(errorMessage(e) || "Failed to save sending limits")
    } finally {
      setPolicySaving(false)
    }
  }

  const handleResetPolicy = async () => {
    if (!session) return
    if (!window.confirm("Clear all per-session overrides and fall back to the deployment defaults?")) return
    setPolicySaving(true)
    try {
      const result = await api.setSendingPolicy(session.name, {})
      setPolicyState((prev) => (prev ? { ...prev, overrides: result.overrides, usage: result.usage } : prev))
      setPolicyNum({ maxPerMinute: "", maxPerHour: "", maxPerDay: "", newChatsPerDay: "", reachoutMinIntervalSeconds: "", warmupDays: "", warmupFloorPercent: "" })
      setPolicyQuietMode("inherit")
      setPolicyQuietValue("")
      setPolicyEnabledMode("inherit")
      toast.success("Sending limits reset to deployment defaults")
    } catch (e) {
      toast.error(errorMessage(e) || "Failed to reset sending limits")
    } finally {
      setPolicySaving(false)
    }
  }

  const handleCreateRestKey = async () => {
    if (!session || restKeyActions.length === 0) return
    setRestKeyCreating(true)
    try {
      const result = await api.createRestApiKey(session.name, {
        name: restKeyName.trim() || undefined,
        actions: restKeyActions,
      })
      setRestKeyVisible(result.key)
      setRestKeyName("")
      setRestKeyReload((n) => n + 1)
      toast.success("REST API key created")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create REST API key")
    } finally {
      setRestKeyCreating(false)
    }
  }

  const handleRotateRestKey = async (id: string) => {
    if (!session) return
    try {
      const result = await api.rotateRestApiKey(session.name, id)
      setRestKeyVisible(result.key)
      setRestKeyReload((n) => n + 1)
      toast.success("REST API key rotated")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to rotate REST API key")
    }
  }

  const handleRevealRestKey = async (id: string) => {
    if (!session) return
    if (restRevealedKey?.id === id) {
      setRestRevealedKey(null)
      return
    }
    try {
      const result = await api.revealRestApiKey(session.name, id)
      setRestRevealedKey({ id, key: result.key })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to reveal REST API key")
    }
  }

  const handleRevokeRestKey = async (id: string) => {
    if (!session) return
    if (!window.confirm("Revoke this key? Requests using it will start failing immediately.")) return
    try {
      await api.revokeRestApiKey(session.name, id)
      setRestKeyReload((n) => n + 1)
      toast.success("REST API key revoked")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to revoke REST API key")
    }
  }

  const handleSave = async () => {
    if (!session) return
    setLoading(true)
    try {
      // Start from the stored config so settings this dialog has no control for
      // (an API-set MCP allowlist, other engine options) survive a save.
      // The server keeps the key hashes itself.
      const config = { ...(session.config ?? {}) } as SessionSettingsConfig
      delete config.restApiKeys
      delete config.webhooks
      delete config.proxy
      delete config.metadata
      if (webhooks.length > 0) {
        config.webhooks = webhooks.filter(w => w.url).map(w => ({
          ...(w.id && { id: w.id }),
          enabled: w.enabled !== false,
          method: w.method || "POST",
          url: w.url, events: w.events,
          ...(w.hmac?.key && { hmac: w.hmac }),
          ...(w.retries && { retries: w.retries }),
          ...(w.customHeaders?.length && { customHeaders: w.customHeaders }),
          ...(w.filters?.conditions?.length && { filters: w.filters }),
        }))
      }
      if (proxyServer) {
        config.proxy = { server: proxyServer, ...(proxyUsername && { username: proxyUsername }), ...(proxyPassword && { password: proxyPassword }) }
      }
      config.engine = engineType.toUpperCase()
      if (engineType === "webjs") {
        config.webjs = { ...config.webjs, authTimeout: parseInt(authTimeout) || undefined }
      } else {
        config.noweb = {
          ...config.noweb,
          store: { ...config.noweb?.store, enabled: storeEnabled, fullSync },
          markOnline,
        }
      }
      const client: Record<string, string> = { ...config.client }
      if (deviceName) client.deviceName = deviceName; else delete client.deviceName
      if (browserName) client.browserName = browserName; else delete client.browserName
      if (Object.keys(client).length) config.client = client; else delete config.client
      config.ignore = { status: ignoreStatus, groups: ignoreGroups, channels: ignoreChannels, broadcast: ignoreBroadcast, dm: ignoreDm }
      config.debug = { mode: debugMode }
      config.autoStart = autoStart
      if (metadata.length > 0) {
        const nextMetadata: Record<string, string> = {}
        metadata.forEach(m => { if (m.key) nextMetadata[m.key] = m.value })
        config.metadata = nextMetadata
      }
      // MCP config
      const storedMcp = { ...config.mcp }
      delete storedMcp.apiKeyHash
      config.mcp = {
        ...storedMcp,
        ...(mcpAllowedTools.current.length > 0 && { allowedTools: mcpAllowedTools.current }),
        enabled: mcpEnabled,
        destructiveOps: mcpDestructiveOps,
        deniedTools: mcpDeniedTools.length > 0 ? mcpDeniedTools : undefined,
      }
      await api.updateSession(session.name, config)

      // Sending limits live on their own endpoint; save them alongside so the
      // global Save button never drops pending limit edits.
      await savePolicy(false)

      // Save Chatwoot separately — failure shouldn't block or look like a settings failure
      try {
        await saveChatwootIntegration()
      } catch (e) {
        toast.warning("Session saved, but Chatwoot integration failed: " + (errorMessage(e) || "unknown error"))
      }

      toast.success("Settings saved")
      onSaved()
      onOpenChange(false)
    } catch (e) {
      toast.error(errorMessage(e) || "Failed to save settings")
    } finally {
      setLoading(false)
    }
  }

  const saveChatwootIntegration = async () => {
    if (!session) return
    try {
      if (chatwootAppId) {
        await api.updateApp(chatwootAppId, {
          enabled: chatwootEnabled,
          config: chatwootConfig,
        })
      } else {
        await api.createApp({
          session: session.name,
          app: "chatwoot",
          enabled: chatwootEnabled,
          config: chatwootConfig,
        })
      }
    } catch (e) {
      throw new Error("Chatwoot: " + (errorMessage(e) || "save failed"), { cause: e })
    }
  }

  const addWebhook = () => setWebhooks([...webhooks, { enabled: true, method: "POST", url: "", events: ["message"], customHeaders: [], filters: { conditions: [] } }])
  const removeWebhook = (i: number) => setWebhooks(webhooks.filter((_, idx) => idx !== i))
  const updateWebhook = (i: number, field: string, value: unknown) => { const u = [...webhooks]; u[i] = { ...u[i], [field]: value }; setWebhooks(u) }
  const addHeader = (wi: number) => { const u = [...webhooks]; u[wi].customHeaders = [...(u[wi].customHeaders || []), { name: "", value: "" }]; setWebhooks(u) }
  const removeHeader = (wi: number, hi: number) => { const u = [...webhooks]; u[wi].customHeaders = (u[wi].customHeaders || []).filter((_, i) => i !== hi); setWebhooks(u) }
  const updateHeader = (wi: number, hi: number, field: string, val: string) => { const u = [...webhooks]; u[wi].customHeaders = [...(u[wi].customHeaders || [])]; u[wi].customHeaders[hi] = { ...u[wi].customHeaders[hi], [field]: val }; setWebhooks(u) }

  // Filter helpers
  const getFilterValue = (webhook: WebhookConfig, field: string): string => {
    const cond = webhook.filters?.conditions?.find(c => c.field === field)
    if (!cond) return ""
    return Array.isArray(cond.value) ? cond.value.join(", ") : String(cond.value)
  }
  const setFilterValue = (wi: number, field: string, value: string) => {
    const u = [...webhooks]
    const wf = { ...u[wi].filters, conditions: [...(u[wi].filters?.conditions || [])] }
    const idx = wf.conditions.findIndex(c => c.field === field)
    if (!value && idx !== -1) {
      wf.conditions.splice(idx, 1)
    } else if (value) {
      const cond = { field, operator: field === "body" ? "contains" : "is", value: field === "sender" ? value.replace(/[^\d,+\s]/g, "") : value }
      if (idx !== -1) wf.conditions[idx] = cond
      else wf.conditions.push(cond)
    }
    u[wi] = { ...u[wi], filters: wf.conditions.length ? wf : undefined }
    setWebhooks(u)
  }
  const getBoolFilter = (webhook: WebhookConfig, field: string): boolean => {
    const cond = webhook.filters?.conditions?.find(c => c.field === field)
    return cond?.value === true
  }
  const setBoolFilter = (wi: number, field: string, value: boolean) => {
    const u = [...webhooks]
    const wf = { ...u[wi].filters, conditions: [...(u[wi].filters?.conditions || [])] }
    const idx = wf.conditions.findIndex(c => c.field === field)
    if (!value && idx !== -1) {
      wf.conditions.splice(idx, 1)
    } else if (value) {
      const cond = { field, operator: "is", value: true }
      if (idx !== -1) wf.conditions[idx] = cond
      else wf.conditions.push(cond)
    }
    u[wi] = { ...u[wi], filters: wf.conditions.length ? wf : undefined }
    setWebhooks(u)
  }

  const tabs = [
    { id: "webhooks" as const, label: "Webhooks" },
    { id: "proxy" as const, label: "Proxy" },
    { id: "engine" as const, label: "Engine" },
    { id: "sending" as const, label: "Sending limits" },
    { id: "ignore" as const, label: "Ignore" },
    { id: "access" as const, label: "Access" },
    { id: "advanced" as const, label: "Advanced" },
    { id: "integrations" as const, label: "Integrations" },
  ]

  if (!session) return null

  const restKeys = restKeysData?.session === session.name ? restKeysData.keys : null
  const restKeysError = restKeysErrorSession === session.name

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[calc(100dvh-1rem)] max-h-[calc(100dvh-1rem)] w-full flex-col gap-0 overflow-hidden rounded-xl p-0 sm:h-auto sm:max-h-[85vh] sm:max-w-5xl">
        <DialogHeader className="px-4 sm:px-6 pt-4 sm:pt-6 pb-3 border-b shrink-0">
          <DialogTitle className="text-base sm:text-sm">Session settings: {session.name}</DialogTitle>
        </DialogHeader>

        {/* Tab Bar — horizontal scroll on mobile */}
        <div role="tablist" className="flex gap-0.5 border-b overflow-x-auto shrink-0 scrollbar-none">
          {tabs.map(tab => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-3 text-xs sm:text-sm font-medium whitespace-nowrap transition-colors border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                activeTab === tab.id
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Content Area — scrollable */}
        <ScrollArea className="flex-1 min-h-0 overflow-y-auto">
          <div className="p-4 sm:px-6 sm:py-4">
            {activeTab === "webhooks" && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-medium">Webhook endpoints</h4>
                  <Button variant="outline" size="sm" onClick={addWebhook}><Plus strokeWidth={1.75} />Add</Button>
                </div>
                {webhooks.length === 0 && (
                  <EmptyState
                    compact
                    icon={<Webhook className="size-5" strokeWidth={1.75} />}
                    title="No webhooks yet"
                    description="Add an endpoint to receive session events on your server."
                  />
                )}
                {webhooks.map((webhook, wi) => (
                  <div key={wi} className={`border rounded-lg p-3 sm:p-4 space-y-3 sm:space-y-4 ${webhook.enabled === false ? "opacity-60" : ""}`}>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Badge variant="secondary">Webhook {wi + 1}</Badge>
                        {webhook.id && <span className="metric text-xs font-mono text-muted-foreground">{webhook.id}</span>}
                      </div>
                      <div className="flex items-center gap-1">
                        <Button variant="ghost" size="sm" onClick={() => updateWebhook(wi, "enabled", webhook.enabled === false ? true : false)}
                          className="h-7 px-2">
                          {webhook.enabled === false ? "Enable" : "Disable"}
                        </Button>
                        {session && webhook.id && (
                          <Button variant="ghost" size="sm" onClick={async () => {
                            try {
                              await api.testWebhook(session.name, webhook.id!)
                              toast.success("Test webhook sent")
                            } catch (e) {
                              toast.error("Test failed: " + (errorMessage(e) || "unknown"))
                            }
                          }} className="h-7 px-2">
                            Test
                          </Button>
                        )}
                        <Button variant="ghost" size="icon-sm" onClick={() => removeWebhook(wi)}><Trash2 className="size-4 text-destructive" /></Button>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <div className="w-24 shrink-0 space-y-2">
                        <Label>Method</Label>
                        <Select value={webhook.method || "POST"} onValueChange={(v) => updateWebhook(wi, "method", v)}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="POST">POST</SelectItem>
                            <SelectItem value="GET">GET</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex-1 space-y-2">
                        <Label>URL</Label>
                        <Input placeholder="https://your-server.com/webhooks/bunwa" value={webhook.url} onChange={(e) => updateWebhook(wi, "url", e.target.value)} className="w-full" />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label>Events</Label>
                      <MultiSelect value={webhook.events} onChange={(v) => updateWebhook(wi, "events", v)} options={WEBHOOK_EVENTS} placeholder="Select events..." />
                    </div>
                    <div className="space-y-2">
                      <Label>HMAC key</Label>
                      <Input type="password" placeholder="Secret for X-BUNWA-Signature" value={webhook.hmac?.key || ""} onChange={(e) => updateWebhook(wi, "hmac", { key: e.target.value })} className="w-full" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="space-y-2">
                        <Label>Retry policy</Label>
                        <Select value={webhook.retries?.policy || ""} onValueChange={(v) => updateWebhook(wi, "retries", { ...webhook.retries, policy: v })}>
                          <SelectTrigger className="w-full"><SelectValue placeholder="Policy" /></SelectTrigger>
                          <SelectContent>{RETRY_POLICIES.map(p => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>Max retries</Label>
                        <Input type="number" placeholder="3" min={0} value={webhook.retries?.attempts ?? ""} onChange={(e) => updateWebhook(wi, "retries", { ...webhook.retries, attempts: wholeOrUndefined(e.target.value) })} className="w-full" />
                      </div>
                      <div className="space-y-2">
                        <Label>Retry delay (s)</Label>
                        <Input type="number" placeholder="2" min={0} value={webhook.retries?.delaySeconds ?? ""} onChange={(e) => updateWebhook(wi, "retries", { ...webhook.retries, delaySeconds: wholeOrUndefined(e.target.value) })} className="w-full" />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between"><Label>Custom headers</Label><Button variant="ghost" size="sm" onClick={() => addHeader(wi)}><Plus strokeWidth={1.75} />Add</Button></div>
                      {(webhook.customHeaders || []).map((h, hi) => (
                        <div key={hi} className="flex gap-2">
                          <Input placeholder="Name" value={h.name} onChange={(e) => updateHeader(wi, hi, "name", e.target.value)} className="flex-1" />
                          <Input placeholder="Value" value={h.value} onChange={(e) => updateHeader(wi, hi, "value", e.target.value)} className="flex-1" />
                          <Button variant="ghost" size="icon-sm" onClick={() => removeHeader(wi, hi)} className="shrink-0"><X className="size-4" /></Button>
                        </div>
                      ))}
                    </div>
                    {/* Filters */}
                    <div className="space-y-2">
                      <Label className="text-muted-foreground">Filters</Label>
                      <p className="text-xs text-muted-foreground">All conditions must match (AND logic)</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <Label className="text-xs">Sender</Label>
                          <Input placeholder="233553919737, 233201234567" value={getFilterValue(webhook, "sender")} onChange={(e) => setFilterValue(wi, "sender", e.target.value)} className="h-8" />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Body contains</Label>
                          <Input placeholder="Text to match" value={getFilterValue(webhook, "body")} onChange={(e) => setFilterValue(wi, "body", e.target.value)} className="h-8" />
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-3">
                        {[
                          { field: "isGroup", label: "Group only" },
                          { field: "fromMe", label: "Sent by me" },
                          { field: "hasMedia", label: "Has media" },
                        ].map(({ field, label }) => (
                          <div key={field} className="flex items-center gap-1.5">
                            <Switch
                              checked={getBoolFilter(webhook, field)}
                              onCheckedChange={(v) => setBoolFilter(wi, field, v)}
                              className="scale-75"
                            />
                            <Label className="text-xs">{label}</Label>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {activeTab === "proxy" && (
              <div className="space-y-4">
                <h4 className="text-sm font-medium">Proxy configuration</h4>
                <div className="h-px bg-border" />
                <div className="space-y-2"><Label>Server URL</Label><Input placeholder="socks5://host:port or http://host:port" value={proxyServer} onChange={(e) => setProxyServer(e.target.value)} /></div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2"><Label>Username</Label><Input placeholder="Optional" value={proxyUsername} onChange={(e) => setProxyUsername(e.target.value)} /></div>
                  <div className="space-y-2"><Label>Password</Label><Input type="password" placeholder="Optional" value={proxyPassword} onChange={(e) => setProxyPassword(e.target.value)} /></div>
                </div>
              </div>
            )}

            {activeTab === "engine" && (
              <div className="space-y-6">
                {/* Engine Selector */}
                <div className="space-y-3">
                  <h4 className="text-sm font-medium">Engine type</h4>
                  <Select value={engineType} onValueChange={setEngineType}>
                    <SelectTrigger className="w-full sm:w-64">
                      <SelectValue placeholder="Select engine" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="noweb">BUNWEB (Baileys, lightweight)</SelectItem>
                      <SelectItem value="webjs">WEBJS (Chrome via Puppeteer)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {/* BUNWEB Config */}
                {engineType === "noweb" && (
                  <div className="space-y-4">
                    <h4 className="text-sm font-medium">Baileys engine settings</h4>
                    <div className="flex items-center justify-between gap-4"><div className="space-y-0.5"><Label>Enable store</Label><p className="text-xs text-muted-foreground">Persist contacts, chats, messages</p></div><Switch checked={storeEnabled} onCheckedChange={setStoreEnabled} /></div>
                    {storeEnabled && <div className="flex items-center justify-between gap-4"><div className="space-y-0.5"><Label>Full sync</Label><p className="text-xs text-muted-foreground">1 year history vs 3 months</p></div><Switch checked={fullSync} onCheckedChange={setFullSync} /></div>}
                    <div className="flex items-center justify-between gap-4"><div className="space-y-0.5"><Label>Mark online</Label><p className="text-xs text-muted-foreground">Online presence on start</p></div><Switch checked={markOnline} onCheckedChange={setMarkOnline} /></div>
                  </div>
                )}

                {/* WEBJS Config */}
                {engineType === "webjs" && (
                  <div className="space-y-4">
                    <h4 className="text-sm font-medium">WEBJS engine settings</h4>
                      <div className="space-y-2">
                      <Label>Auth timeout (ms)</Label>
                      <Input
                        type="number"
                        placeholder="30000"
                        value={authTimeout}
                        onChange={(e) => setAuthTimeout(e.target.value)}
                        className="w-full sm:w-64"
                      />
                      <p className="text-xs text-muted-foreground">Max time to wait for authentication before timeout</p>
                    </div>
                  </div>
                )}

                {/* Common: Client Identity */}
                <div className="space-y-4">
                  <h4 className="text-sm font-medium">Client identity</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-md">
                    <div className="space-y-2"><Label>Device</Label><Select value={deviceName} onValueChange={setDeviceName}><SelectTrigger><SelectValue placeholder="Select device" /></SelectTrigger><SelectContent>{DEVICE_NAMES.map(d => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}</SelectContent></Select></div>
                    <div className="space-y-2"><Label>Browser</Label><Select value={browserName} onValueChange={setBrowserName}><SelectTrigger><SelectValue placeholder="Select browser" /></SelectTrigger><SelectContent>{BROWSER_NAMES.map(b => <SelectItem key={b.value} value={b.value}>{b.label}</SelectItem>)}</SelectContent></Select></div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === "ignore" && (
              <div className="space-y-4">
                <h4 className="text-sm font-medium">Ignore messages</h4>
                <p className="text-xs text-muted-foreground">Filter out specific message types</p>
                <div className="space-y-3">
                  <div className="flex items-center justify-between py-1"><Label>Status broadcasts</Label><Switch checked={ignoreStatus} onCheckedChange={setIgnoreStatus} /></div>
                  <div className="flex items-center justify-between py-1"><Label>Groups</Label><Switch checked={ignoreGroups} onCheckedChange={setIgnoreGroups} /></div>
                  <div className="flex items-center justify-between py-1"><Label>Channels</Label><Switch checked={ignoreChannels} onCheckedChange={setIgnoreChannels} /></div>
                  <div className="flex items-center justify-between py-1"><Label>Broadcasts</Label><Switch checked={ignoreBroadcast} onCheckedChange={setIgnoreBroadcast} /></div>
                  <div className="flex items-center justify-between py-1"><Label>Direct messages</Label><Switch checked={ignoreDm} onCheckedChange={setIgnoreDm} /></div>
                </div>
              </div>
            )}

            {activeTab === "sending" && (
              <div className="space-y-6">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-0.5">
                    <h4 className="text-sm font-medium">Anti-ban sending limits</h4>
                    <p className="text-xs text-muted-foreground">
                      Caps how much this session can send and protects cold outreach and new chats. A warm-up ramp for a fresh number is optional. Blocked sends answer 429 with a Retry-After.
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setPolicyReload((n) => n + 1)} disabled={policyLoading}>
                    <RefreshCw className={`size-3.5 ${policyLoading ? "animate-spin" : ""}`} strokeWidth={1.75} />
                    Refresh
                  </Button>
                </div>

                {policyLoadError && !policyState && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs">
                    <span>Could not load the sending policy for this session.</span>
                    <Button variant="outline" size="sm" onClick={() => setPolicyReload((n) => n + 1)}>Retry</Button>
                  </div>
                )}

                {policyLoading && !policyState && (
                  <div className="space-y-2">
                    <Skeleton className="h-5 w-40" />
                    <Skeleton className="h-16 w-full" />
                  </div>
                )}

                {policyState && (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      {policyState.bypassed ? (
                        <Badge variant="destructive">Bypassed by SEND_POLICY_BYPASS_SESSIONS</Badge>
                      ) : policyState.usage.effective.enabled ? (
                        <Badge variant="secondary">Active</Badge>
                      ) : (
                        <Badge variant="outline">Disabled</Badge>
                      )}
                      {policyState.usage.warmup.firstSeenAt && policyState.usage.warmup.factor < 1 && (
                        <Badge variant="outline">
                          Warm-up ×{policyState.usage.warmup.factor} · day {Math.floor(policyState.usage.warmup.ageDays)} of {policyState.usage.effective.warmupDays}
                        </Badge>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {[
                        { label: "Last minute", value: policyState.usage.counts.lastMinute, cap: policyState.usage.effective.maxPerMinute },
                        { label: "Last hour", value: policyState.usage.counts.lastHour, cap: policyState.usage.effective.maxPerHour },
                        { label: "Last 24h", value: policyState.usage.counts.lastDay, cap: policyState.usage.effective.maxPerDay },
                        { label: "New chats today", value: policyState.usage.counts.newChatsLastDay, cap: policyState.usage.effective.newChatsPerDay },
                      ].map((tile) => (
                        <div key={tile.label} className="border rounded-lg p-3">
                          <div className="text-xs text-muted-foreground">{tile.label}</div>
                          <div className="mt-1 text-lg font-semibold tabular-nums">
                            {tile.value}
                            <span className="text-xs font-normal text-muted-foreground"> / {capLabel(tile.cap)}</span>
                          </div>
                        </div>
                      ))}
                    </div>

                    {policyBlockLine(policyState.usage) && (
                      <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
                        Blocked right now: {policyBlockLine(policyState.usage)}
                      </div>
                    )}

                    <Separator />

                    <div className="space-y-3">
                      <div className="space-y-0.5">
                        <h4 className="text-sm font-medium">Per-session overrides</h4>
                        <p className="text-xs text-muted-foreground">
                          Limits apply exactly as typed: 1 allows one message, 2 allows two, and 0 means no limit. Leave a field empty to inherit the deployment default. Overrides apply to this session only.
                        </p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {POLICY_NUMBER_FIELDS.map((field) => (
                          <div key={field.key} className="space-y-2">
                            <Label>{field.label}</Label>
                            <Input
                              inputMode="numeric"
                              placeholder="Deployment default"
                              value={policyNum[field.key] ?? ""}
                              onChange={(e) => setPolicyNum({ ...policyNum, [field.key]: e.target.value })}
                            />
                            <p className="text-xs text-muted-foreground">{field.hint}</p>
                          </div>
                        ))}
                        <div className="space-y-2">
                          <Label>Quiet hours</Label>
                          <div className="flex gap-2">
                            <Select value={policyQuietMode} onValueChange={(v) => setPolicyQuietMode(v as typeof policyQuietMode)}>
                              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="inherit">Inherit default</SelectItem>
                                <SelectItem value="custom">Custom window</SelectItem>
                                <SelectItem value="off">Off</SelectItem>
                              </SelectContent>
                            </Select>
                            {policyQuietMode === "custom" && (
                              <Input
                                placeholder="21:00-08:00"
                                value={policyQuietValue}
                                onChange={(e) => setPolicyQuietValue(e.target.value)}
                                className="max-w-[150px]"
                              />
                            )}
                          </div>
                        </div>
                        <div className="space-y-2">
                          <Label>Policy enabled</Label>
                          <Select value={policyEnabledMode} onValueChange={(v) => setPolicyEnabledMode(v as typeof policyEnabledMode)}>
                            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="inherit">Inherit default</SelectItem>
                              <SelectItem value="on">On</SelectItem>
                              <SelectItem value="off">Off</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" onClick={handleSavePolicy} disabled={policySaving}>
                          {policySaving ? "Saving..." : "Save sending limits"}
                        </Button>
                        <Button variant="outline" size="sm" onClick={handleResetPolicy} disabled={policySaving}>
                          Reset to deployment defaults
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Limits save through their own endpoint and apply immediately; the main Save button also applies them.
                      </p>
                    </div>
                  </>
                )}
              </div>
            )}

            {activeTab === "advanced" && (
              <div className="space-y-6">
                <div className="space-y-4">
                  <h4 className="text-sm font-medium">Startup</h4>
                  <div className="flex items-center justify-between gap-4"><div className="space-y-0.5"><Label>Auto-start</Label><p className="text-xs text-muted-foreground">Automatically start this session when the server boots</p></div><Switch checked={autoStart} onCheckedChange={setAutoStart} /></div>
                </div>
                <div className="space-y-4">
                  <h4 className="text-sm font-medium">Debug</h4>
                  <div className="flex items-center justify-between gap-4"><div className="space-y-0.5"><Label>Debug mode</Label><p className="text-xs text-muted-foreground">Verbose logging</p></div><Switch checked={debugMode} onCheckedChange={setDebugMode} /></div>
                </div>
                <div className="space-y-4">
                  <div className="flex items-center justify-between"><h4 className="text-sm font-medium">Metadata</h4><Button variant="outline" size="sm" onClick={() => setMetadata([...metadata, { key: "", value: "" }])}><Plus strokeWidth={1.75} />Add</Button></div>
                  <p className="text-xs text-muted-foreground">Custom key-value data for webhook payloads</p>
                  {metadata.map((m, i) => (
                    <div key={i} className="flex gap-2">
                      <Input placeholder="Key" value={m.key} onChange={(e) => { const u = [...metadata]; u[i] = { ...u[i], key: e.target.value }; setMetadata(u) }} className="flex-1" />
                      <Input placeholder="Value" value={m.value} onChange={(e) => { const u = [...metadata]; u[i] = { ...u[i], value: e.target.value }; setMetadata(u) }} className="flex-1" />
                      <Button variant="ghost" size="icon-sm" onClick={() => setMetadata(metadata.filter((_, idx) => idx !== i))}><X className="size-4" /></Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeTab === "access" && (
              <div className="space-y-6">
                {/* ── Per-Session REST API Keys ────────────────────── */}
                <div className="space-y-3">
                  <div className="space-y-0.5">
                    <h4 className="text-sm font-medium">REST API keys</h4>
                    <p className="text-xs text-muted-foreground">
                      Scoped keys for scripts and integrations. Each key can only use the actions
                      you select, on this session. Authentication uses a SHA-256 hash; a separate
                      encrypted copy lets an authenticated admin reveal it later.
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
                    <div className="space-y-2 flex-1">
                      <Label>Key name</Label>
                      <Input
                        placeholder="Reporting script"
                        value={restKeyName}
                        onChange={(e) => setRestKeyName(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2 flex-1">
                      <Label>Actions</Label>
                      <MultiSelect
                        value={restKeyActions}
                        onChange={setRestKeyActions}
                        options={REST_KEY_ACTION_OPTIONS}
                        placeholder="Select actions..."
                      />
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleCreateRestKey}
                      disabled={restKeyCreating || restKeyActions.length === 0}
                    >
                      <Plus strokeWidth={1.75} />
                      {restKeyCreating ? "Generating..." : "Generate key"}
                    </Button>
                  </div>

                  {(restKeyActions.includes("manage") || restKeyActions.includes("control")) && (
                    <p className="text-xs text-warning-foreground">
                      Manage and control let the key change or restart this session. Grant them
                      only if the integration really needs it.
                    </p>
                  )}

                  {restKeyVisible && (
                    <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
                      <p className="text-xs font-medium text-muted-foreground">
                        Visible to an authenticated admin. Copy it or hide it again.
                      </p>
                      <div className="flex items-center gap-2">
                        <pre className="flex-1 rounded-lg bg-muted p-2.5 text-xs font-mono overflow-x-auto select-all">{restKeyVisible}</pre>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            navigator.clipboard.writeText(restKeyVisible)
                            toast.success("Key copied")
                          }}
                        >
                          Copy
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRestKeyVisible(null)}>
                          Hide
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Send it as the <code className="text-xs bg-muted px-1 rounded">x-api-key</code> header.
                      </p>
                    </div>
                  )}

                  {restKeysError ? (
                    <ErrorState
                      compact
                      title="Could not load REST API keys"
                      description="The API did not respond."
                      onRetry={() => setRestKeyReload((n) => n + 1)}
                    />
                  ) : restKeys === null ? (
                    <div className="space-y-2" aria-hidden>
                      {Array.from({ length: 2 }).map((_, i) => (
                        <Skeleton key={i} className="h-20 w-full" />
                      ))}
                    </div>
                  ) : restKeys.length > 0 ? (
                    <div className="space-y-2">
                      {restKeys.map((key) => (
                        <div
                          key={key.id}
                          className={`border rounded-lg p-3 space-y-2 ${key.revokedAt ? "opacity-60" : ""}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-sm font-medium truncate">{key.name}</span>
                              <span className="metric text-xs font-mono text-muted-foreground">{key.prefix}...</span>
                              {key.revokedAt && <Badge variant="outline">Revoked</Badge>}
                            </div>
                            {!key.revokedAt && (
                              <div className="flex items-center gap-1 shrink-0">
                                {key.canReveal && (
                                  <Button variant="ghost" size="sm" onClick={() => handleRevealRestKey(key.id)} className="h-7 px-2">
                                    {restRevealedKey?.id === key.id ? "Hide" : "View"}
                                  </Button>
                                )}
                                <Button variant="ghost" size="sm" onClick={() => handleRotateRestKey(key.id)} className="h-7 px-2">
                                  Rotate
                                </Button>
                                <Button variant="ghost" size="sm" onClick={() => handleRevokeRestKey(key.id)} className="h-7 px-2 text-destructive">
                                  Revoke
                                </Button>
                              </div>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {key.actions.map((action) => (
                              <Badge key={action} variant="secondary">
                                {REST_KEY_ACTION_OPTIONS.find((option) => option.value === action)?.label || action}
                              </Badge>
                            ))}
                          </div>
                          {restRevealedKey?.id === key.id && (
                            <div className="flex items-center gap-2 rounded-lg bg-muted/60 p-2">
                              <pre className="flex-1 overflow-x-auto font-mono text-[11px] select-all">{restRevealedKey.key}</pre>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  navigator.clipboard.writeText(restRevealedKey.key)
                                  toast.success("Key copied")
                                }}
                              >
                                Copy
                              </Button>
                            </div>
                          )}
                          <p className="text-xs text-muted-foreground">
                            Created {new Date(key.createdAt).toLocaleString()}
                            {key.lastUsedAt ? ` · Last used ${new Date(key.lastUsedAt).toLocaleString()}` : " · Never used"}
                            {key.revokedAt ? ` · Revoked ${new Date(key.revokedAt).toLocaleString()}` : ""}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <EmptyState
                      compact
                      icon={<KeyRound className="size-5" strokeWidth={1.75} />}
                      title="No REST API keys yet"
                      description="Generate a scoped key to let a script read and send through this session."
                    />
                  )}
                </div>

                <Separator className="my-4" />

                {/* ── Per-Session MCP Key ──────────────────────────── */}
                <div className="space-y-6">
                  <div className="space-y-0.5">
                    <h4 className="text-sm font-medium">MCP keys</h4>
                    <p className="text-xs text-muted-foreground">
                      Model Context Protocol keys for AI assistants that call WhatsApp tools.
                    </p>
                  </div>

                <div className="flex items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <h4 className="text-sm font-medium">MCP server</h4>
                    <p className="text-xs text-muted-foreground">
                      Model Context Protocol. AI assistants can call WhatsApp tools through MCP.
                    </p>
                  </div>
                  <Switch checked={mcpEnabled} onCheckedChange={setMcpEnabled} />
                </div>

                {mcpEnabled && (
                  <>
                    <Separator />

                    <div className="flex items-center justify-between gap-4">
                      <div className="space-y-0.5">
                        <Label>Allow destructive operations</Label>
                        <p className="text-xs text-muted-foreground">
                          Permit delete, clear, and other irreversible operations
                        </p>
                      </div>
                      <Switch
                        checked={mcpDestructiveOps}
                        onCheckedChange={setMcpDestructiveOps}
                      />
                    </div>

                    {mcpDestructiveOps && (
                      <div className="rounded-lg border border-warning-border bg-warning-bg px-4 py-3">
                        <p className="text-xs text-warning-foreground">
                          Destructive operations are enabled. AI assistants will be able to delete
                          messages, clear chats, remove group participants, and perform other
                          irreversible actions.
                        </p>
                      </div>
                    )}

                    <Separator />

                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-medium">Tool toggles</h4>
                          <p className="text-xs text-muted-foreground">
                            Disable specific tools or whole categories
                          </p>
                        </div>
                        {mcpTools && (
                          <span className="metric text-xs text-muted-foreground whitespace-nowrap">
                            {mcpTools.tools.length - mcpDeniedTools.length}/{mcpTools.tools.length} on
                          </span>
                        )}
                      </div>

                      {mcpLoading ? (
                        <div className="space-y-2" aria-hidden>
                          {Array.from({ length: 4 }).map((_, i) => (
                            <div key={i} className="flex items-center gap-2 rounded-md border px-2.5 py-2">
                              <Skeleton className="size-3.5" />
                              <Skeleton className="h-4 w-28" />
                              <Skeleton className="ml-auto h-5 w-9 rounded-full" />
                            </div>
                          ))}
                        </div>
                      ) : mcpTools ? (
                        <>
                          <div className="relative">
                            <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                            <Input
                              placeholder="Search tools..."
                              value={mcpToolSearch}
                              onChange={(e) => setMcpToolSearch(e.target.value)}
                              className="h-8 pl-8"
                            />
                          </div>
                          <div className="space-y-1.5">
                            {Object.entries(mcpTools.byCategory).map(([category, allTools]) => {
                              const q = mcpToolSearch.trim().toLowerCase()
                              const tools = q
                                ? allTools.filter((t: McpTool) => t.name.toLowerCase().includes(q))
                                : allTools
                              if (tools.length === 0) return null
                              // Auto-expand while searching; otherwise honor per-category state (collapsed by default)
                              const expanded = q ? true : (mcpExpandedCategories[category] ?? false)
                              const enabledCount = allTools.filter((t: McpTool) => !mcpDeniedTools.includes(t.name)).length
                              const allDenied = allTools.every((t: McpTool) => mcpDeniedTools.includes(t.name))
                              return (
                                <div key={category} className="rounded-md border">
                                  <div className="flex items-center gap-2 px-2.5 py-2">
                                    <button
                                      type="button"
                                      className="flex flex-1 items-center gap-2 min-w-0 text-left"
                                      onClick={() => setMcpExpandedCategories(prev => ({ ...prev, [category]: !expanded }))}
                                    >
                                      {expanded
                                        ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                                        : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
                                      <Badge variant="secondary" className="uppercase tracking-wider">
                                        {category}
                                      </Badge>
                                      <span className="metric text-xs text-muted-foreground">
                                        {enabledCount}/{allTools.length}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      className="text-xs text-muted-foreground hover:text-foreground underline shrink-0"
                                      onClick={() => {
                                        const allInCategory = allTools.map((t: McpTool) => t.name)
                                        if (allDenied) {
                                          setMcpDeniedTools(mcpDeniedTools.filter(n => !allInCategory.includes(n)))
                                        } else {
                                          setMcpDeniedTools([...new Set([...mcpDeniedTools, ...allInCategory])])
                                        }
                                      }}
                                    >
                                      {allDenied ? "Enable all" : "Disable all"}
                                    </button>
                                  </div>
                                  {expanded && (
                                    <div className="border-t p-1.5 grid grid-cols-1 sm:grid-cols-2 gap-1">
                                      {tools.map((tool: McpTool) => {
                                        const denied = mcpDeniedTools.includes(tool.name)
                                        return (
                                          <div
                                            key={tool.name}
                                            className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 hover:bg-muted/50 ${
                                              denied ? "opacity-50" : ""
                                            }`}
                                          >
                                            <div className="flex items-center gap-1.5 min-w-0">
                                              <span className="text-xs font-medium truncate">{tool.name}</span>
                                              {tool.destructive && (
                                                <Badge variant="outline" className="h-4 shrink-0 border-error-border bg-error-bg px-1 py-0 text-[9px] text-error-foreground">
                                                  destructive
                                                </Badge>
                                              )}
                                            </div>
                                            <Switch
                                              checked={!denied}
                                              onCheckedChange={(checked) => {
                                                if (checked) {
                                                  setMcpDeniedTools(mcpDeniedTools.filter(n => n !== tool.name))
                                                } else {
                                                  setMcpDeniedTools([...mcpDeniedTools, tool.name])
                                                }
                                              }}
                                              className="shrink-0"
                                            />
                                          </div>
                                        )
                                      })}
                                    </div>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        </>
                      ) : mcpLoadError ? (
                        <ErrorState
                          compact
                          title="Could not load the tool list"
                          description="The MCP API did not respond."
                          onRetry={() => setMcpReload((n) => n + 1)}
                        />
                      ) : (
                        <p className="text-sm text-muted-foreground py-4">No tools are available for this session.</p>
                      )}
                    </div>
                  </>
                )}

                <Separator className="my-4" />

                {/* ── Per-Session MCP Key ──────────────────────────── */}
                <div className="space-y-3">
                  <h4 className="text-sm font-medium">MCP connection key</h4>
                  <p className="text-xs text-muted-foreground">
                    Generate a scoped API key for this session. Authentication uses a SHA-256 hash;
                    a separate encrypted copy lets an authenticated admin reveal it later.
                  </p>

                  {mcpKeyExists && !mcpKeyRevealed && (
                    <p className="text-xs text-muted-foreground">
                      A key is configured for this session{mcpKeyPrefix ? ` (${mcpKeyPrefix}…)` : ""}.
                      {mcpKeyRevealable
                        ? " Click Reveal key to view it, or Regenerate key to replace it. The old key stops working."
                        : " This key predates recoverable storage; regenerate it to enable reveal."}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={mcpLoading}
                      onClick={async () => {
                        try {
                          const result = await api.generateMcpKey(session.name)
                          setMcpKey(result.key)
                          setMcpConnection(result.connection)
                          setMcpKeyPrefix(result.prefix)
                          setMcpKeyRevealable(true)
                          setMcpKeyRevealed(true)
                          setMcpKeyExists(true)
                        } catch (e) {
                          toast.error(errorMessage(e) || "Failed to generate MCP key")
                        }
                      }}
                    >
                      {mcpKeyExists ? "Regenerate key" : "Generate MCP key"}
                    </Button>
                    {mcpKeyExists && mcpKeyRevealable && !mcpKeyRevealed && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={mcpRevealing}
                        onClick={async () => {
                          setMcpRevealing(true)
                          try {
                            const result = await api.revealMcpKey(session.name)
                            setMcpKey(result.key)
                            setMcpKeyPrefix(result.prefix)
                            setMcpConnection({
                              stdio: {
                                command: "bun",
                                args: ["run", "src/mcp/stdio.ts"],
                                env: { BUNWA_SESSION: session.name, BUNWA_MCP_KEY: result.key },
                              },
                              http: {
                                url: `${window.location.origin}/mcp`,
                                headers: { "X-Api-Key": result.key },
                              },
                            })
                            setMcpKeyRevealed(true)
                          } catch (e) {
                            toast.error(errorMessage(e) || "Could not reveal the MCP key")
                          } finally {
                            setMcpRevealing(false)
                          }
                        }}
                      >
                        <Eye className="size-4" />
                        {mcpRevealing ? "Revealing…" : "Reveal key"}
                      </Button>
                    )}
                  </div>

                  {mcpKeyRevealed && mcpKey && mcpConnection && (
                    <div className="space-y-4 pt-2">
                      {/* Key display */}
                      <div>
                        <p className="text-xs font-medium mb-1 text-muted-foreground">
                          Visible to an authenticated admin. Copy it or hide it again.
                        </p>
                        <div className="flex items-center gap-2">
                          <pre className="flex-1 rounded-lg bg-muted p-2.5 text-xs font-mono overflow-x-auto select-all">{mcpKey}</pre>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              navigator.clipboard.writeText(mcpKey)
                              toast.success("Key copied")
                            }}
                          >
                            Copy
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setMcpKeyRevealed(false)
                              setMcpKey(null)
                              setMcpConnection(null)
                            }}
                          >
                            Hide
                          </Button>
                        </div>
                      </div>

                      {/* stdio config */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <p className="text-xs font-medium">stdio (Claude Desktop, Cursor, Windsurf)</p>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              navigator.clipboard.writeText(JSON.stringify({ mcpServers: { [`bunwa-${session.name}`]: mcpConnection.stdio } }, null, 2))
                              toast.success("stdio config copied")
                            }}
                          >
                            Copy
                          </Button>
                        </div>
                        <pre className="rounded-lg bg-muted p-3 text-xs font-mono overflow-x-auto">
{JSON.stringify({ mcpServers: { [`bunwa-${session.name}`]: mcpConnection.stdio } }, null, 2)}
                        </pre>
                      </div>

                      {/* HTTP/SSE config */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <p className="text-xs font-medium">HTTP / SSE (remote, Docker)</p>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              navigator.clipboard.writeText(JSON.stringify({ mcpServers: { [`bunwa-${session.name}`]: mcpConnection.http } }, null, 2))
                              toast.success("HTTP config copied")
                            }}
                          >
                            Copy
                          </Button>
                        </div>
                        <pre className="rounded-lg bg-muted p-3 text-xs font-mono overflow-x-auto">
{JSON.stringify({ mcpServers: { [`bunwa-${session.name}`]: mcpConnection.http } }, null, 2)}
                        </pre>
                      </div>
                    </div>
                  )}

                  {!mcpKeyRevealed && (
                    <div className="pt-1">
                      <button
                        type="button"
                        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => setMcpShowManual(v => !v)}
                      >
                        {mcpShowManual
                          ? <ChevronDown className="size-3.5" />
                          : <ChevronRight className="size-3.5" />}
                        Manual setup (placeholder key)
                      </button>

                      {mcpShowManual && (() => {
                        const httpCode = `{
  "mcpServers": {
    "bunwa": {
      "url": "${window.location.origin}/mcp",
      "headers": {
        "X-Api-Key": "your BunWa API key"
      }
    }
  }
}`
                        const inspectorCode = `bunx @modelcontextprotocol/inspector ${window.location.origin}/mcp`
                        return (
                          <div className="space-y-4 pt-3">
                            <div>
                              <div className="flex items-center justify-between mb-1">
                                <p className="text-xs font-medium">HTTP clients <span className="text-muted-foreground font-normal">(Claude Desktop, Cursor, Windsurf, VS Code)</span></p>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    navigator.clipboard.writeText(httpCode)
                                    toast.success("Config copied")
                                  }}
                                >
                                  Copy
                                </Button>
                              </div>
                              <pre className="rounded-lg bg-muted p-3 text-xs font-mono overflow-x-auto">{httpCode}</pre>
                              <p className="text-xs text-muted-foreground mt-1">Replace <code>your BunWa API key</code>, or generate a scoped key above.</p>
                            </div>
                            <div>
                              <div className="flex items-center justify-between mb-1">
                                <p className="text-xs font-medium">Test with MCP Inspector</p>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    navigator.clipboard.writeText(inspectorCode)
                                    toast.success("Command copied")
                                  }}
                                >
                                  Copy
                                </Button>
                              </div>
                              <pre className="rounded-lg bg-muted p-3 text-xs font-mono overflow-x-auto">{inspectorCode}</pre>
                            </div>
                          </div>
                        )
                      })()}
                    </div>
                  )}
                </div>
                </div>
              </div>
            )}

            {activeTab === "integrations" && (
              <div className="space-y-6">
                <div className="flex items-center gap-3">
                  <div className="flex size-10 items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground">
                    <MessageCircle className="size-5" strokeWidth={1.75} />
                  </div>
                  <div>
                    <h4 className="text-sm font-medium">Chatwoot integration</h4>
                    <p className="text-xs text-muted-foreground">
                      Forward WhatsApp messages to Chatwoot and send agent replies back to WhatsApp
                    </p>
                  </div>
                </div>

                {!chatwootLoaded ? (
                  <div className="space-y-4" aria-hidden>
                    <Skeleton className="h-10 w-full" />
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <Skeleton className="h-10 w-full" />
                      <Skeleton className="h-10 w-full" />
                    </div>
                    <Skeleton className="h-10 w-48" />
                  </div>
                ) : chatwootError ? (
                  <ErrorState
                    compact
                    title="Could not load the Chatwoot config"
                    description="The apps API did not respond. Saving will still try to write the values below."
                    onRetry={() => setChatwootReload((n) => n + 1)}
                  />
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-4">
                      <div className="space-y-0.5">
                        <Label>Enabled</Label>
                        <p className="text-xs text-muted-foreground">Bridge messages between this session and Chatwoot</p>
                      </div>
                      <Switch checked={chatwootEnabled} onCheckedChange={setChatwootEnabled} />
                    </div>

                    <Separator />

                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label>Chatwoot URL *</Label>
                        <Input
                          placeholder="http://chatwoot:3000"
                          value={chatwootConfig.url}
                          onChange={(e) => setChatwootConfig({ ...chatwootConfig, url: e.target.value })}
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label>Account ID *</Label>
                          <Input
                            type="number"
                            placeholder="1"
                            value={chatwootConfig.accountId}
                            onChange={(e) => setChatwootConfig({ ...chatwootConfig, accountId: parseInt(e.target.value) || 0 })}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Account token *</Label>
                          <Input
                            placeholder="Chatwoot API token"
                            value={chatwootConfig.accountToken}
                            onChange={(e) => setChatwootConfig({ ...chatwootConfig, accountToken: e.target.value })}
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label>Inbox ID *</Label>
                          <Input
                            type="number"
                            placeholder="1"
                            value={chatwootConfig.inboxId}
                            onChange={(e) => setChatwootConfig({ ...chatwootConfig, inboxId: parseInt(e.target.value) || 0 })}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Inbox identifier</Label>
                          <Input
                            placeholder="Optional UUID"
                            value={chatwootConfig.inboxIdentifier}
                            onChange={(e) => setChatwootConfig({ ...chatwootConfig, inboxIdentifier: e.target.value })}
                          />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label>Locale</Label>
                        <Select
                          value={chatwootConfig.locale}
                          onValueChange={(v) => setChatwootConfig({ ...chatwootConfig, locale: v })}
                        >
                          <SelectTrigger className="w-full sm:w-48">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="en-US">English (US)</SelectItem>
                            <SelectItem value="pt-BR">Português (Brasil)</SelectItem>
                            <SelectItem value="es">Español</SelectItem>
                            <SelectItem value="id">Bahasa Indonesia</SelectItem>
                            <SelectItem value="fr">Français</SelectItem>
                            <SelectItem value="de">Deutsch</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <div className="rounded-lg border border-border bg-muted/50 p-3">
                      <p className="text-xs text-muted-foreground">
                        <strong>Webhook URL:</strong> Configure Chatwoot to send{" "}
                        <code className="text-xs bg-muted px-1 rounded">message_created</code> events to{" "}
                        <code className="text-xs bg-muted px-1 rounded">http://YOUR_BUNWA_HOST:3001/webhook/chatwoot/{session?.name}</code>
                      </p>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </ScrollArea>

        {/* Footer — sticky */}
        <div className="flex gap-2 px-4 sm:px-6 py-4 border-t bg-background shrink-0">
          <Button variant="outline" onClick={() => onOpenChange(false)} className="flex-1 sm:flex-none">Cancel</Button>
          <Button onClick={handleSave} disabled={loading} className="flex-1 sm:flex-none">{loading ? "Saving..." : "Save"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
