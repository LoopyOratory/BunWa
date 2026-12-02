export interface HandoffDraft {
  enabled: boolean
  session: string
  admins: string[]
  groupName: string
  createIfMissing: boolean
}

export interface HandoffGroupState {
  groupId: string | null
  groupName: string | null
  resolvedAt: string | null
  lastError: string | null
}

export function handoffDraftFromSettings(settings: Record<string, unknown> | undefined): HandoffDraft {
  const handoff = settings?.handoff
  const chat = settings?.chat
  const source = handoff && typeof handoff === "object" && !Array.isArray(handoff)
    ? (handoff as Record<string, unknown>)
    : {}
  const chatConfig = chat && typeof chat === "object" && !Array.isArray(chat)
    ? (chat as Record<string, unknown>)
    : {}
  return {
    enabled: source.enabled === true,
    session: typeof source.session === "string"
      ? source.session
      : typeof chatConfig.session === "string"
        ? chatConfig.session
        : "",
    admins: Array.isArray(source.admins)
      ? source.admins.filter((value): value is string => typeof value === "string")
      : [],
    groupName: typeof source.groupName === "string" ? source.groupName : "",
    createIfMissing: source.createIfMissing !== false,
  }
}

export function handoffGroupStateFromSettings(settings: Record<string, unknown> | undefined): HandoffGroupState {
  const handoff = settings?.handoff
  const source = handoff && typeof handoff === "object" && !Array.isArray(handoff)
    ? (handoff as Record<string, unknown>)
    : {}
  return {
    groupId: typeof source.groupId === "string" ? source.groupId : null,
    groupName: typeof source.resolvedGroupName === "string"
      ? source.resolvedGroupName
      : typeof source.groupName === "string" && !source.groupId
        ? null
        : typeof source.groupName === "string"
          ? source.groupName
          : null,
    resolvedAt: typeof source.resolvedAt === "string" ? source.resolvedAt : null,
    lastError: typeof source.lastError === "string" ? source.lastError : null,
  }
}
