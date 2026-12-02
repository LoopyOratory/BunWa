/**
 * Chat bindings accept the legacy single `session` and the newer `sessions[]`.
 * Reading both here keeps old agents working while the dashboard moves to a
 * multi-select: one agent can answer on several WhatsApp accounts.
 */
export interface ChatBindingSettings {
  enabled?: boolean;
  session?: unknown;
  sessions?: unknown;
}

export function readChatSessions(chat: unknown): string[] {
  if (!chat || typeof chat !== 'object' || Array.isArray(chat)) return [];
  const record = chat as Record<string, unknown>;
  if (record.enabled !== true) return [];

  const values: unknown[] = [];
  if (Array.isArray(record.sessions)) values.push(...record.sessions);
  if (typeof record.session === 'string') values.push(record.session);

  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const name = value.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    result.push(name);
  }
  return result;
}
