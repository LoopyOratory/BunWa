/**
 * The dashboard view of `settings.chat`. Mirrors the server reader so the
 * cards and the header agree on what "replies on" means.
 */
export function readAgentSessions(settings: Record<string, unknown> | undefined): string[] {
  const chat = settings?.chat
  if (!chat || typeof chat !== "object" || Array.isArray(chat)) return []
  const record = chat as Record<string, unknown>
  if (record.enabled !== true) return []

  const values: unknown[] = []
  if (Array.isArray(record.sessions)) values.push(...record.sessions)
  if (typeof record.session === "string") values.push(record.session)

  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    if (typeof value !== "string") continue
    const name = value.trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    result.push(name)
  }
  return result
}
