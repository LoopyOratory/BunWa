import type { ModelProviderType } from "@/lib/agents-api"

export type AgentCallConfig = {
  enabled: boolean
  session: string
  agentId: string
  provider: ModelProviderType
  model: string
}

export function readAgentCall(settings: Record<string, unknown> | undefined): AgentCallConfig {
  const raw = settings?.call
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { enabled: false, session: "", agentId: "", provider: "fish", model: "" }
  }
  const call = raw as Record<string, unknown>
  const provider =
    call.provider === "elevenlabs" || call.provider === "google" || call.provider === "openai-compatible"
      ? call.provider
      : "fish"
  return {
    enabled: call.enabled === true,
    session: typeof call.session === "string" ? call.session : "",
    agentId: typeof call.agentId === "string" ? call.agentId : "",
    provider,
    model: typeof call.model === "string" ? call.model : "",
  }
}
