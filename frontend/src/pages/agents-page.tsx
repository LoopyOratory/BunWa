import { useEffect, useMemo, useRef, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"
import {
  Bot,
  Check,
  ChevronRight,
  Copy,
  Eye,
  FileText,
  Handshake,
  KeyRound,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react"
import { toast } from "sonner"
import { AgentEngagedBadge } from "@/components/agent-engaged-badge"
import { HandoffFields } from "@/components/handoff-fields"
import { SkillImportButton } from "@/components/skill-import-button"
import { AgentSessionsPicker } from "@/components/agent-sessions-picker"
import { readAgentSessions } from "@/lib/agent-sessions"
import { readAgentCall, type AgentCallConfig } from "@/lib/agent-call"
import { handoffDraftFromSettings, handoffGroupStateFromSettings, type HandoffDraft, type HandoffGroupState } from "@/lib/handoff"
import { McpSkillPicker } from "@/components/mcp-skill-picker"
import { ExternalMcpServersDialog } from "@/components/external-mcp-servers-dialog"
import { KnowledgeChunksDialog } from "@/components/knowledge-chunks-dialog"
import { AttachmentReaderCard } from "@/components/attachment-reader-card"
import { VoiceCallModelDialog } from "@/components/voice-call-model-dialog"
import { ModelSelect } from "@/components/model-select"
import { useAgentActivityStream } from "@/hooks/use-agent-activity"
import { PageLayout } from "@/components/page-layout"
import { EmptyState, ErrorState, SectionHeading, StatCard } from "@/components/primitives"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import {
  agentApi,
  type Agent,
  type AgentAnalytics,
  type AgentEvent,
  type AgentSkill,
  type BuilderQuestion,
  type KnowledgeSource,
  type McpToolInfo,
  type ModelProbeResult,
  type ModelRoleSettings,
  type ParsedSkillDraft,
} from "@/lib/agents-api"
import { api } from "@/lib/api"
import { presetsForRole, presetIdForUrl, type ProviderPreset } from "@/lib/provider-presets"
import { ProviderSelect } from "@/components/provider-select"

const CHAT_PRESETS = presetsForRole("chat")

type DraftSkill = { name: string; description: string; instructions: string; enabled: boolean }
type DraftKnowledge = { name: string; kind: "text" | "file"; content: string; file?: File }

const STEPS = ["Basics", "Prompt", "Skills", "Knowledge", "Tools", "Handoff", "Review"] as const
/** A call agent is configured in Fish/ElevenLabs/Google; only basics + review apply. */
const CALL_STEPS: readonly Step[] = ["Basics", "Review" as Step]
type Step = (typeof STEPS)[number]

/** Radix Select cannot use an empty value, so a sentinel marks "same account". */
const SAME_AS_REPLY = "__same__"

/** Older agents stored the remote tool name; the catalogue now uses a namespaced name. */
function normalizeMcpSelection(selected: string[], tools: McpToolInfo[]) {
  const byRemote = new Map(
    tools.filter((tool) => tool.remoteName).map((tool) => [tool.remoteName as string, tool.name]),
  )
  const normalized = selected.map((name) => byRemote.get(name) ?? name)
  return [...new Set(normalized)]
}

function StatusBadge({ status }: { status: Agent["status"] }) {
  const variant = status === "active" ? "default" : status === "paused" ? "secondary" : "outline"
  return <Badge variant={variant}>{status}</Badge>
}

function AgentCard({ agent, onOpen }: { agent: Agent; onOpen: (agent: Agent) => void }) {
  const navigate = useNavigate()
  const sessions = readAgentSessions(agent.settings)
  const call = readAgentCall(agent.settings)
  const callAgent = sessions.length === 0
  const repliesOn = sessions.length === 0 ? null : sessions.length === 1 ? sessions[0] : `${sessions[0]} +${sessions.length - 1}`
  return (
    <Card className="group cursor-pointer border-border/70 bg-card/70 transition hover:border-primary/40 hover:shadow-lg" onClick={() => onOpen(agent)}>
      <CardHeader className="pb-3">
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary">
              <Bot className="size-5" strokeWidth={1.8} />
            </div>
            <div className="min-w-0">
              <CardTitle className="truncate text-base" title={agent.name}>{agent.name}</CardTitle>
              <CardDescription className="truncate">
                {callAgent
                  ? call.session
                    ? `Call agent · ${call.session}`
                    : "Call agent · not linked"
                  : `${agent.model || "Default model"}${agent.fallbackModel ? ` · fallback ${agent.fallbackModel}` : ""}`}
              </CardDescription>
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <StatusBadge status={agent.status} />
            <AgentEngagedBadge
              engaged={agent.engaged ?? null}
              onClick={(event) => {
                event.stopPropagation()
                navigate(`/agent-analytics?agentId=${agent.id}`)
              }}
            />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 pt-0">
        {callAgent && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Badge variant={call.agentId ? "secondary" : "outline"}>
              {call.agentId ? "Call agent linked" : "Call agent unconfigured"}
            </Badge>
            {call.agentId && <span className="truncate font-mono">{call.agentId}</span>}
          </div>
        )}
        <p className="line-clamp-3 min-h-[3.75rem] text-sm text-muted-foreground">
          {agent.prompt || "No prompt yet. Open the agent to build one."}
        </p>
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <MessageSquare className="size-3.5 shrink-0" />
            <span className="truncate">{repliesOn ? `Replies on ${repliesOn}` : "Replies off"}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-primary opacity-0 transition group-hover:opacity-100">
            Open <ChevronRight className="size-3.5" />
          </span>
        </div>
      </CardContent>
    </Card>
  )
}

function BuilderChat({
  messages,
  question,
  answer,
  onAnswerChange,
  onSend,
  onUsePrompt,
  prompt,
  busy,
}: {
  messages: Array<{ role: "assistant" | "user"; text: string }>
  question: BuilderQuestion | null
  answer: string
  onAnswerChange: (value: string) => void
  onSend: () => void
  onUsePrompt: () => void
  prompt: string
  busy: boolean
}) {
  return (
    <div className="flex min-h-[28rem] flex-col rounded-2xl border border-border/70 bg-muted/20">
      <ScrollArea className="flex-1 p-4">
        <div className="space-y-3">
          {messages.map((message, index) => (
            <div
              key={`${message.role}-${index}`}
              className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${
                message.role === "assistant"
                  ? "bg-card text-foreground shadow-sm"
                  : "ml-auto bg-primary-strong text-primary-foreground"
              }`}
            >
              {message.text}
            </div>
          ))}
          {prompt && (
            <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-primary">
                <Sparkles className="size-3.5" /> Live prompt preview
              </div>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-foreground/90">
                {prompt}
              </pre>
            </div>
          )}
        </div>
      </ScrollArea>
      <Separator />
      <div className="p-3">
        {question ? (
          <div className="space-y-2">
            <p className="px-1 text-xs font-medium text-muted-foreground">{question.question}</p>
            {question.hint && <p className="px-1 text-xs text-muted-foreground/70">{question.hint}</p>}
            <div className="flex gap-2">
              <Input
                value={answer}
                onChange={(event) => onAnswerChange(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault()
                    onSend()
                  }
                }}
                placeholder="Type your answer…"
                autoFocus
              />
              <Button onClick={onSend} disabled={!answer.trim() || busy}>
                Send
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <p className="text-sm text-muted-foreground">The prompt is ready. You can edit it before saving.</p>
            <Button onClick={onUsePrompt} disabled={!prompt}>
              <Check className="size-4" /> Use this prompt
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

function ModelSettingsDialog({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const [settings, setSettings] = useState<ModelRoleSettings | null>(null)
  const [apiKey, setApiKey] = useState("")
  const [fallbackApiKey, setFallbackApiKey] = useState("")
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [results, setResults] = useState<ModelProbeResult[]>([])
  const [primaryPreset, setPrimaryPreset] = useState<string>("openai")
  const [fallbackPreset, setFallbackPreset] = useState<string>("custom")

  useEffect(() => {
    if (!open) return
    queueMicrotask(() => {
      setApiKey("")
      setFallbackApiKey("")
      setResults([])
      setLoading(true)
    })
    agentApi
      .modelRole("chat")
      .then((current) => {
        setSettings(current)
        setPrimaryPreset(presetIdForUrl(current.baseUrl, current.provider))
        setFallbackPreset(
          current.fallbackModel || current.fallbackBaseUrl
            ? presetIdForUrl(current.fallbackBaseUrl, current.fallbackProvider)
            : "custom",
        )
      })
      .catch(() => toast.error("Could not load model settings"))
      .finally(() => setLoading(false))
  }, [open])

  const save = async () => {
    if (!settings) return
    setSaving(true)
    try {
      const next = await agentApi.updateModelRole("chat", {
        provider: settings.provider,
        baseUrl: settings.baseUrl,
        apiKey: apiKey.trim() ? apiKey.trim() : undefined,
        model: settings.model,
        fallbackProvider: settings.fallbackProvider,
        fallbackBaseUrl: settings.fallbackBaseUrl,
        fallbackApiKey: fallbackApiKey.trim() ? fallbackApiKey.trim() : undefined,
        fallbackModel: settings.fallbackModel,
      })
      setSettings(next)
      setApiKey("")
      setFallbackApiKey("")
      toast.success("Model settings saved")
      onSaved()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save model settings")
    } finally {
      setSaving(false)
    }
  }

  const test = async () => {
    setTesting(true)
    try {
      const next = await agentApi.testModelSettings({
        provider: settings?.provider,
        baseUrl: settings?.baseUrl,
        apiKey: apiKey.trim() || undefined,
        model: settings?.model,
        fallbackProvider: settings?.fallbackProvider,
        fallbackBaseUrl: settings?.fallbackBaseUrl,
        fallbackApiKey: fallbackApiKey.trim() || undefined,
        fallbackModel: settings?.fallbackModel,
      })
      setResults(next)
      if (next.every((result) => result.ok)) toast.success("Primary and fallback models responded")
      else if (next.some((result) => result.ok)) toast.warning("One model responded; check the failing one")
      else toast.error("Neither model responded")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not test model settings")
    } finally {
      setTesting(false)
    }
  }

  const applyPreset = (preset: ProviderPreset, target: "primary" | "fallback") => {
    if (!settings) return
    if (target === "primary") {
      setPrimaryPreset(preset.id)
      setSettings({
        ...settings,
        provider: preset.provider,
        baseUrl: preset.baseUrl || settings.baseUrl,
        model: preset.model || settings.model,
      })
      return
    }
    setFallbackPreset(preset.id)
    setSettings({
      ...settings,
      fallbackProvider: preset.provider,
      fallbackBaseUrl: preset.baseUrl || settings.fallbackBaseUrl,
      fallbackModel: preset.model || settings.fallbackModel,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-5 text-primary" /> Model provider
          </DialogTitle>
          <DialogDescription>
            Configure the provider BunWa uses for chat and calls, plus the model to fall back to when the primary fails.
          </DialogDescription>
        </DialogHeader>

        {loading || !settings ? (
          <div className="space-y-3">
            {[0, 1, 2].map((row) => (
              <div key={row} className="h-10 animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        ) : (
          <div className="space-y-5">
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Primary model</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="model-preset">Provider</Label>
                <ProviderSelect
                  id="model-preset"
                  value={primaryPreset}
                  presets={CHAT_PRESETS}
                  onPick={(preset) => applyPreset(preset, "primary")}
                />
                <p className="text-xs text-muted-foreground">
                  Picks a starting point. Every field below stays editable.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="model-base-url">Base URL</Label>
                  <Input
                    id="model-base-url"
                    value={settings.baseUrl}
                    onChange={(event) => setSettings({ ...settings, baseUrl: event.target.value })}
                    placeholder="https://api.openai.com/v1"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="model-api-key">API key</Label>
                  <Input
                    id="model-api-key"
                    type="password"
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder={settings.hasApiKey ? "Leave blank to keep the current key" : "Paste the provider API key"}
                  />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="model-name">Model</Label>
                  <Input
                    id="model-name"
                    value={settings.model}
                    onChange={(event) => setSettings({ ...settings, model: event.target.value })}
                    placeholder="gpt-4o-mini"
                  />
                </div>
              </div>
            </section>

            <Separator />

            <section className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Fallback model</p>
              <div className="space-y-2">
                <Label htmlFor="fallback-preset">Provider</Label>
                <ProviderSelect
                  id="fallback-preset"
                  value={fallbackPreset}
                  presets={CHAT_PRESETS}
                  onPick={(preset) => applyPreset(preset, "fallback")}
                />
                <p className="text-xs text-muted-foreground">
                  Optional. Clear the fallback model and save if you do not want a fallback.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="fallback-base-url">Fallback base URL</Label>
                  <Input
                    id="fallback-base-url"
                    value={settings.fallbackBaseUrl}
                    onChange={(event) => setSettings({ ...settings, fallbackBaseUrl: event.target.value })}
                    placeholder="https://api.openai.com/v1"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="fallback-api-key">Fallback API key</Label>
                  <Input
                    id="fallback-api-key"
                    type="password"
                    value={fallbackApiKey}
                    onChange={(event) => setFallbackApiKey(event.target.value)}
                    placeholder={settings.hasFallbackApiKey ? "Leave blank to keep the current key" : "Paste the fallback API key"}
                  />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="fallback-model">Fallback model</Label>
                  <Input
                    id="fallback-model"
                    value={settings.fallbackModel}
                    onChange={(event) => setSettings({ ...settings, fallbackModel: event.target.value })}
                    placeholder="gpt-4o-mini"
                  />
                </div>
              </div>
            </section>

            {results.length > 0 && (
              <section className="space-y-2 rounded-2xl border border-border/70 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Connection test</p>
                <div className="space-y-2">
                  {results.map((result) => (
                    <div key={`${result.served}-${result.model}`} className="flex items-start justify-between gap-3 rounded-xl bg-muted/40 px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {result.served === "primary" ? "Primary" : "Fallback"} · {result.model || "not set"}
                        </p>
                        <p className="text-xs text-muted-foreground">{result.detail}</p>
                      </div>
                      <Badge variant={result.ok ? "default" : "outline"}>{result.ok ? `${result.ms} ms` : "failed"}</Badge>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        <DialogFooter>
          <div className="flex w-full items-center justify-between gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Close</Button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={test} disabled={testing || !settings}>
                {testing ? "Testing…" : "Test connection"}
              </Button>
              <Button onClick={save} disabled={saving || !settings}>
                {saving ? "Saving…" : "Save settings"}
              </Button>
            </div>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CreateAgentDialog({
  open,
  agents,
  initialKind = "chat",
  onOpenChange,
  onCreated,
}: {
  open: boolean
  agents: Agent[]
  initialKind?: "chat" | "call"
  onOpenChange: (open: boolean) => void
  onCreated: () => void
}) {
  const [step, setStep] = useState<Step>("Basics")
  const [agentKind, setAgentKind] = useState<"chat" | "call">(initialKind)
  const [callConfig, setCallConfig] = useState<AgentCallConfig>({
    enabled: false,
    session: "",
    agentId: "",
    baseUrl: "https://api.fish.audio",
  })
  const [name, setName] = useState("")
  const [model, setModel] = useState("")
  const [fallbackModel, setFallbackModel] = useState("")
  const [voice, setVoice] = useState("")
  const [prompt, setPrompt] = useState("")
  const [promptMode, setPromptMode] = useState<"builder" | "paste">("builder")
  const [questions, setQuestions] = useState<BuilderQuestion[]>([])
  const [questionIndex, setQuestionIndex] = useState(0)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [answer, setAnswer] = useState("")
  const [messages, setMessages] = useState<Array<{ role: "assistant" | "user"; text: string }>>([])
  const [skills, setSkills] = useState<DraftSkill[]>([])
  const [knowledge, setKnowledge] = useState<DraftKnowledge[]>([])
  const [skillName, setSkillName] = useState("")
  const [skillInstructions, setSkillInstructions] = useState("")
  const [knowledgeName, setKnowledgeName] = useState("")
  const [knowledgeKind, setKnowledgeKind] = useState<"text" | "file">("text")
  const [knowledgeContent, setKnowledgeContent] = useState("")
  const [knowledgeFile, setKnowledgeFile] = useState<File | null>(null)
  const [mcpTools, setMcpTools] = useState<McpToolInfo[]>([])
  const [selectedMcpTools, setSelectedMcpTools] = useState<string[]>([])
  const [reviewEnabled, setReviewEnabled] = useState(true)
  const [handoff, setHandoff] = useState<HandoffDraft>({
    enabled: false,
    session: "",
    admins: [],
    groupName: "",
    createIfMissing: true,
  })
  const [sessions, setSessions] = useState<string[]>([])
  const [webjsSessions, setWebjsSessions] = useState<string[]>([])
  const [chatSessions, setChatSessions] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)

  const currentQuestion = questions[questionIndex] ?? null

  useEffect(() => {
    if (!open) return
    queueMicrotask(() => {
      setStep("Basics")
      setAgentKind(initialKind)
      setCallConfig({ enabled: false, session: "", agentId: "", baseUrl: "https://api.fish.audio" })
      setName("")
      setModel("")
      setFallbackModel("")
      setVoice("")
      setPrompt("")
      setPromptMode("builder")
      setQuestions([])
      setQuestionIndex(0)
      setAnswers({})
      setAnswer("")
      setMessages([])
      setSkills([])
      setKnowledge([])
      setSkillName("")
      setSkillInstructions("")
      setKnowledgeName("")
      setKnowledgeKind("text")
      setKnowledgeContent("")
      setKnowledgeFile(null)
      setSelectedMcpTools([])
      setReviewEnabled(true)
      setHandoff({ enabled: false, session: "", admins: [], groupName: "", createIfMissing: true })
      setChatSessions([])
      setBusy(false)
      setSaving(false)
    })
    void api
      .getSessions()
      .then((list) => {
        setSessions(list.map((session) => session.name))
        setWebjsSessions(
          list
            .filter((session) => String(session.config?.engine ?? "").toUpperCase() === "WEBJS")
            .map((session) => session.name),
        )
      })
      .catch(() => {
        setSessions([])
        setWebjsSessions([])
      })
    void agentApi
      .mcpTools()
      .then((catalog) => setMcpTools(catalog.tools))
      .catch(() => toast.error("Could not load the tool catalogue"))
    void agentApi
      .builderQuestions()
      .then((list) => {
        setQuestions(list)
        const first = list[0]
        if (first) {
          setMessages([
            { role: "assistant", text: "I’ll help you build the agent prompt. Answer a few short questions." },
            { role: "assistant", text: first.question },
          ])
        }
      })
      .catch(() => toast.error("Could not load the prompt builder"))
  }, [open, initialKind])

  const stepsForKind = agentKind === "call" ? CALL_STEPS : STEPS

  const goNext = () => {
    const index = stepsForKind.indexOf(step)
    if (index < stepsForKind.length - 1) setStep(stepsForKind[index + 1])
  }

  const goBack = () => {
    const index = stepsForKind.indexOf(step)
    if (index > 0) setStep(stepsForKind[index - 1])
  }

  const sendAnswer = async () => {
    if (!currentQuestion || !answer.trim()) return
    const nextAnswers = { ...answers, [currentQuestion.id]: answer.trim() }
    setAnswers(nextAnswers)
    setMessages((current) => [...current, { role: "user", text: answer.trim() }])
    setAnswer("")
    setBusy(true)
    try {
      const result = await agentApi.builderNext(nextAnswers)
      setPrompt(result.prompt)
      if (result.next) {
        const nextIndex = questions.findIndex((question) => question.id === result.next?.id)
        setQuestionIndex(nextIndex >= 0 ? nextIndex : questionIndex + 1)
        setMessages((current) => [...current, { role: "assistant", text: result.next!.question }])
      } else {
        setQuestionIndex(questions.length)
        setMessages((current) => [
          ...current,
          { role: "assistant", text: "That’s everything I need. I’ve drafted the prompt below — you can edit it." },
        ])
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not build the prompt")
    } finally {
      setBusy(false)
    }
  }

  const addSkill = () => {
    if (!skillName.trim() || !skillInstructions.trim()) {
      toast.error("Give the skill a name and instructions")
      return
    }
    setSkills((current) => [
      ...current,
      { name: skillName.trim(), description: "", instructions: skillInstructions.trim(), enabled: true },
    ])
    setSkillName("")
    setSkillInstructions("")
  }

  const addKnowledge = () => {
    if (knowledgeKind === "text") {
      if (!knowledgeName.trim() || !knowledgeContent.trim()) {
        toast.error("Give the source a name and content")
        return
      }
      setKnowledge((current) => [
        ...current,
        { name: knowledgeName.trim(), kind: "text", content: knowledgeContent.trim() },
      ])
    } else {
      if (!knowledgeFile) {
        toast.error("Choose a document to upload")
        return
      }
      setKnowledge((current) => [
        ...current,
        {
          name: knowledgeName.trim() || knowledgeFile.name.replace(/\.[^.]+$/, ""),
          kind: "file",
          content: "",
          file: knowledgeFile,
        },
      ])
      setKnowledgeFile(null)
    }
    setKnowledgeName("")
    setKnowledgeContent("")
  }

  const create = async () => {
    if (!name.trim()) {
      toast.error("The agent needs a name")
      setStep("Basics")
      return
    }
    if (handoff.enabled && (!handoff.session.trim() || handoff.admins.length === 0)) {
      toast.error("Choose a handoff session and add at least one admin")
      setStep("Handoff")
      return
    }
    if (agentKind === "call" && (!callConfig.session.trim() || !callConfig.agentId.trim())) {
      toast.error("Choose a call session and enter the provider's agent ID")
      setStep("Basics")
      return
    }
    if (
      agentKind === "call" &&
      agents.some(
        (other) =>
          readAgentCall(other.settings).session === callConfig.session.trim() &&
          readAgentCall(other.settings).enabled,
      )
    ) {
      toast.error("That call session already has a call agent")
      setStep("Basics")
      return
    }
    setSaving(true)
    try {
      const textKnowledge = knowledge.filter((source) => source.kind === "text")
      const fileKnowledge = knowledge.filter((source) => source.kind === "file" && source.file)
      const created = await agentApi.create({
        name: name.trim(),
        // Call agents are configured at the provider; BunWa stores the link only.
        prompt: agentKind === "call" ? "" : prompt.trim(),
        model: agentKind === "call" ? null : model.trim() || null,
        fallbackModel: agentKind === "call" ? null : fallbackModel.trim() || null,
        voice: agentKind === "call" ? null : voice.trim() || null,
        settings: {
          reviewEnabled,
          chat: {
            enabled: agentKind === "chat" && chatSessions.length > 0,
            sessions: agentKind === "chat" ? chatSessions : [],
            session: agentKind === "chat" ? (chatSessions[0] ?? "") : "",
          },
          ...(agentKind === "call"
            ? {
                call: {
                  enabled: true,
                  session: callConfig.session.trim(),
                  agentId: callConfig.agentId.trim(),
                  baseUrl: callConfig.baseUrl.trim(),
                },
              }
            : {}),
          mcp: {
            enabled: agentKind === "chat" && selectedMcpTools.length > 0,
            allowedTools: agentKind === "chat" ? selectedMcpTools : [],
            deniedTools: [],
            destructiveOps: false,
            session: agentKind === "chat" ? (chatSessions[0] ?? null) : null,
          },
          ...(agentKind === "chat" && (handoff.enabled || handoff.admins.length > 0)
            ? {
                handoff: {
                  enabled: handoff.enabled,
                  session: handoff.session.trim(),
                  admins: handoff.admins,
                  groupName: handoff.groupName.trim(),
                  createIfMissing: handoff.createIfMissing,
                },
              }
            : {}),
        },
        skills: skills.map((skill) => ({
          name: skill.name,
          description: skill.description,
          instructions: skill.instructions,
          enabled: skill.enabled,
        })),
        knowledge: textKnowledge.map((source) => ({
          name: source.name,
          kind: "text" as const,
          content: source.content,
        })),
      })

      let uploaded = 0
      for (const source of fileKnowledge) {
        try {
          await agentApi.uploadKnowledge(created.id, source.file!, source.name)
          uploaded += 1
        } catch (error) {
          toast.error(
            `${source.name}: ${error instanceof Error ? error.message : "could not index the document"}`,
          )
        }
      }
      toast.success(uploaded > 0 ? `Agent created · ${uploaded} document${uploaded === 1 ? "" : "s"} indexed` : "Agent created")
      onOpenChange(false)
      onCreated()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create the agent")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] max-w-5xl overflow-hidden p-0">
        <div className="flex max-h-[92dvh] flex-col">
          <DialogHeader className="border-b border-border/70 px-6 py-4">
            <DialogTitle>Create an agent</DialogTitle>
            <DialogDescription>
              Build the prompt, add skills, and attach knowledge before the agent goes live.
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center gap-1 overflow-x-auto border-b border-border/70 px-6 py-3">
            {stepsForKind.map((label, index, list) => {
              const active = step === label
              const complete = list.indexOf(step) > index
              return (
                <div key={label} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setStep(label)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                      active
                        ? "bg-primary-strong text-primary-foreground"
                        : complete
                          ? "bg-primary/10 text-primary"
                          : "text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    <span className="grid size-4 place-items-center rounded-full border border-current text-[10px]">
                      {complete ? <Check className="size-2.5" /> : index + 1}
                    </span>
                    {label}
                  </button>
                  {index < list.length - 1 && <ChevronRight className="size-3.5 text-muted-foreground/50" />}
                </div>
              )
            })}
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5">
            {step === "Basics" && (
              <div className="grid gap-5 md:grid-cols-2">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/70 bg-muted/20 p-4 md:col-span-2">
                  <div>
                    <p className="text-sm font-medium">Agent type</p>
                    <p className="text-xs text-muted-foreground">
                      Chat agents answer WhatsApp messages. Call agents are linked to a call session and a hosted agent ID.
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={agentKind === "chat" ? "default" : "outline"}
                      onClick={() => setAgentKind("chat")}
                    >
                      Chat agent
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={agentKind === "call" ? "default" : "outline"}
                      onClick={() => setAgentKind("call")}
                    >
                      Call agent
                    </Button>
                  </div>
                </div>
                <div className="space-y-2 md:col-span-2">
                  <Label htmlFor="agent-name">Agent name</Label>
                  <Input id="agent-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Vei’s Support" />
                </div>
                {agentKind === "chat" && (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="agent-model">Model</Label>
                      <ModelSelect id="agent-model" value={model} onChange={setModel} />
                      <p className="text-xs text-muted-foreground">Leave blank to use the platform default.</p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="agent-fallback-model">Fallback model</Label>
                      <ModelSelect id="agent-fallback-model" value={fallbackModel} onChange={setFallbackModel} fallback />
                      <p className="text-xs text-muted-foreground">Used when the primary model fails or times out.</p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="agent-voice">Voice</Label>
                      <Input id="agent-voice" value={voice} onChange={(event) => setVoice(event.target.value)} placeholder="Aoede" />
                      <p className="text-xs text-muted-foreground">Used for live calls when the call agent is enabled.</p>
                    </div>
                  </>
                )}
                {agentKind === "chat" ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/70 bg-muted/20 p-4 md:col-span-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">Reply sessions</p>
                      <p className="text-xs text-muted-foreground">
                        The WhatsApp accounts this agent answers on. Pick one or more numbers.
                      </p>
                    </div>
                    <AgentSessionsPicker
                      value={chatSessions}
                      options={sessions.map((name) => {
                        const owner = agents.find((other) => readAgentSessions(other.settings).includes(name))
                        return { name, owner: owner?.name ?? null }
                      })}
                      onToggle={(name) =>
                        setChatSessions((current) =>
                          current.includes(name) ? current.filter((item) => item !== name) : [...current, name],
                        )
                      }
                    />
                  </div>
                ) : (
                  <div className="grid gap-3 rounded-2xl border border-border/70 bg-muted/20 p-4 md:col-span-2 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="new-call-session">Call session</Label>
                      <Select
                        value={callConfig.session || "__none__"}
                        onValueChange={(value) =>
                          setCallConfig({ ...callConfig, session: value === "__none__" ? "" : value })
                        }
                      >
                        <SelectTrigger id="new-call-session" className="w-full">
                          <SelectValue placeholder="Choose a session" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">Choose a session</SelectItem>
                          {webjsSessions.map((name) => (
                            <SelectItem key={name} value={name}>{name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="new-call-base-url">Base URL</Label>
                      <Input
                        id="new-call-base-url"
                        value={callConfig.baseUrl}
                        onChange={(event) => setCallConfig({ ...callConfig, baseUrl: event.target.value })}
                        placeholder="https://api.fish.audio"
                      />
                    </div>
                    <div className="space-y-2 sm:col-span-2">
                      <Label htmlFor="new-call-agent-id">Call agent ID</Label>
                      <Input
                        id="new-call-agent-id"
                        value={callConfig.agentId}
                        onChange={(event) => setCallConfig({ ...callConfig, agentId: event.target.value })}
                        placeholder="Hosted agent ID from Fish, ElevenLabs or Google"
                      />
                      <p className="text-xs text-muted-foreground">
                        The prompt, voice, model and tools are configured in the provider console. Call agents are available only for WEBJS sessions.
                      </p>
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between rounded-2xl border border-border/70 bg-muted/20 p-4 md:col-span-2">
                  <div>
                    <p className="text-sm font-medium">Ask for a review before the conversation closes</p>
                    <p className="text-xs text-muted-foreground">Sends a short rating prompt 10 seconds before the session ends. Can be toggled per conversation.</p>
                  </div>
                  <Switch checked={reviewEnabled} onCheckedChange={setReviewEnabled} />
                </div>
              </div>
            )}

            {step === "Prompt" && (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  <Button variant={promptMode === "builder" ? "default" : "outline"} size="sm" onClick={() => setPromptMode("builder")}>
                    <Sparkles className="size-4" /> Build with questions
                  </Button>
                  <Button variant={promptMode === "paste" ? "default" : "outline"} size="sm" onClick={() => setPromptMode("paste")}>
                    <MessageSquare className="size-4" /> Paste a prompt
                  </Button>
                </div>
                {promptMode === "builder" ? (
                  <BuilderChat
                    messages={messages}
                    question={currentQuestion}
                    answer={answer}
                    onAnswerChange={setAnswer}
                    onSend={sendAnswer}
                    onUsePrompt={() => setPromptMode("paste")}
                    prompt={prompt}
                    busy={busy}
                  />
                ) : (
                  <div className="space-y-2">
                    <Label htmlFor="agent-prompt">System prompt</Label>
                    <Textarea
                      id="agent-prompt"
                      value={prompt}
                      onChange={(event) => setPrompt(event.target.value)}
                      className="min-h-[24rem] font-mono text-xs leading-relaxed"
                      placeholder="You are…"
                    />
                    <p className="text-xs text-muted-foreground">
                      This is the base prompt. Enabled skills are appended automatically when the agent runs.
                    </p>
                  </div>
                )}
              </div>
            )}

            {step === "Skills" && (
              <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr]">
                <div className="space-y-3">
                  <SectionHeading title="Add a skill" description="A skill is a focused instruction the agent can use when the task calls for it." />
                  <div className="space-y-2">
                    <Label htmlFor="skill-name">Name</Label>
                    <Input id="skill-name" value={skillName} onChange={(event) => setSkillName(event.target.value)} placeholder="Order lookup" />
                    <p className="text-xs text-muted-foreground">A short label the agent will see.</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="skill-instructions">Instructions</Label>
                    <Textarea
                      id="skill-instructions"
                      value={skillInstructions}
                      onChange={(event) => setSkillInstructions(event.target.value)}
                      className="min-h-32"
                      placeholder="Ask for the order number, then check the order table…"
                    />
                    <p className="text-xs text-muted-foreground">Be specific. This text is appended to the prompt when the skill is enabled.</p>
                  </div>
                  <Button onClick={addSkill} className="w-full">
                    <Plus className="size-4" /> Add skill
                  </Button>
                  <div className="flex items-center gap-2 py-1">
                    <Separator className="flex-1" />
                    <span className="text-[11px] uppercase tracking-wide text-muted-foreground">or import</span>
                    <Separator className="flex-1" />
                  </div>
                  <SkillImportButton
                    onImported={(parsed) =>
                      setSkills((current) => [
                        ...current,
                        ...parsed.map((skill) => ({
                          name: skill.name,
                          description: skill.description,
                          instructions: skill.instructions,
                          enabled: true,
                        })),
                      ])
                    }
                  />
                </div>
                <div className="space-y-2">
                  <SectionHeading title={`Skills (${skills.length})`} description="These will be appended to the agent prompt." />
                  {skills.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-border/70 p-6 text-center text-sm text-muted-foreground">
                      No skills yet.
                    </div>
                  ) : (
                    skills.map((skill, index) => (
                      <div key={`${skill.name}-${index}`} className="rounded-2xl border border-border/70 bg-card/70 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-medium">{skill.name}</p>
                            <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{skill.instructions}</p>
                          </div>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => setSkills((current) => current.filter((_, i) => i !== index))}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {step === "Knowledge" && (
              <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr]">
                <div className="space-y-3">
                  <SectionHeading
                    title="Add knowledge"
                    description="Paste text or upload a document. Documents are indexed after the agent is created."
                  />
                  <div className="space-y-2">
                    <Label htmlFor="knowledge-name">Name</Label>
                    <Input id="knowledge-name" value={knowledgeName} onChange={(event) => setKnowledgeName(event.target.value)} placeholder="Refund policy" />
                    <p className="text-xs text-muted-foreground">A label for this source.</p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant={knowledgeKind === "text" ? "default" : "outline"} size="sm" onClick={() => setKnowledgeKind("text")}>
                      <FileText className="size-4" /> Paste text
                    </Button>
                    <Button variant={knowledgeKind === "file" ? "default" : "outline"} size="sm" onClick={() => setKnowledgeKind("file")}>
                      <Upload className="size-4" /> Upload document
                    </Button>
                  </div>
                  {knowledgeKind === "text" ? (
                    <div className="space-y-2">
                      <Label htmlFor="knowledge-content">Content</Label>
                      <Textarea
                        id="knowledge-content"
                        value={knowledgeContent}
                        onChange={(event) => setKnowledgeContent(event.target.value)}
                        className="min-h-32"
                        placeholder="Paste the source text…"
                      />
                      <p className="text-xs text-muted-foreground">The text is split into chunks and embedded locally.</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Label htmlFor="knowledge-file">Document</Label>
                      <Input
                        id="knowledge-file"
                        type="file"
                        accept=".pdf,.docx,.txt,.md,.markdown,.csv,.json"
                        onChange={(event) => setKnowledgeFile(event.target.files?.[0] ?? null)}
                      />
                      <p className="text-xs text-muted-foreground">
                        PDF, DOCX, TXT, Markdown, CSV, or JSON · up to 10 MB. Scanned PDFs need OCR and are not supported yet.
                      </p>
                      {knowledgeFile && (
                        <p className="text-xs text-muted-foreground">
                          Selected: <span className="font-medium text-foreground">{knowledgeFile.name}</span> ·{" "}
                          {(knowledgeFile.size / 1024).toFixed(0)} KB
                        </p>
                      )}
                    </div>
                  )}
                  <Button onClick={addKnowledge} className="w-full">
                    <Plus className="size-4" /> {knowledgeKind === "text" ? "Add text" : "Add document"}
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    After the agent is created, open its Knowledge tab to inspect every chunk the embedding model made.
                  </p>
                </div>
                <div className="space-y-2">
                  <SectionHeading title={`Knowledge (${knowledge.length})`} description="Sources attached to this agent." />
                  {knowledge.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-border/70 p-6 text-center text-sm text-muted-foreground">
                      No knowledge sources yet.
                    </div>
                  ) : (
                    knowledge.map((source, index) => (
                      <div key={`${source.name}-${index}`} className="rounded-2xl border border-border/70 bg-card/70 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <p className="truncate text-sm font-medium">{source.name}</p>
                              <Badge variant="outline">{source.kind}</Badge>
                            </div>
                            <p className="mt-1 line-clamp-2 break-all text-xs text-muted-foreground">
                              {source.kind === "file"
                                ? `${source.file?.name ?? "Document"} · indexes when you create the agent`
                                : source.content}
                            </p>
                          </div>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => setKnowledge((current) => current.filter((_, i) => i !== index))}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {step === "Tools" && (
              <div className="space-y-4">
                <SectionHeading
                  title="Tools the voice agent may call"
                  description="Chat replies use the prompt, skills and knowledge. These are extra actions for the live voice agent — it can only use what you tick here."
                />
                <McpSkillPicker
                  tools={mcpTools}
                  selected={selectedMcpTools}
                  onToggle={(name, checked) =>
                    setSelectedMcpTools((current) =>
                      checked ? [...current, name] : current.filter((tool) => tool !== name),
                    )
                  }
                  onToggleAll={(checked) =>
                    setSelectedMcpTools(checked ? mcpTools.map((tool) => tool.name) : [])
                  }
                  compact
                />
              </div>
            )}

            {step === "Handoff" && (
              <div className="max-w-3xl space-y-4">
                <SectionHeading
                  title="Human handoff"
                  description="The group is found by its exact name or created the first time an agent needs it."
                />
                <HandoffFields
                  value={handoff}
                  onChange={setHandoff}
                  agentName={name}
                  sessions={sessions}
                />
              </div>
            )}

            {step === "Review" && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-border/70 bg-muted/20 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-heading text-lg font-semibold">{name || "Untitled agent"}</h3>
                    <Badge variant="outline">draft</Badge>
                    <Badge variant="secondary">{agentKind === "call" ? "Call agent" : "Chat agent"}</Badge>
                  </div>
                  {agentKind === "call" ? (
                    <p className="mt-1 text-sm text-muted-foreground">
                      {callConfig.session || "No call session"} · {callConfig.agentId || "No agent ID"} ·{" "}
                      {callConfig.baseUrl || "https://api.fish.audio"}
                    </p>
                  ) : (
                    <p className="mt-1 text-sm text-muted-foreground">
                      {model || "Default model"} {fallbackModel ? `· fallback ${fallbackModel}` : ""} {voice ? `· ${voice}` : ""}
                    </p>
                  )}
                </div>
                {agentKind === "call" ? (
                  <div className="space-y-3 rounded-2xl border border-border/70 p-4 text-sm">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Provider-side configuration</p>
                    <p className="text-muted-foreground">
                      The prompt, voice, language, model and tools live in Fish Audio, ElevenLabs or Google. Nothing else is stored in BunWa.
                    </p>
                    <div className="flex flex-wrap gap-x-6 gap-y-2">
                      <span><span className="text-muted-foreground">Call session:</span> {callConfig.session || "—"}</span>
                      <span><span className="text-muted-foreground">Base URL:</span> {callConfig.baseUrl || "—"}</span>
                      <span className="break-all"><span className="text-muted-foreground">Agent ID:</span> {callConfig.agentId || "—"}</span>
                    </div>
                  </div>
                ) : null}
                <div className={`grid gap-3 sm:grid-cols-5 ${agentKind === "call" ? "hidden" : ""}`}>
                  <StatCard label="Skills" value={String(skills.length)} />
                  <StatCard label="Knowledge" value={String(knowledge.length)} />
                  <StatCard label="Tools" value={String(selectedMcpTools.length)} />
                  <StatCard label="Reviews" value={reviewEnabled ? "On" : "Off"} hint="10s before close" />
                  <StatCard label="Handoff" value={handoff.enabled ? "On" : "Off"} hint={handoff.enabled ? `${handoff.admins.length} admin${handoff.admins.length === 1 ? "" : "s"}` : "No group"} />
                </div>
                <div className={`rounded-2xl border border-border/70 p-4 ${agentKind === "call" ? "hidden" : ""}`}>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Prompt preview</p>
                  <pre className="max-h-64 overflow-auto whitespace-pre-wrap font-sans text-sm leading-relaxed">
                    {prompt || "No prompt yet. Go back to the Prompt step."}
                  </pre>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="border-t border-border/70 px-6 py-4">
            <div className="flex w-full items-center justify-between gap-2">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
              <div className="flex gap-2">
                {step !== "Basics" && <Button variant="outline" onClick={goBack}>Back</Button>}
                {step !== stepsForKind[stepsForKind.length - 1] ? (
                  <Button onClick={goNext}>Next <ChevronRight className="size-4" /></Button>
                ) : (
                  <Button onClick={create} disabled={saving}>
                    {saving ? "Creating…" : "Create agent"}
                  </Button>
                )}
              </div>
            </div>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function AgentDetailDialog({
  agent,
  agents,
  tab,
  onTabChange,
  onOpenChange,
  onChanged,
}: {
  agent: Agent | null
  agents: Agent[]
  tab: string
  onTabChange: (tab: string) => void
  onOpenChange: (open: boolean) => void
  onChanged: () => void
}) {
  const [skills, setSkills] = useState<AgentSkill[]>([])
  const [knowledge, setKnowledge] = useState<KnowledgeSource[]>([])
  const [analytics, setAnalytics] = useState<AgentAnalytics | null>(null)
  const [events, setEvents] = useState<AgentEvent[]>([])
  const [prompt, setPrompt] = useState("")
  const [model, setModel] = useState("")
  const [fallbackModel, setFallbackModel] = useState("")
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [skillName, setSkillName] = useState("")
  const [skillInstructions, setSkillInstructions] = useState("")
  const [knowledgeName, setKnowledgeName] = useState("")
  const [knowledgeKind, setKnowledgeKind] = useState<"text" | "file">("text")
  const [knowledgeContent, setKnowledgeContent] = useState("")
  const [knowledgeFile, setKnowledgeFile] = useState<File | null>(null)
  const [knowledgeBusy, setKnowledgeBusy] = useState(false)
  const [chunksOpen, setChunksOpen] = useState(false)
  const [chunkSource, setChunkSource] = useState<KnowledgeSource | null>(null)
  const [mcpTools, setMcpTools] = useState<McpToolInfo[]>([])
  const [selectedMcpTools, setSelectedMcpTools] = useState<string[]>([])
  const [mcpEnabled, setMcpEnabled] = useState(false)
  const [mcpSession, setMcpSession] = useState("")
  const [chatSessions, setChatSessions] = useState<string[]>([])
  const [callConfig, setCallConfig] = useState<AgentCallConfig>({
    enabled: false,
    session: "",
    agentId: "",
    baseUrl: "https://api.fish.audio",
  })
  const [handoff, setHandoff] = useState<HandoffDraft>({
    enabled: false,
    session: "",
    admins: [],
    groupName: "",
    createIfMissing: true,
  })
  const [handoffGroup, setHandoffGroup] = useState<HandoffGroupState>({
    groupId: null,
    groupName: null,
    resolvedAt: null,
    lastError: null,
  })
  const [sessionOptions, setSessionOptions] = useState<string[]>([])
  const [webjsSessionOptions, setWebjsSessionOptions] = useState<string[]>([])
  const [handoffBusy, setHandoffBusy] = useState(false)
  const [agentKey, setAgentKey] = useState<string | null>(null)
  const [agentKeyMeta, setAgentKeyMeta] = useState<{
    hasApiKey: boolean
    canRevealKey: boolean
    prefix: string | null
    createdAt: string | null
  }>({ hasApiKey: false, canRevealKey: false, prefix: null, createdAt: null })
  const [agentKeyBusy, setAgentKeyBusy] = useState(false)
  const isCallAgent = agent ? readAgentSessions(agent.settings).length === 0 : false

  useEffect(() => {
    if (!agent) return
    queueMicrotask(() => {
      setPrompt(agent.prompt)
      setModel(agent.model ?? "")
      setFallbackModel(agent.fallbackModel ?? "")
      setLoading(true)
    })
    Promise.all([
      agentApi.listSkills(agent.id),
      agentApi.listKnowledge(agent.id),
      agentApi.analytics(agent.id),
      agentApi.events({ agentId: agent.id, limit: 20 }),
      agentApi.mcpTools(),
      agentApi.agentMcp(agent.id),
    ])
      .then(([skillList, knowledgeList, stats, eventList, toolCatalog, mcpConfig]) => {
        setSkills(skillList)
        setKnowledge(knowledgeList)
        setAnalytics(stats)
        setEvents(eventList)
        setMcpTools(toolCatalog.tools)
        setSelectedMcpTools(normalizeMcpSelection(mcpConfig.allowedTools, toolCatalog.tools))
        setMcpEnabled(mcpConfig.enabled)
        setMcpSession(mcpConfig.session ?? "")
        setChatSessions(readAgentSessions(agent.settings))
        setCallConfig(readAgentCall(agent.settings))
        setAgentKey(null)
        setAgentKeyMeta({
          hasApiKey: mcpConfig.hasApiKey === true,
          canRevealKey: mcpConfig.canRevealKey === true,
          prefix: mcpConfig.apiKeyPrefix ?? null,
          createdAt: mcpConfig.apiKeyCreatedAt ?? null,
        })
        setHandoff(handoffDraftFromSettings(agent.settings))
        setHandoffGroup(handoffGroupStateFromSettings(agent.settings))
      })
      .catch(() => toast.error("Could not load agent details"))
      .finally(() => setLoading(false))
    void api
      .getSessions()
      .then((list) => {
        setSessionOptions(list.map((session) => session.name))
        setWebjsSessionOptions(
          list
            .filter((session) => String(session.config?.engine ?? "").toUpperCase() === "WEBJS")
            .map((session) => session.name),
        )
      })
      .catch(() => {
        setSessionOptions([])
        setWebjsSessionOptions([])
      })
  }, [agent])

  const savePrompt = async () => {
    if (!agent) return
    setSaving(true)
    try {
      await agentApi.update(agent.id, { prompt })
      toast.success("Prompt saved")
      onChanged()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the prompt")
    } finally {
      setSaving(false)
    }
  }

  const saveModel = async () => {
    if (!agent) return
    setSaving(true)
    try {
      await agentApi.update(agent.id, {
        model: model.trim() || null,
        fallbackModel: fallbackModel.trim() || null,
      })
      toast.success("Model settings saved")
      onChanged()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the model settings")
    } finally {
      setSaving(false)
    }
  }

  const saveCall = async () => {
    if (!agent) return
    const conflict = agents.find(
      (other) =>
        other.id !== agent.id &&
        readAgentCall(other.settings).enabled &&
        readAgentCall(other.settings).session === callConfig.session.trim() &&
        callConfig.session.trim(),
    )
    if (conflict) {
      toast.error(`${conflict.name} already answers calls on ${callConfig.session}`)
      return
    }
    setSaving(true)
    try {
      await agentApi.update(agent.id, {
        settings: {
          ...agent.settings,
          call: {
            enabled: Boolean(callConfig.session.trim() && callConfig.agentId.trim()),
            session: callConfig.session.trim(),
            agentId: callConfig.agentId.trim(),
            baseUrl: callConfig.baseUrl.trim(),
          },
        },
      })
      toast.success("Call agent settings saved")
      onChanged()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the call agent")
    } finally {
      setSaving(false)
    }
  }

  const saveTools = async () => {
    if (!agent) return
    setSaving(true)
    try {
      await agentApi.updateAgentMcp(agent.id, {
        enabled: mcpEnabled,
        allowedTools: selectedMcpTools,
        deniedTools: [],
        destructiveOps: false,
        session: mcpSession.trim() || chatSessions[0] || null,
      })
      toast.success("Tool settings saved")
      onChanged()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the tool settings")
    } finally {
      setSaving(false)
    }
  }

  const saveHandoff = async () => {
    if (!agent) return
    setHandoffBusy(true)
    try {
      const updated = await agentApi.update(agent.id, {
        settings: {
          ...agent.settings,
          handoff: {
            enabled: handoff.enabled,
            session: handoff.session.trim(),
            admins: handoff.admins,
            groupName: handoff.groupName.trim(),
            createIfMissing: handoff.createIfMissing,
          },
        },
      })
      setHandoff(handoffDraftFromSettings(updated.settings))
      setHandoffGroup(handoffGroupStateFromSettings(updated.settings))
      toast.success(
        handoff.enabled && handoff.admins.length
          ? "Handoff saved; checking the group"
          : "Handoff settings saved",
      )
      onChanged()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save handoff settings")
    } finally {
      setHandoffBusy(false)
    }
  }

  const resolveHandoff = async () => {
    if (!agent) return
    setHandoffBusy(true)
    try {
      const result = await agentApi.handoffGroup(agent.id, {
        enabled: handoff.enabled,
        session: handoff.session.trim(),
        admins: handoff.admins,
        groupName: handoff.groupName.trim(),
        createIfMissing: handoff.createIfMissing,
      })
      setHandoff(handoffDraftFromSettings(result.agent.settings))
      setHandoffGroup(handoffGroupStateFromSettings(result.agent.settings))
      if (result.handoff?.ok) {
        toast.success(
          result.handoff.created
            ? `Handoff group created${result.handoff.warnings.length ? " with warnings" : ""}`
            : `Found handoff group${result.handoff.warnings.length ? " with warnings" : ""}`,
        )
      } else {
        toast.error(result.handoff?.error || "Could not resolve the handoff group")
      }
      onChanged()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not resolve the handoff group")
    } finally {
      setHandoffBusy(false)
    }
  }

  const generateAgentKey = async () => {
    if (!agent) return
    setAgentKeyBusy(true)
    try {
      const result = await agentApi.generateAgentMcpKey(agent.id)
      setAgentKey(result.key)
      setAgentKeyMeta({ hasApiKey: true, canRevealKey: true, prefix: result.prefix, createdAt: result.createdAt })
      toast.success("Agent tool key generated")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not generate the agent key")
    } finally {
      setAgentKeyBusy(false)
    }
  }

  const revealAgentKey = async () => {
    if (!agent) return
    setAgentKeyBusy(true)
    try {
      const result = await agentApi.revealAgentMcpKey(agent.id)
      setAgentKey(result.key)
      setAgentKeyMeta((current) => ({ ...current, hasApiKey: true, canRevealKey: true, prefix: result.prefix ?? current.prefix }))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not reveal the agent key")
    } finally {
      setAgentKeyBusy(false)
    }
  }

  const revokeAgentKey = async () => {
    if (!agent) return
    setAgentKeyBusy(true)
    try {
      await agentApi.deleteAgentMcpKey(agent.id)
      setAgentKey(null)
      setAgentKeyMeta({ hasApiKey: false, canRevealKey: false, prefix: null, createdAt: null })
      toast.success("Agent tool key revoked")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not revoke the agent key")
    } finally {
      setAgentKeyBusy(false)
    }
  }

  const addSkill = async () => {
    if (!agent || !skillName.trim() || !skillInstructions.trim()) return
    try {
      const skill = await agentApi.addSkill(agent.id, {
        name: skillName.trim(),
        instructions: skillInstructions.trim(),
      })
      setSkills((current) => [...current, skill])
      setSkillName("")
      setSkillInstructions("")
      toast.success("Skill added")
      onChanged()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add the skill")
    }
  }

  /** Imported drafts are saved one by one so a partial failure keeps what worked. */
  const importSkills = async (parsed: ParsedSkillDraft[]) => {
    if (!agent) return
    const added: AgentSkill[] = []
    try {
      for (const skill of parsed) {
        added.push(
          await agentApi.addSkill(agent.id, {
            name: skill.name,
            description: skill.description,
            instructions: skill.instructions,
          }),
        )
      }
    } finally {
      if (added.length) {
        setSkills((current) => [...current, ...added])
        onChanged()
      }
    }
  }

  const removeSkill = async (skillId: string) => {
    if (!agent) return
    try {
      await agentApi.removeSkill(agent.id, skillId)
      setSkills((current) => current.filter((skill) => skill.id !== skillId))
      toast.success("Skill removed")
      onChanged()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove the skill")
    }
  }

  const addKnowledge = async () => {
    if (!agent) return
    if (knowledgeKind === "text" && (!knowledgeName.trim() || !knowledgeContent.trim())) {
      toast.error("Give the source a name and content")
      return
    }
    if (knowledgeKind === "file" && !knowledgeFile) {
      toast.error("Choose a document to upload")
      return
    }
    setKnowledgeBusy(true)
    try {
      const source =
        knowledgeKind === "text"
          ? await agentApi.addKnowledge(agent.id, {
              name: knowledgeName.trim(),
              kind: "text",
              content: knowledgeContent.trim(),
            })
          : await agentApi.uploadKnowledge(
              agent.id,
              knowledgeFile!,
              knowledgeName.trim() || knowledgeFile!.name.replace(/\.[^.]+$/, ""),
            )
      setKnowledge((current) => [...current, source])
      setKnowledgeName("")
      setKnowledgeContent("")
      setKnowledgeFile(null)
      toast.success(
        source.status === "ready"
          ? `Knowledge indexed · ${source.chunkCount} chunk${source.chunkCount === 1 ? "" : "s"}`
          : "Knowledge source added",
      )
      onChanged()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add the knowledge source")
    } finally {
      setKnowledgeBusy(false)
    }
  }

  const removeKnowledge = async (sourceId: string) => {
    if (!agent) return
    try {
      await agentApi.removeKnowledge(agent.id, sourceId)
      setKnowledge((current) => current.filter((source) => source.id !== sourceId))
      toast.success("Knowledge source removed")
      onChanged()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove the knowledge source")
    }
  }

  const sessionChoices = sessionOptions.map((name) => {
    const owner = agents.find(
      (other) => other.id !== agent?.id && readAgentSessions(other.settings).includes(name),
    )
    return { name, owner: owner?.name ?? null }
  })

  /** Header changes persist immediately; a failed write rolls the chips back. */
  const toggleChatSession = async (name: string) => {
    if (!agent) return
    const adding = !chatSessions.includes(name)
    if (adding) {
      const owner = agents.find(
        (other) => other.id !== agent.id && readAgentSessions(other.settings).includes(name),
      )
      if (owner) {
        toast.error(`${owner.name} already answers on ${name}`)
        return
      }
    }
    const next = adding ? [...chatSessions, name] : chatSessions.filter((item) => item !== name)
    const previous = chatSessions
    setChatSessions(next)
    try {
      const latest = await agentApi.get(agent.id)
      const currentChat =
        latest.settings?.chat && typeof latest.settings.chat === "object" && !Array.isArray(latest.settings.chat)
          ? (latest.settings.chat as Record<string, unknown>)
          : {}
      await agentApi.update(agent.id, {
        settings: {
          ...latest.settings,
          chat: {
            ...currentChat,
            enabled: next.length > 0,
            sessions: next,
            // Keep the legacy field in sync for older readers.
            session: next[0] ?? "",
          },
        },
      })
      toast.success(next.length ? `Replies on ${next.join(", ")}` : "Replies off")
      onChanged()
    } catch (error) {
      setChatSessions(previous)
      toast.error(error instanceof Error ? error.message : "Could not save the reply sessions")
    }
  }

  return (
    <Dialog open={Boolean(agent)} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] max-w-5xl overflow-hidden p-0">
        <div className="flex max-h-[92dvh] flex-col">
          <DialogHeader className="border-b border-border/70 px-6 py-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle>{agent?.name}</DialogTitle>
                  {agent && <StatusBadge status={agent.status} />}
                  {agent?.engaged && <AgentEngagedBadge engaged={agent.engaged} />}
                  {agent && chatSessions.length > 0 && (
                    <AgentSessionsPicker
                      value={chatSessions}
                      options={sessionChoices}
                      onToggle={(name) => void toggleChatSession(name)}
                    />
                  )}
                </div>
                <DialogDescription>
                  {isCallAgent
                    ? callConfig.session
                      ? `Call agent · ${callConfig.session}${callConfig.agentId ? ` · ${callConfig.agentId}` : ""}`
                      : "Call agent · not linked"
                    : `${agent?.model || "Default model"}${agent?.fallbackModel ? ` · fallback ${agent.fallbackModel}` : ""}${agent?.voice ? ` · ${agent.voice}` : ""}`}
                </DialogDescription>
              </div>
              {agent && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    try {
                      await agentApi.update(agent.id, { status: agent.status === "active" ? "paused" : "active" })
                      toast.success(agent.status === "active" ? "Agent paused" : "Agent activated")
                      onChanged()
                      onOpenChange(false)
                    } catch (error) {
                      toast.error(error instanceof Error ? error.message : "Could not change status")
                    }
                  }}
                >
                  {agent.status === "active" ? "Pause" : "Activate"}
                </Button>
              )}
              {agent && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  onClick={async () => {
                    if (!window.confirm(`Delete ${agent.name}? This removes its skills, knowledge, and conversations.`)) return
                    try {
                      await agentApi.remove(agent.id)
                      toast.success("Agent deleted")
                      onOpenChange(false)
                      onChanged()
                    } catch (error) {
                      toast.error(error instanceof Error ? error.message : "Could not delete the agent")
                    }
                  }}
                >
                  <Trash2 className="size-4" />
                  Delete
                </Button>
              )}
            </div>
          </DialogHeader>

          <Tabs value={tab} onValueChange={onTabChange} className="flex min-h-0 flex-1 flex-col">
            <div className="border-b border-border/70 px-6 py-3">
              <TabsList>
                {!isCallAgent && <TabsTrigger value="prompt">Prompt</TabsTrigger>}
                <TabsTrigger value="model">{isCallAgent ? "Call agent" : "Model"}</TabsTrigger>
                {!isCallAgent && <TabsTrigger value="skills">Skills</TabsTrigger>}
                {!isCallAgent && <TabsTrigger value="knowledge">Knowledge</TabsTrigger>}
                {!isCallAgent && <TabsTrigger value="mcp">Tools</TabsTrigger>}
                {!isCallAgent && <TabsTrigger value="handoff">Handoff</TabsTrigger>}
                <TabsTrigger value="analytics">Analytics</TabsTrigger>
              </TabsList>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-5">
              <TabsContent value="prompt" className="mt-0 space-y-3">
                <Textarea
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  className="min-h-[24rem] font-mono text-xs leading-relaxed"
                />
                <div className="flex justify-end">
                  <Button onClick={savePrompt} disabled={saving}>{saving ? "Saving…" : "Save prompt"}</Button>
                </div>
              </TabsContent>

              <TabsContent value="model" className="mt-0 space-y-4">
                {!isCallAgent && (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor="detail-model">Primary model</Label>
                        <ModelSelect id="detail-model" value={model} onChange={setModel} />
                        <p className="text-xs text-muted-foreground">Leave blank to use the platform default.</p>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="detail-fallback-model">Fallback model</Label>
                        <ModelSelect
                          id="detail-fallback-model"
                          value={fallbackModel}
                          onChange={setFallbackModel}
                          fallback
                        />
                        <p className="text-xs text-muted-foreground">Used when the primary model fails or times out.</p>
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <Button onClick={saveModel} disabled={saving}>{saving ? "Saving…" : "Save models"}</Button>
                    </div>
                  </>
                )}

                {isCallAgent && (
                  <div className="space-y-4 rounded-2xl border border-border/70 bg-muted/20 p-4">
                    <div>
                      <p className="text-sm font-medium">Call agent</p>
                      <p className="text-xs text-muted-foreground">
                        Call agents are configured at Fish Audio, ElevenLabs or Google. BunWa only needs the base URL and the hosted agent ID.
                      </p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor="call-session">Call session</Label>
                        <Select
                          value={callConfig.session || "__none__"}
                          onValueChange={(value) =>
                            setCallConfig({ ...callConfig, session: value === "__none__" ? "" : value })
                          }
                        >
                          <SelectTrigger id="call-session" className="w-full">
                            <SelectValue placeholder="Choose a session" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__none__">Not linked</SelectItem>
                            {webjsSessionOptions.map((name) => (
                              <SelectItem key={name} value={name}>{name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="call-base-url">Base URL</Label>
                        <Input
                          id="call-base-url"
                          value={callConfig.baseUrl}
                          onChange={(event) => setCallConfig({ ...callConfig, baseUrl: event.target.value })}
                          placeholder="https://api.fish.audio"
                        />
                      </div>
                      <div className="space-y-2 sm:col-span-2">
                        <Label htmlFor="call-agent-id">Call agent ID</Label>
                        <Input
                          id="call-agent-id"
                          value={callConfig.agentId}
                          onChange={(event) => setCallConfig({ ...callConfig, agentId: event.target.value })}
                          placeholder="Hosted agent ID from Fish, ElevenLabs or Google"
                        />
                        <p className="text-xs text-muted-foreground">
                          The prompt, voice, model and tools are configured in the provider console. Only WEBJS sessions can answer WhatsApp calls.
                        </p>
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <Button onClick={saveCall} disabled={saving}>
                        {saving ? "Saving…" : "Save call agent"}
                      </Button>
                    </div>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="skills" className="mt-0 grid gap-5 lg:grid-cols-[1fr_1.1fr]">
                <div className="space-y-3">
                  <SectionHeading title="Add a skill" description="Focused instructions appended to the prompt." />
                  <Input value={skillName} onChange={(event) => setSkillName(event.target.value)} placeholder="Skill name" />
                  <Textarea value={skillInstructions} onChange={(event) => setSkillInstructions(event.target.value)} placeholder="Instructions…" className="min-h-28" />
                  <Button onClick={addSkill} className="w-full"><Plus className="size-4" /> Add skill</Button>
                  <SkillImportButton onImported={importSkills} />
                </div>
                <div className="space-y-2">
                  <SectionHeading title={`Skills (${skills.length})`} />
                  {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : skills.length === 0 ? (
                    <p className="rounded-2xl border border-dashed border-border/70 p-6 text-center text-sm text-muted-foreground">No skills yet.</p>
                  ) : skills.map((skill) => (
                    <div key={skill.id} className="rounded-2xl border border-border/70 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-medium">{skill.name}</p>
                          <p className="mt-1 text-xs text-muted-foreground">{skill.instructions}</p>
                        </div>
                        <Button variant="ghost" size="icon" onClick={() => removeSkill(skill.id)}><Trash2 className="size-4" /></Button>
                      </div>
                    </div>
                  ))}
                </div>
              </TabsContent>

              <TabsContent value="knowledge" className="mt-0 grid gap-5 lg:grid-cols-[1fr_1.1fr]">
                <div className="space-y-3">
                  <SectionHeading
                    title="Add knowledge"
                    description="Paste text or upload a document. It is chunked and embedded locally with bge-small."
                  />
                  <Input value={knowledgeName} onChange={(event) => setKnowledgeName(event.target.value)} placeholder="Source name" />
                  <div className="flex gap-2">
                    <Button variant={knowledgeKind === "text" ? "default" : "outline"} size="sm" onClick={() => setKnowledgeKind("text")}>
                      <FileText className="size-4" /> Paste text
                    </Button>
                    <Button variant={knowledgeKind === "file" ? "default" : "outline"} size="sm" onClick={() => setKnowledgeKind("file")}>
                      <Upload className="size-4" /> Upload document
                    </Button>
                  </div>
                  {knowledgeKind === "text" ? (
                    <Textarea
                      value={knowledgeContent}
                      onChange={(event) => setKnowledgeContent(event.target.value)}
                      placeholder="Paste text…"
                      className="min-h-28"
                    />
                  ) : (
                    <div className="space-y-2">
                      <Input
                        type="file"
                        accept=".pdf,.docx,.txt,.md,.markdown,.csv,.json"
                        onChange={(event) => setKnowledgeFile(event.target.files?.[0] ?? null)}
                      />
                      <p className="text-xs text-muted-foreground">
                        PDF, DOCX, TXT, Markdown, CSV, or JSON · up to 10 MB.
                      </p>
                      {knowledgeFile && (
                        <p className="text-xs text-muted-foreground">
                          Selected: <span className="font-medium text-foreground">{knowledgeFile.name}</span>
                        </p>
                      )}
                    </div>
                  )}
                  <Button onClick={addKnowledge} disabled={knowledgeBusy} className="w-full">
                    {knowledgeBusy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                    {knowledgeBusy ? "Chunking and embedding…" : knowledgeKind === "text" ? "Add text" : "Upload and index"}
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    The document is split into chunks, embedded with the built-in model, and stored in the vector index.
                  </p>
                </div>
                <div className="space-y-2">
                  <SectionHeading title={`Knowledge (${knowledge.length})`} />
                  {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : knowledge.length === 0 ? (
                    <p className="rounded-2xl border border-dashed border-border/70 p-6 text-center text-sm text-muted-foreground">No knowledge yet.</p>
                  ) : knowledge.map((source) => (
                    <div key={source.id} className="rounded-2xl border border-border/70 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-sm font-medium">{source.name}</p>
                            <Badge variant="outline">{source.kind}</Badge>
                            {source.status === "ready" && (
                              <Badge variant="secondary">{source.chunkCount} chunk{source.chunkCount === 1 ? "" : "s"}</Badge>
                            )}
                            {source.status === "processing" && (
                              <Badge variant="outline" className="gap-1">
                                <Loader2 className="size-3 animate-spin" /> Indexing
                              </Badge>
                            )}
                            {source.status === "error" && <Badge variant="destructive">Failed</Badge>}
                          </div>
                          <p className="mt-1 line-clamp-2 break-all text-xs text-muted-foreground">
                            {source.kind === "file"
                              ? String(source.metadata?.fileName ?? source.content.slice(0, 160))
                              : source.content}
                          </p>
                          {source.embeddingModel && (
                            <p className="mt-1 text-[11px] text-muted-foreground/70">
                              {source.embeddingModel}
                              {source.status === "ready" ? ` · ${source.chunkCount} chunk${source.chunkCount === 1 ? "" : "s"} indexed` : ""}
                            </p>
                          )}
                          {source.status === "error" && source.error && (
                            <p className="mt-1 text-[11px] text-destructive">{source.error}</p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {source.chunkCount > 0 && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-[11px]"
                              onClick={() => {
                                setChunkSource(source)
                                setChunksOpen(true)
                              }}
                            >
                              View chunks
                            </Button>
                          )}
                          <Button variant="ghost" size="icon" onClick={() => removeKnowledge(source.id)}><Trash2 className="size-4" /></Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                {agent && (
                  <KnowledgeChunksDialog
                    agentId={agent.id}
                    sourceId={chunkSource?.id ?? null}
                    sourceName={chunkSource?.name ?? ""}
                    open={chunksOpen}
                    onOpenChange={setChunksOpen}
                  />
                )}
              </TabsContent>

              <TabsContent value="mcp" className="mt-0 space-y-4">
                <div className="rounded-2xl border border-border/70 bg-card/70 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">Tools</p>
                      <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
                        Extra actions the live voice agent may call — send messages, read chats, start calls, or
                        tools from your external MCP servers. Chat replies use Prompt, Skills and Knowledge instead.
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-xs font-medium text-muted-foreground">Allow</span>
                      <Switch
                        checked={mcpEnabled}
                        onCheckedChange={setMcpEnabled}
                        aria-label="Allow this agent to call tools"
                      />
                    </div>
                  </div>
                  <div className="mt-3 max-w-xs space-y-1">
                    <Label htmlFor="agent-mcp-session">Tool account</Label>
                    <Select
                      value={mcpSession || SAME_AS_REPLY}
                      onValueChange={(value) => setMcpSession(value === SAME_AS_REPLY ? "" : value)}
                    >
                      <SelectTrigger id="agent-mcp-session" className="w-full">
                        <SelectValue placeholder="Same as reply session" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={SAME_AS_REPLY}>Same as reply session</SelectItem>
                        {sessionOptions.map((name) => (
                          <SelectItem key={name} value={name}>
                            {name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-muted-foreground">
                      Which WhatsApp account tool calls act through. Only used by tools that send or read messages.
                    </p>
                  </div>
                </div>

                <details className="rounded-2xl border border-border/70 bg-card/70">
                  <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold marker:hidden [&::-webkit-details-marker]:hidden">
                    Advanced · Agent tool key for live voice agents
                  </summary>
                  <div className="space-y-4 border-t border-border/70 p-4">
                <div className="rounded-2xl border border-border/70 bg-muted/20 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold">Agent tool key</p>
                        <Badge variant={agentKeyMeta.hasApiKey ? "secondary" : "outline"}>
                          {agentKeyMeta.hasApiKey ? "issued" : "not issued"}
                        </Badge>
                      </div>
                      <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
                        Live agents use this key to call the tools selected below. Authentication uses a
                        SHA-256 hash; an encrypted copy is available only to an authenticated admin.
                      </p>
                      {agentKeyMeta.hasApiKey && (
                        <p className="mt-1 text-[11px] text-muted-foreground/70">
                          {agentKeyMeta.prefix ? `${agentKeyMeta.prefix}…` : "Key issued"}
                          {agentKeyMeta.createdAt ? ` · ${new Date(agentKeyMeta.createdAt).toLocaleString()}` : ""}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="outline" size="sm" onClick={() => void generateAgentKey()} disabled={agentKeyBusy}>
                        <KeyRound className="size-4" />
                        {agentKeyMeta.hasApiKey ? "Regenerate key" : "Generate key"}
                      </Button>
                      {agentKeyMeta.hasApiKey && agentKeyMeta.canRevealKey && !agentKey && (
                        <Button variant="outline" size="sm" onClick={() => void revealAgentKey()} disabled={agentKeyBusy}>
                          <Eye className="size-4" />
                          View key
                        </Button>
                      )}
                      {agentKeyMeta.hasApiKey && !agentKeyMeta.canRevealKey && (
                        <span className="text-[11px] text-muted-foreground">Regenerate to enable reveal</span>
                      )}
                      {agentKeyMeta.hasApiKey && (
                        <Button variant="ghost" size="sm" onClick={() => void revokeAgentKey()} disabled={agentKeyBusy}>
                          Revoke
                        </Button>
                      )}
                    </div>
                  </div>
                  {agentKey && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <code className="min-w-0 flex-1 overflow-x-auto rounded-lg bg-muted px-2.5 py-2 font-mono text-xs">
                        {agentKey}
                      </code>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          navigator.clipboard.writeText(agentKey)
                          toast.success("Agent key copied")
                        }}
                      >
                        <Copy className="size-4" />
                        Copy
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setAgentKey(null)}>
                        Hide
                      </Button>
                    </div>
                  )}
                </div>
                  {agent && <AttachmentReaderCard agentId={agent.id} />}
                  </div>
                </details>
                <McpSkillPicker
                  tools={mcpTools}
                  selected={selectedMcpTools}
                  onToggle={(name, checked) =>
                    setSelectedMcpTools((current) =>
                      checked ? [...current, name] : current.filter((tool) => tool !== name),
                    )
                  }
                  onToggleAll={(checked) =>
                    setSelectedMcpTools(checked ? mcpTools.map((tool) => tool.name) : [])
                  }
                  compact
                />
                <div className="flex justify-end">
                  <Button onClick={saveTools} disabled={saving}>{saving ? "Saving…" : "Save changes"}</Button>
                </div>
              </TabsContent>

              <TabsContent value="handoff" className="mt-0 space-y-4">
                <div className="flex items-start gap-3 rounded-2xl border border-primary/20 bg-primary/5 p-4">
                  <Handshake className="mt-0.5 size-5 shrink-0 text-primary" />
                  <div>
                    <p className="text-sm font-semibold">Give admins a place to take over</p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      BunWa finds the group by its exact name and creates it if it is missing. The
                      same group can receive handoffs for this agent across restarts.
                    </p>
                  </div>
                </div>
                <HandoffFields
                  value={handoff}
                  onChange={setHandoff}
                  agentName={agent?.name ?? ""}
                  sessions={sessionOptions}
                  group={handoffGroup}
                  onResolve={resolveHandoff}
                  resolving={handoffBusy}
                />
                <div className="flex justify-end">
                  <Button onClick={saveHandoff} disabled={handoffBusy}>
                    {handoffBusy ? <Loader2 className="size-4 animate-spin" /> : null}
                    {handoffBusy ? "Saving…" : "Save handoff settings"}
                  </Button>
                </div>
              </TabsContent>

              <TabsContent value="analytics" className="mt-0 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-muted-foreground">A quick read. Open the full dashboard for trends, funnels, tools and knowledge gaps.</p>
                  {agent && (
                    <Button variant="outline" size="sm" asChild>
                      <Link to={`/agent-analytics?agentId=${agent.id}`}>Open full analytics</Link>
                    </Button>
                  )}
                </div>
                <div className="grid gap-3 sm:grid-cols-5">
                  <StatCard label="Conversations" value={String(analytics?.conversations ?? 0)} />
                  <StatCard label="Closed" value={String(analytics?.closedConversations ?? 0)} />
                  <StatCard label="Conversions" value={String(analytics?.conversions ?? 0)} />
                  <StatCard label="Reviews" value={String(analytics?.reviews ?? 0)} />
                  <StatCard
                    label="Avg rating"
                    value={analytics?.averageRating ? analytics.averageRating.toFixed(1) : "—"}
                    hint="1–5"
                  />
                </div>
                <div className="rounded-2xl border border-border/70 p-4">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Events</p>
                  {(analytics?.events.length ?? 0) === 0 ? (
                    <p className="text-sm text-muted-foreground">No events recorded yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {analytics?.events.map((event) => (
                        <div key={event.type} className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground">{event.type}</span>
                          <span className="font-medium">{event.count}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="rounded-2xl border border-border/70 p-4">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recent history</p>
                  {events.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No conversation history yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {events.map((event) => (
                        <div key={event.id} className="flex items-center justify-between gap-3 rounded-xl bg-muted/30 px-3 py-2 text-sm">
                          <div className="min-w-0">
                            <p className="truncate font-medium">{event.type}</p>
                            {event.conversationId && (
                              <p className="truncate text-xs text-muted-foreground">{event.conversationId}</p>
                            )}
                          </div>
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {new Date(event.createdAt).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </TabsContent>
            </div>
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function AgentsPage() {
  const [agents, setAgents] = useState<Agent[]>([])
  const [analytics, setAnalytics] = useState<AgentAnalytics | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [createKind, setCreateKind] = useState<"chat" | "call">("chat")
  const [agentView, setAgentView] = useState<"chat" | "call">("chat")
  const [modelSettingsOpen, setModelSettingsOpen] = useState(false)
  const [voiceCallOpen, setVoiceCallOpen] = useState(false)
  const [externalMcpOpen, setExternalMcpOpen] = useState(false)
  const [searchParams, setSearchParams] = useSearchParams()
  const [selected, setSelected] = useState<Agent | null>(null)
  const [detailTab, setDetailTab] = useState("prompt")
  /** The agent id whose ?agent= link has already been resolved (opened or
      closed) — stops a stale param from re-opening a dialog mid-close. */
  const resolvedAgentRef = useRef<string | null>(null)

  /** Keep ?agent=<id>&tab=<name> in the URL so a dialog state is shareable. */
  const syncDialogParams = (agentId: string | null, tab: string) => {
    const next = new URLSearchParams(searchParams)
    if (agentId) next.set("agent", agentId)
    else next.delete("agent")
    if (agentId && tab !== "prompt") next.set("tab", tab)
    else next.delete("tab")
    setSearchParams(next, { replace: true })
  }

  const openAgent = (agent: Agent) => {
    resolvedAgentRef.current = agent.id
    setSelected(agent)
    const tab = openTab(agent, searchParams.get("tab") ?? "prompt")
    setDetailTab(tab)
    syncDialogParams(agent.id, tab)
  }

  const closeAgent = () => {
    setSelected(null)
    syncDialogParams(null, detailTab)
  }

  const openTab = (agent: Agent, tab: string) =>
    readAgentSessions(agent.settings).length === 0 && (tab === "prompt" || tab === "skills" || tab === "knowledge" || tab === "mcp" || tab === "handoff")
      ? "model"
      : tab

  const changeDetailTab = (tab: string) => {
    setDetailTab(tab)
    if (selected) syncDialogParams(selected.id, tab)
  }

  // Deep link: /agents?agent=<id>&tab=<name> opens the dialog once the list
  // loads. The ref records which link already resolved so closing the dialog
  // cannot re-open it from a URL param that is one frame away from being
  // cleaned by the router; an absent param resets the ref so pressing Back
  // to the same link opens the dialog again.
  useEffect(() => {
    const agentId = searchParams.get("agent")
    if (!agentId) {
      resolvedAgentRef.current = null
      return
    }
    if (loading || agents.length === 0) return
    if (resolvedAgentRef.current === agentId) return
    const found = agents.find((agent) => agent.id === agentId)
    if (found) {
      resolvedAgentRef.current = agentId
      // eslint-disable-next-line react-hooks/set-state-in-effect -- URL sync, not a render cascade
      setSelected(found)
      setDetailTab(openTab(found, searchParams.get("tab") ?? "prompt"))
    }
  }, [agents, loading, searchParams])

  const load = async (quiet = false) => {
    if (!quiet) {
      setLoading(true)
      setError(null)
    }
    try {
      const [list, stats] = await Promise.all([agentApi.list(), agentApi.analytics()])
      setAgents(list)
      setAnalytics(stats)
    } catch (err) {
      if (!quiet) setError(err instanceof Error ? err.message : "Could not load agents")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    queueMicrotask(() => void load())
  }, [])

  // Live interaction push: agent.activity events update the roster in under a
  // second. The hook coalesces bursts and always lands the final event; a
  // quiet 15 s poll rides along as the fallback when the stream cannot
  // connect (a badge then appears within 15 s instead of 1 s, and never
  // sticks around past its TTL).
  useAgentActivityStream(() => void load(true))

  useEffect(() => {
    const interval = setInterval(() => void load(true), 15_000)
    return () => clearInterval(interval)
    // The fallback poll only calls stable setters; instant refreshes arrive
    // through the activity stream instead.
  }, [])

  const activeCount = useMemo(() => agents.filter((agent) => agent.status === "active").length, [agents])
  const chatAgents = useMemo(
    () => agents.filter((agent) => readAgentSessions(agent.settings).length > 0),
    [agents],
  )
  const callAgents = useMemo(
    () => agents.filter((agent) => readAgentSessions(agent.settings).length === 0),
    [agents],
  )

  const renderAgentList = (list: Agent[], emptyTitle: string, emptyDescription: string, kind: "chat" | "call") => {
    if (error) {
      return <ErrorState title="Could not load agents" description={error} onRetry={() => void load()} />
    }
    if (loading) {
      return (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((item) => (
            <Card key={item} className="h-48 animate-pulse border-border/70 bg-card/50" />
          ))}
        </div>
      )
    }
    if (list.length === 0) {
      return (
        <EmptyState
          icon={<Bot className="size-7" />}
          title={emptyTitle}
          description={emptyDescription}
          action={
            <Button
              onClick={() => {
                setCreateKind(kind)
                setCreateOpen(true)
              }}
            >
              <Plus className="size-4" /> Create an agent
            </Button>
          }
        />
      )
    }
    return (
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {list.map((agent) => (
          <AgentCard key={agent.id} agent={agent} onOpen={openAgent} />
        ))}
      </div>
    )
  }

  return (
    <PageLayout
      title="Agents"
      description="Each agent has its own prompt, skills, knowledge and tools. Open a card to edit it."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-border/60 bg-muted/20 p-1 pl-2.5">
            <span className="mr-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Workspace
            </span>
            <Button variant="ghost" size="sm" onClick={() => setModelSettingsOpen(true)}>
              <KeyRound className="size-4" /> Model provider
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setVoiceCallOpen(true)}>
              Model roles
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setExternalMcpOpen(true)}>
              External MCP
            </Button>
          </div>
          <Button
            variant="outline"
            onClick={() => {
              setCreateKind("call")
              setCreateOpen(true)
            }}
          >
            <Plus className="size-4" /> New call agent
          </Button>
          <Button
            onClick={() => {
              setCreateKind("chat")
              setCreateOpen(true)
            }}
          >
            <Plus className="size-4" /> New chat agent
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <StatCard label="Agents" value={String(agents.length)} hint={`${activeCount} active`} />
          <StatCard label="Conversations" value={String(analytics?.conversations ?? 0)} />
          <StatCard label="Conversions" value={String(analytics?.conversions ?? 0)} hint={analytics?.conversionRate != null ? `${Math.round(analytics.conversionRate * 100)}% rate` : undefined} />
          <StatCard label="Reviews" value={String(analytics?.reviews ?? 0)} />
          <StatCard
            label="Satisfaction"
            value={analytics?.averageRating ? `${analytics.averageRating.toFixed(1)} / 5` : "—"}
            hint="Average review"
          />
        </div>

        <SectionHeading
          title="Chat and call agents"
          description="Chat agents answer WhatsApp messages. Call agents are linked to a WEBJS call session and a provider-side agent ID."
          action={
            <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} /> Refresh
            </Button>
          }
        />

        <Tabs value={agentView} onValueChange={(value) => setAgentView(value as "chat" | "call")}>
          <TabsList>
            <TabsTrigger value="chat">Chat agents ({chatAgents.length})</TabsTrigger>
            <TabsTrigger value="call">Call agents ({callAgents.length})</TabsTrigger>
          </TabsList>
          <TabsContent value="chat" className="mt-4">
            {renderAgentList(
              chatAgents,
              "No chat agents yet",
              "Create an agent and choose at least one reply session to make it a chat agent.",
              "chat",
            )}
          </TabsContent>
          <TabsContent value="call" className="mt-4">
            {renderAgentList(
              callAgents,
              "No call agents yet",
              "Create a call agent, then link it to a WhatsApp session and enter its hosted agent ID.",
              "call",
            )}
          </TabsContent>
        </Tabs>
      </div>

      <CreateAgentDialog
        open={createOpen}
        agents={agents}
        initialKind={createKind}
        onOpenChange={setCreateOpen}
        onCreated={() => void load()}
      />
      <ModelSettingsDialog open={modelSettingsOpen} onOpenChange={setModelSettingsOpen} onSaved={() => void load()} />
      <VoiceCallModelDialog open={voiceCallOpen} onOpenChange={setVoiceCallOpen} />
      <ExternalMcpServersDialog
        open={externalMcpOpen}
        onOpenChange={setExternalMcpOpen}
        onServersChanged={() => void load()}
      />
      <AgentDetailDialog
        agent={selected}
        agents={agents}
        tab={detailTab}
        onTabChange={changeDetailTab}
        onOpenChange={(open) => !open && closeAgent()}
        onChanged={() => void load()}
      />
    </PageLayout>
  )
}
