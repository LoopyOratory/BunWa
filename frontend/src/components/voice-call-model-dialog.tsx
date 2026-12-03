import { useEffect, useState } from "react"
import { toast } from "sonner"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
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
  { value: "chat", label: "Chat model" },
  { value: "voice", label: "Voice model" },
  { value: "call", label: "Call model" },
  { value: "vision", label: "Vision model" },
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

  const pool = presetsForRole(role as ProviderRole)
  const primaryChoice = presetById(primaryPreset)
  const fallbackChoice = presetById(fallbackPreset)

  useEffect(() => {
    if (!open) return
    queueMicrotask(() => {
      setApiKey("")
      setFallbackApiKey("")
      setLoading(true)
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
      <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Model roles</DialogTitle>
          <DialogDescription>
            Configure the chat, voice, call, and vision models, plus the fallback BunWa should use when the primary fails. The chat model is what answers inbound WhatsApp messages.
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
            <div className="space-y-2">
              <Label htmlFor="model-role">What do you want to configure?</Label>
              <Select value={role} onValueChange={(value) => setRole(value as ModelRole)}>
                <SelectTrigger id="model-role" className="w-full">
                  <SelectValue placeholder="Pick a role" />
                </SelectTrigger>
                <SelectContent>
                  {ROLES.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {role === "vision" && (
                <p className="text-xs leading-5 text-muted-foreground">
                  Used to read images customers send. Pick a vision-capable model (Gemini, GPT-4o, or Claude 3.5
                  Sonnet or newer). Leave it blank to use the chat model.
                </p>
              )}
            </div>

            <section className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Primary model</p>
              <div className="space-y-2">
                <Label htmlFor="voice-provider">Provider</Label>
                <ProviderSelect
                  id="voice-provider"
                  value={primaryPreset}
                  presets={pool}
                  onPick={(preset) => applyPreset(preset, "primary")}
                />
                <p className="text-xs text-muted-foreground">
                  The platform icon is fixed; the URL and model below stay editable.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="voice-base-url">Base URL</Label>
                  <Input
                    id="voice-base-url"
                    value={settings.baseUrl}
                    onChange={(event) => setSettings({ ...settings, baseUrl: event.target.value })}
                    placeholder={primaryChoice?.baseUrl || "https://api.fish.audio/v1"}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="voice-api-key">API key</Label>
                  <Input
                    id="voice-api-key"
                    type="password"
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder={settings.hasApiKey ? "Leave blank to keep the current key" : "Paste the provider API key"}
                  />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="voice-model">Model</Label>
                  <Input
                    id="voice-model"
                    value={settings.model}
                    onChange={(event) => setSettings({ ...settings, model: event.target.value })}
                    placeholder={primaryChoice?.model || "s2.1-pro"}
                  />
                </div>
                {role === "call" && (
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="voice-agent-id">Call agent ID</Label>
                    <Input
                      id="voice-agent-id"
                      value={settings.agentId ?? ""}
                      onChange={(event) => setSettings({ ...settings, agentId: event.target.value })}
                      placeholder="Fish Audio agent ID (or ElevenLabs agent ID)"
                    />
                    <p className="text-xs leading-5 text-muted-foreground">
                      This is the hosted agent that answers calls. The model above is only its speech model.
                    </p>
                  </div>
                )}
              </div>
            </section>

            <Separator />

            <section className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Fallback model</p>
              <div className="space-y-2">
                <Label htmlFor="voice-fallback-provider">Fallback provider</Label>
                <ProviderSelect
                  id="voice-fallback-provider"
                  value={fallbackPreset}
                  presets={pool}
                  onPick={(preset) => applyPreset(preset, "fallback")}
                  placeholder="Pick a fallback provider"
                />
                <p className="text-xs text-muted-foreground">
                  Optional. Clear the fallback model and save if you do not want a fallback.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="voice-fallback-base-url">Fallback base URL</Label>
                  <Input
                    id="voice-fallback-base-url"
                    value={settings.fallbackBaseUrl}
                    onChange={(event) => setSettings({ ...settings, fallbackBaseUrl: event.target.value })}
                    placeholder={fallbackChoice?.baseUrl || "https://api.elevenlabs.io/v1"}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="voice-fallback-api-key">Fallback API key</Label>
                  <Input
                    id="voice-fallback-api-key"
                    type="password"
                    value={fallbackApiKey}
                    onChange={(event) => setFallbackApiKey(event.target.value)}
                    placeholder={settings.hasFallbackApiKey ? "Leave blank to keep the current key" : "Paste the fallback API key"}
                  />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="voice-fallback-model">Fallback model</Label>
                  <Input
                    id="voice-fallback-model"
                    value={settings.fallbackModel}
                    onChange={(event) => setSettings({ ...settings, fallbackModel: event.target.value })}
                    placeholder={fallbackChoice?.model || "eleven_flash_v2_5"}
                  />
                </div>
              </div>
            </section>
          </div>
        )}

        <DialogFooter>
          <div className="flex w-full items-center justify-between gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Close</Button>
            <Button onClick={save} disabled={saving || !settings}>
              {saving ? "Saving…" : "Save settings"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
