import type { ModelProviderType } from "@/lib/agents-api"

export type ProviderPreset = {
  /** Stable id used as the Select value. */
  id: string
  label: string
  provider: ModelProviderType
  baseUrl: string
  /** A sensible default model; empty means the operator types one. */
  model: string
  /** True when the preset targets a gateway that needs an extra session header. */
  gateway?: "opencode"
}

/**
 * Presets only fill the form. Every field stays editable afterwards, so a
 * gateway that changes its path or model id does not require a code change.
 */
export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    provider: "openai-compatible",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    provider: "anthropic",
    baseUrl: "https://api.anthropic.com",
    model: "claude-sonnet-4-5",
  },
  {
    id: "google",
    label: "Google Gemini",
    provider: "google",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    provider: "openai-compatible",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  {
    id: "commandcode",
    label: "CommandCode",
    provider: "openai-compatible",
    baseUrl: "https://api.commandcode.ai/provider/v1",
    model: "deepseek/deepseek-v4.1-flash",
  },
  {
    id: "opencode-go",
    label: "OpenCode Go",
    provider: "openai-compatible",
    baseUrl: "https://opencode.ai/zen/go/v1",
    model: "deepseek-v4.1-flash",
    gateway: "opencode",
  },
  {
    id: "opencode-zen",
    label: "OpenCode Zen",
    provider: "openai-compatible",
    baseUrl: "https://opencode.ai/zen/v1",
    model: "",
    gateway: "opencode",
  },
  {
    id: "mimo",
    label: "Xiaomi MiMo",
    provider: "openai-compatible",
    baseUrl: "https://opencode.ai/inference/go/openai/v1",
    model: "mimo-v2.6-flash",
    gateway: "opencode",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    provider: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "",
  },
  {
    id: "groq",
    label: "Groq",
    provider: "openai-compatible",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "",
  },
  {
    id: "custom",
    label: "Custom (OpenAI-compatible)",
    provider: "openai-compatible",
    baseUrl: "",
    model: "",
  },
]

/** Providers offered for the chat role; voice roles keep Fish/ElevenLabs. */
export const CHAT_PRESET_IDS = new Set([
  "openai",
  "anthropic",
  "google",
  "deepseek",
  "commandcode",
  "opencode-go",
  "opencode-zen",
  "mimo",
  "openrouter",
  "groq",
  "custom",
])

export function presetById(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((preset) => preset.id === id)
}

/**
 * Matches a saved base URL back to a preset so reopening the dialog shows the
 * right provider. A custom URL simply shows "Custom".
 */
export function presetIdForUrl(baseUrl: string, provider: ModelProviderType): string {
  const normalized = baseUrl.trim().replace(/\/+$/, "").toLowerCase()
  if (!normalized) {
    if (provider === "anthropic") return "anthropic"
    if (provider === "google") return "google"
    return "custom"
  }
  const found = PROVIDER_PRESETS.find(
    (preset) =>
      preset.baseUrl.trim().replace(/\/+$/, "").toLowerCase() === normalized &&
      preset.provider === provider,
  )
  return found?.id ?? "custom"
}
