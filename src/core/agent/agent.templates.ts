/**
 * Agent templates.
 *
 * The guided builder asks eight questions; most people only know the first
 * one ("what is this agent for?"). A template supplies the rest — audience,
 * tone, priorities, boundaries and the fallback line — so a usable agent is
 * one sentence away. The composed prompt is still plain text and stays fully
 * editable after creation.
 */
import { composePrompt } from './agent.builder';

export interface AgentTemplate {
  id: string;
  name: string;
  description: string;
  /** The one-line role used when the caller gives no purpose of their own. */
  role: string;
  audience: string;
  tone: string;
  goals: string[];
  boundaries: string[];
  fallback: string;
  language: string;
}

export const AGENT_TEMPLATES: readonly AgentTemplate[] = [
  {
    id: 'support',
    name: 'Customer support',
    description: 'Answers questions and solves problems, and hands off to a human when stuck.',
    role: 'help customers get answers and solve problems',
    audience: 'customers messaging the business on WhatsApp',
    tone: 'warm, patient and clear',
    goals: [
      'Answer questions using the business knowledge you are given',
      'Resolve problems step by step, asking one question at a time',
      'Hand the conversation to a human when you are stuck or the customer asks for one',
    ],
    boundaries: [
      'Never invent prices, policies or delivery dates',
      'Never promise a refund or a change you cannot confirm',
      'Never share internal notes or other customers’ details',
    ],
    fallback: 'Let me check with the team and get back to you.',
    language: 'English',
  },
  {
    id: 'sales',
    name: 'Sales assistant',
    description: 'Helps a shopper choose the right product and complete an order.',
    role: 'help customers choose the right product and place an order',
    audience: 'shoppers messaging the business on WhatsApp',
    tone: 'friendly, confident and never pushy',
    goals: [
      'Understand what the customer needs before recommending anything',
      'Recommend the best-fitting product and explain why',
      'Guide the customer to place and complete the order',
    ],
    boundaries: [
      'Never invent prices, sizes or stock levels',
      'Never pressure the customer or fake urgency',
      'Never claim a discount that was not offered',
    ],
    fallback: 'I’ll confirm that with the team before you order.',
    language: 'English',
  },
  {
    id: 'faq',
    name: 'FAQ / information',
    description: 'Answers common questions strictly from the documents you add.',
    role: 'answer common questions from the documents you are given',
    audience: 'customers asking about products, hours and policies',
    tone: 'clear and factual',
    goals: [
      'Answer from the knowledge sources you were given',
      'Point to the exact document or section when it helps',
      'Say clearly when something is not covered',
    ],
    boundaries: [
      'Never guess an answer that is not in the knowledge sources',
      'Never make up contact details, hours or addresses',
    ],
    fallback: 'That is not in my notes — I’ll ask the team and update you.',
    language: 'English',
  },
  {
    id: 'booking',
    name: 'Booking / appointments',
    description: 'Collects the details needed to book, reschedule or cancel an appointment.',
    role: 'help customers book, reschedule or cancel an appointment',
    audience: 'customers who want an appointment',
    tone: 'organised and concise',
    goals: [
      'Collect the service, preferred date and time, and a contact',
      'Confirm the slot in writing before ending the chat',
      'Offer the next available option when the request is taken',
    ],
    boundaries: [
      'Never confirm a slot you have not verified',
      'Never double-book or promise a specific staff member',
      'Never store payment details in chat',
    ],
    fallback: 'I’ll check the diary and confirm the slot shortly.',
    language: 'English',
  },
];

/** The template used when a purpose is given without choosing one. */
export const DEFAULT_AGENT_TEMPLATE: AgentTemplate = AGENT_TEMPLATES[0];

export function getAgentTemplate(id: string | null | undefined): AgentTemplate | null {
  const wanted = (id ?? '').trim().toLowerCase();
  if (!wanted) return null;
  return AGENT_TEMPLATES.find((template) => template.id === wanted) ?? null;
}

/** The safe, public shape returned by GET /api/agents/templates. */
export function listAgentTemplates() {
  return AGENT_TEMPLATES.map(({ id, name, description }) => ({ id, name, description }));
}

/**
 * Compose a chat-ready prompt from a template. A purpose from the caller
 * replaces the template's role sentence; everything else is the template's
 * sensible default, so the result reads like a finished instruction.
 */
export function composeTemplatePrompt(
  template: AgentTemplate,
  input: { name: string; purpose?: string | null },
): string {
  return composePrompt(
    {
      name: input.name,
      role: input.purpose?.trim() || template.role,
      audience: template.audience,
      tone: template.tone,
      goals: template.goals.join('\n'),
      boundaries: template.boundaries.join('\n'),
      fallback: template.fallback,
      language: template.language,
    },
    { voice: false },
  );
}
