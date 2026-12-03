import type { ModelProviderType } from "@/lib/agents-api"

export type ProviderRole = "chat" | "vision" | "voice" | "call"

export type ProviderPreset = {
  /** Stable id used as the Select value. */
  id: string
  label: string
  provider: ModelProviderType
  baseUrl: string
  /** A sensible default model; empty means the operator types one. */
  model: string
  /** Which model-role dialogs offer this provider. */
  roles: ProviderRole[]
  /** True when the preset targets a gateway that needs an extra session header. */
  gateway?: "opencode"
}

/**
 * Presets only fill the form. Every field stays editable afterwards, so a
 * gateway that changes its path or model id does not require a code change.
 * The icon is attached by ProviderIcon using the preset id.
 */
export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    provider: "openai-compatible",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    roles: ["chat", "vision", "voice", "call"],
  },
  {
    id: "anthropic",
    label: "Anthropic",
    provider: "anthropic",
    baseUrl: "https://api.anthropic.com",
    model: "claude-sonnet-4-5",
    roles: ["chat", "vision"],
  },
  {
    id: "google",
    label: "Google Gemini",
    provider: "google",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
    roles: ["chat", "vision", "voice", "call"],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    provider: "openai-compatible",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    roles: ["chat"],
  },
  {
    id: "commandcode",
    label: "CommandCode",
    provider: "openai-compatible",
    baseUrl: "https://api.commandcode.ai/provider/v1",
    model: "deepseek/deepseek-v4.1-flash",
    roles: ["chat"],
  },
  {
    id: "opencode-go",
    label: "OpenCode Go",
    provider: "openai-compatible",
    baseUrl: "https://opencode.ai/zen/go/v1",
    model: "deepseek-v4.1-flash",
    roles: ["chat"],
    gateway: "opencode",
  },
  {
    id: "opencode-zen",
    label: "OpenCode Zen",
    provider: "openai-compatible",
    baseUrl: "https://opencode.ai/zen/v1",
    model: "deepseek-v4.1-flash",
    roles: ["chat"],
    gateway: "opencode",
  },
  {
    id: "mimo",
    label: "Xiaomi MiMo",
    provider: "openai-compatible",
    baseUrl: "https://opencode.ai/inference/go/openai/v1",
    model: "mimo-v2.6-flash",
    roles: ["chat", "vision"],
    gateway: "opencode",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    provider: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
    roles: ["chat", "vision"],
  },
  {
    id: "groq",
    label: "Groq",
    provider: "openai-compatible",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "llama-3.3-70b-versatile",
    roles: ["chat", "vision"],
  },
  {
    id: "fish",
    label: "Fish Audio",
    provider: "fish",
    baseUrl: "https://api.fish.audio/v1",
    model: "s2.1-pro",
    roles: ["voice", "call"],
  },
  {
    id: "elevenlabs",
    label: "ElevenLabs",
    provider: "elevenlabs",
    baseUrl: "https://api.elevenlabs.io/v1",
    model: "eleven_flash_v2_5",
    roles: ["voice", "call"],
  },
  {
    id: "custom",
    label: "Custom (OpenAI-compatible)",
    provider: "openai-compatible",
    baseUrl: "",
    model: "",
    roles: ["chat", "vision", "voice", "call"],
  },
]

export function presetsForRole(role: ProviderRole): ProviderPreset[] {
  return PROVIDER_PRESETS.filter((preset) => preset.roles.includes(role))
}

export function presetById(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((preset) => preset.id === id)
}

/**
 * Matches a saved base URL back to a preset so reopening the dialog shows the
 * right provider. A custom URL simply shows "Custom".
 */
export function presetIdForUrl(
  baseUrl: string,
  provider: ModelProviderType,
  role: ProviderRole = "chat",
): string {
  const pool = presetsForRole(role)
  const normalized = baseUrl.trim().replace(/\/+$/, "").toLowerCase()
  if (!normalized) {
    const byProvider = pool.find((preset) => preset.provider === provider && preset.baseUrl)
    return byProvider?.id ?? "custom"
  }
  const found = pool.find(
    (preset) =>
      preset.baseUrl.trim().replace(/\/+$/, "").toLowerCase() === normalized &&
      preset.provider === provider,
  )
  return found?.id ?? "custom"
}
