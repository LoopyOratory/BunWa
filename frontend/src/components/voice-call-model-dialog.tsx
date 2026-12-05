import { useEffect, useState } from "react"
import { ChevronDown } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ProviderSelect } from "@/components/provider-select"
import {
  agentApi,
  type ModelRole,
  type ModelRoleSettings,
} from "@/lib/agents-api"
import {
  presetsForRole,
  presetById,
  presetIdForUrl,
  type ProviderPreset,
  type ProviderRole,
} from "@/lib/provider-presets"

const ROLES: Array<{ value: ModelRole; label: string }> = [
  { value: "chat", label: "Chat" },
  { value: "voice", label: "Voice" },
  { value: "vision", label: "Vision" },
]

export function VoiceCallModelDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [role, setRole] = useState<ModelRole>("voice")
  const [settings, setSettings] = useState<ModelRoleSettings | null>(null)
  const [apiKey, setApiKey] = useState("")
  const [fallbackApiKey, setFallbackApiKey] = useState("")
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [primaryPreset, setPrimaryPreset] = useState("fish")
  const [fallbackPreset, setFallbackPreset] = useState("elevenlabs")
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [fallbackOpen, setFallbackOpen] = useState(false)

  const pool = presetsForRole(role as ProviderRole)
  const primaryChoice = presetById(primaryPreset)
  const fallbackChoice = presetById(fallbackPreset)

  useEffect(() => {
    if (!open) return
    queueMicrotask(() => {
      setApiKey("")
      setFallbackApiKey("")
      setLoading(true)
      setAdvancedOpen(false)
    })
    agentApi
      .modelRole(role)
      .then((current) => {
        setSettings(current)
        setPrimaryPreset(presetIdForUrl(current.baseUrl, current.provider, role as ProviderRole))
        setFallbackPreset(
          current.fallbackModel || current.fallbackBaseUrl
            ? presetIdForUrl(current.fallbackBaseUrl, current.fallbackProvider, role as ProviderRole)
            : "custom",
        )
        setFallbackOpen(Boolean(current.fallbackModel || current.fallbackBaseUrl))
      })
      .catch(() => toast.error("Could not load model settings"))
      .finally(() => setLoading(false))
  }, [open, role])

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

  const save = async () => {
    if (!settings) return
    setSaving(true)
    try {
      const next = await agentApi.updateModelRole(role, {
        provider: settings.provider,
        baseUrl: settings.baseUrl,
        agentId: settings.agentId ?? "",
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
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save model settings")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Models</DialogTitle>
          <DialogDescription>Pick the provider and model for each job.</DialogDescription>
        </DialogHeader>

        {loading || !settings ? (
          <div className="space-y-3">
            {[0, 1, 2].map((row) => (
              <div key={row} className="h-10 animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        ) : (
          <div className="space-y-5">
            <Tabs value={role} onValueChange={(value) => setRole(value as ModelRole)}>
              <TabsList className="w-full">
                {ROLES.map((item) => (
                  <TabsTrigger key={item.value} value={item.value}>
                    {item.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>

            {role === "vision" && (
              <p className="text-xs text-muted-foreground">
                Blank uses the chat model. Pick a vision-capable model.
              </p>
            )}

            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="model-provider">Provider</Label>
                <ProviderSelect
                  id="model-provider"
                  value={primaryPreset}
                  presets={pool}
                  onPick={(preset) => applyPreset(preset, "primary")}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="model-api-key">API key</Label>
                    {settings.hasApiKey && <Badge variant="outline">Set</Badge>}
                  </div>
                  <Input
                    id="model-api-key"
                    type="password"
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder="sk-…"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="model-name">Model</Label>
                  <Input
                    id="model-name"
                    value={settings.model}
                    onChange={(event) => setSettings({ ...settings, model: event.target.value })}
                    placeholder={primaryChoice?.model || "s2.1-pro"}
                  />
                </div>
              </div>
              <button
                type="button"
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => setAdvancedOpen((value) => !value)}
                aria-expanded={advancedOpen}
              >
                <ChevronDown
                  className={`size-3.5 transition-transform ${advancedOpen ? "" : "-rotate-90"}`}
                />
                Advanced
              </button>
              {advancedOpen && (
                <div className="space-y-2">
                  <Label htmlFor="model-base-url">Base URL</Label>
                  <Input
                    id="model-base-url"
                    value={settings.baseUrl}
                    onChange={(event) => setSettings({ ...settings, baseUrl: event.target.value })}
                    placeholder={primaryChoice?.baseUrl || "https://api.fish.audio/v1"}
                  />
                </div>
              )}
            </div>

            <div className="rounded-xl border border-border/70">
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                onClick={() => setFallbackOpen((value) => !value)}
                aria-expanded={fallbackOpen}
              >
                <span className="flex items-center gap-2 text-sm font-medium">
                  Fallback
                  {settings.fallbackModel ? (
                    <Badge variant="outline">{settings.fallbackModel}</Badge>
                  ) : (
                    <span className="text-xs font-normal text-muted-foreground">None</span>
                  )}
                </span>
                <ChevronDown
                  className={`size-4 text-muted-foreground transition-transform ${fallbackOpen ? "" : "-rotate-90"}`}
                />
              </button>
              {fallbackOpen && (
                <div className="space-y-3 border-t border-border/70 px-4 py-3">
                  <div className="space-y-2">
                    <Label htmlFor="fallback-provider">Provider</Label>
                    <ProviderSelect
                      id="fallback-provider"
                      value={fallbackPreset}
                      presets={pool}
                      onPick={(preset) => applyPreset(preset, "fallback")}
                      placeholder="Pick a fallback provider"
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor="fallback-api-key">API key</Label>
                        {settings.hasFallbackApiKey && <Badge variant="outline">Set</Badge>}
                      </div>
                      <Input
                        id="fallback-api-key"
                        type="password"
                        value={fallbackApiKey}
                        onChange={(event) => setFallbackApiKey(event.target.value)}
                        placeholder="sk-…"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="fallback-model">Model</Label>
                      <Input
                        id="fallback-model"
                        value={settings.fallbackModel}
                        onChange={(event) =>
                          setSettings({ ...settings, fallbackModel: event.target.value })
                        }
                        placeholder={fallbackChoice?.model || "eleven_flash_v2_5"}
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="fallback-base-url">Base URL</Label>
                    <Input
                      id="fallback-base-url"
                      value={settings.fallbackBaseUrl}
                      onChange={(event) =>
                        setSettings({ ...settings, fallbackBaseUrl: event.target.value })
                      }
                      placeholder={fallbackChoice?.baseUrl || "https://api.elevenlabs.io/v1"}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        <DialogFooter>
          <div className="flex w-full items-center justify-between gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button onClick={save} disabled={saving || !settings}>
              {saving ? "Saving…" : "Save settings"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
