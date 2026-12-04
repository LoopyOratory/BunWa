/**
 * Typed shape over the agent `settings` bag.
 *
 * `settings` is still stored as JSON for backward compatibility, but the
 * fields the product depends on are declared here once instead of being
 * re-invented in every route. The quick-create schema is the validated front
 * door for "make me an agent" requests; unknown keys pass through so older
 * clients and future settings are never rejected by accident.
 */
import { z } from 'zod';
import { readChatSessions } from './chat-bindings';

export const quickCreateAgentSchema = z
  .object({
    name: z.string().trim().min(1, 'name is required').max(120),
    /** One sentence: what the agent is for. Composes the prompt when none is pasted. */
    purpose: z.string().trim().max(2000).optional(),
    /** WhatsApp session names the agent answers on. Omit to use the only working session. */
    sessions: z.array(z.string().trim().min(1)).max(20).optional(),
    /** Template id from GET /api/agents/templates. */
    template: z.string().trim().max(40).optional(),
  })
  .passthrough();

export type QuickCreateAgentInput = z.infer<typeof quickCreateAgentSchema>;

/** Field-level errors in the shape the dashboard renders. */
export function validationIssues(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
}

/** The WhatsApp sessions an agent is bound to. */
export function boundSessions(settings: Record<string, unknown> | undefined): string[] {
  return readChatSessions(settings?.chat);
}

/**
 * An agent that is bound to a session is live the moment it is created —
 * there is nothing left to switch on. Only an unbound agent stays a draft.
 */
export function statusForBinding(sessions: string[]): 'active' | 'draft' {
  return sessions.length > 0 ? 'active' : 'draft';
}

/** Build the chat binding block from session names. */
export function chatBinding(sessions: string[]): { enabled: boolean; session: string; sessions: string[] } {
  return {
    enabled: sessions.length > 0,
    // The single-session form keeps older readers working.
    session: sessions[0] ?? '',
    sessions,
  };
}
