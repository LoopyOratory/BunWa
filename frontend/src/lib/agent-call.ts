export type AgentCallConfig = {
  enabled: boolean
  session: string
  agentId: string
  baseUrl: string
}

const DEFAULT_CALL_BASE_URL = "https://api.fish.audio"

/**
 * Call agents are configured entirely by the provider (Fish, ElevenLabs or
 * Google): the BunWa side only needs the provider base URL and the hosted agent
 * id. Legacy records that stored provider/model are migrated on read.
 */
export function readAgentCall(settings: Record<string, unknown> | undefined): AgentCallConfig {
  const raw = settings?.call
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { enabled: false, session: "", agentId: "", baseUrl: DEFAULT_CALL_BASE_URL }
  }
  const call = raw as Record<string, unknown>
  const provider = typeof call.provider === "string" ? call.provider : ""
  const fallbackBaseUrl =
    provider === "elevenlabs"
      ? "https://api.elevenlabs.io"
      : provider === "google"
        ? "https://generativelanguage.googleapis.com"
        : DEFAULT_CALL_BASE_URL
  return {
    enabled: call.enabled === true,
    session: typeof call.session === "string" ? call.session : "",
    agentId: typeof call.agentId === "string" ? call.agentId : "",
    baseUrl:
      typeof call.baseUrl === "string" && call.baseUrl.trim()
        ? call.baseUrl.trim()
        : fallbackBaseUrl,
  }
}
