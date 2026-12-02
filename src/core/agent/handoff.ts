import { createHash } from 'node:crypto';
import type { Agent } from './agent.types';
import { readChatSessions } from './chat-bindings';

/**
 * Handoff groups are deliberately boring and deterministic:
 *
 *   BunWa H · <session> · <agent>
 *
 * WhatsApp subjects are short (25 characters), so a long session/agent pair
 * falls back to a stable four-character hash. The exact subject is the lookup
 * key: provisioning never trusts a cached id alone, because a group can be
 * renamed, deleted, or created by another engine instance.
 */
export const HANDOFF_GROUP_SUBJECT_LIMIT = 100;
export const HANDOFF_DEFAULT_PREFIX = 'BunWa Handoff';
export const MAX_HANDOFF_ADMINS = 20;

export interface HandoffSettings {
  enabled: boolean;
  session: string;
  admins: string[];
  /** A user-supplied subject. Empty means the deterministic default. */
  groupName: string;
  /** The exact subject the last lookup used; separate from the custom input. */
  resolvedGroupName: string | null;
  groupId: string | null;
  createIfMissing: boolean;
  resolvedAt: string | null;
  lastError: string | null;
}

export interface HandoffProvisionResult {
  ok: boolean;
  session: string;
  groupName: string;
  groupId: string | null;
  created: boolean;
  found: boolean;
  admins: string[];
  adminJids: string[];
  added: string[];
  warnings: string[];
  error: string | null;
  searchedGroups: number;
}

type GroupLike = Record<string, unknown>;
type HandoffSession = {
  getGroups: (pagination?: Record<string, unknown>) => Promise<unknown>;
  getContacts?: (pagination?: Record<string, unknown>) => Promise<unknown>;
  getGroupParticipants?: (id: string) => Promise<unknown>;
  createGroup?: (request: { name: string; participants: string[] }) => Promise<unknown>;
  addParticipants?: (id: string, request: { participants: string[] }) => Promise<unknown>;
  setDescription?: (id: string, description: string) => Promise<unknown>;
  refreshGroups?: () => Promise<unknown>;
};

type HandoffManager = {
  getWorkingSession: (name: string) => Promise<unknown>;
};

/** Read settings without trusting any one shape from old agents. */
export function readHandoffSettings(agent: Pick<Agent, 'settings'>): HandoffSettings {
  const raw = agent.settings?.handoff;
  const handoff = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  const chat = agent.settings?.chat && typeof agent.settings.chat === 'object'
    ? (agent.settings.chat as Record<string, unknown>)
    : {};
  const chatSessions = readChatSessions(chat);
  const session = typeof handoff.session === 'string'
    ? handoff.session.trim()
    : (chatSessions[0] ?? '');
  return {
    enabled: handoff.enabled === true,
    session,
    admins: normalizeHandoffAdmins(handoff.admins),
    groupName: typeof handoff.groupName === 'string' ? handoff.groupName.trim() : '',
    resolvedGroupName: typeof handoff.resolvedGroupName === 'string'
      ? handoff.resolvedGroupName.trim()
      : null,
    groupId: typeof handoff.groupId === 'string' && handoff.groupId.trim() ? handoff.groupId.trim() : null,
    createIfMissing: handoff.createIfMissing !== false,
    resolvedAt: typeof handoff.resolvedAt === 'string' ? handoff.resolvedAt : null,
    lastError: typeof handoff.lastError === 'string' ? handoff.lastError : null,
  };
}

/** A group subject has to fit WhatsApp's limit and remain human-scannable. */
export function sanitizeHandoffSubject(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[·\s-]+|[·\s-]+$/g, '')
    .trim();
}

export function buildHandoffGroupName(input: {
  agentName: string;
  agentId: string;
  session: string;
  customName?: string | null;
}): string {
  const custom = sanitizeHandoffSubject(input.customName ?? '');
  if (custom) return custom.slice(0, HANDOFF_GROUP_SUBJECT_LIMIT).trim();
  const session = sanitizeHandoffSubject(input.session) || 'default';
  const agent = sanitizeHandoffSubject(input.agentName) || 'agent';
  const hash = createHash('sha1')
    .update(`${input.agentId}\u0000${session}`)
    .digest('hex')
    .slice(0, 4)
    .toUpperCase();
  const candidate = `${HANDOFF_DEFAULT_PREFIX} · ${session} · ${agent} · ${hash}`;
  if (candidate.length <= HANDOFF_GROUP_SUBJECT_LIMIT) return candidate;
  const short = `${HANDOFF_DEFAULT_PREFIX} · ${session} · ${hash}`;
  if (short.length <= HANDOFF_GROUP_SUBJECT_LIMIT) return short;
  return `${HANDOFF_DEFAULT_PREFIX} · ${session.slice(0, 60)} · ${hash}`.slice(0, HANDOFF_GROUP_SUBJECT_LIMIT).trim();
}

export function normalizeGroupSubject(value: unknown): string {
  return sanitizeHandoffSubject(String(value ?? ''))
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Accepts the dashboard's comma/newline separated list as well as an array.
 * Values stay human-readable here; JID resolution happens against the live
 * session because handles need the contact directory.
 */
export function normalizeHandoffAdmins(value: unknown): string[] {
  const values = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[\n,;]+/)
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of values) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
    if (result.length >= MAX_HANDOFF_ADMINS) break;
  }
  return result;
}

/** Plain phone numbers become @c.us. Explicit JIDs are kept. Handles stay raw. */
export function toAdminJid(value: string): string | null {
  const raw = value.trim().replace(/^whatsapp:/i, '');
  if (!raw) return null;
  if (/^[^\s@]+@(?:c\.us|s\.whatsapp\.net|lid)$/i.test(raw)) {
    return raw.replace(/@s\.whatsapp\.net$/i, '@c.us');
  }
  if (raw.includes('@')) return null;
  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return `${digits}@c.us`;
}

function isHandle(value: string): boolean {
  return value.startsWith('@') || (/[a-z_]/i.test(value) && !/^\d/.test(value));
}

function normalizeContactField(value: unknown): string {
  return String(value ?? '').trim().toLowerCase().replace(/^@/, '');
}

function contactJid(contact: GroupLike): string | null {
  const id = contact.id;
  if (typeof id === 'string') return id;
  if (id && typeof id === 'object') {
    const serialized = (id as Record<string, unknown>)._serialized;
    if (typeof serialized === 'string') return serialized;
  }
  return null;
}

async function resolveHandle(session: HandoffSession, handle: string): Promise<{ jid: string | null; warning: string | null }> {
  if (typeof session.getContacts !== 'function') {
    return { jid: null, warning: `Could not resolve handle ${handle}: the session has no contact directory.` };
  }
  let contacts: unknown;
  try {
    contacts = await session.getContacts({});
  } catch {
    return { jid: null, warning: `Could not resolve handle ${handle}: contact lookup failed.` };
  }
  const list = Array.isArray(contacts)
    ? contacts
    : contacts && typeof contacts === 'object'
      ? Object.values(contacts as Record<string, unknown>)
      : [];
  const needle = normalizeContactField(handle);
  const matches = list.filter((item) => {
    if (!item || typeof item !== 'object') return false;
    const contact = item as GroupLike;
    return [contact.username, contact.name, contact.pushName, contact.pushname, contact.phone]
      .some((field) => normalizeContactField(field) === needle);
  });
  const jids = [...new Set(matches.map(contactJid).filter((jid): jid is string => Boolean(jid)))];
  if (jids.length === 1) return { jid: jids[0], warning: null };
  if (jids.length > 1) {
    return { jid: null, warning: `Handle ${handle} matches more than one contact; use the phone number instead.` };
  }
  return { jid: null, warning: `Could not resolve handle ${handle}; add the phone number instead.` };
}

function groupList(raw: unknown): GroupLike[] {
  if (Array.isArray(raw)) return raw.filter((item): item is GroupLike => Boolean(item) && typeof item === 'object');
  if (raw && typeof raw === 'object') {
    return Object.values(raw as Record<string, unknown>).filter(
      (item): item is GroupLike => Boolean(item) && typeof item === 'object',
    );
  }
  return [];
}

function groupIdOf(group: GroupLike | null | undefined): string | null {
  if (!group) return null;
  const id = group.id;
  if (typeof id === 'string') return id;
  if (id && typeof id === 'object') {
    const serialized = (id as Record<string, unknown>)._serialized;
    if (typeof serialized === 'string') return serialized;
  }
  return null;
}

function participantJidOf(participant: unknown): string | null {
  if (typeof participant === 'string') return participant;
  if (!participant || typeof participant !== 'object') return null;
  const record = participant as GroupLike;
  const id = record.id;
  if (typeof id === 'string') return id;
  if (id && typeof id === 'object') {
    const serialized = (id as Record<string, unknown>)._serialized;
    if (typeof serialized === 'string') return serialized;
  }
  if (typeof record.jid === 'string') return record.jid;
  return null;
}

function sameParticipant(a: string, b: string): boolean {
  const normalize = (value: string) => value.replace(/@[^@]+$/, '').replace(/[^\d]/g, '');
  const left = normalize(a);
  const right = normalize(b);
  return Boolean(left && right && left === right);
}

function handoffDescription(agent: Agent, session: string, admins: string[]): string {
  return [
    'BunWa human handoff group',
    `Agent: ${agent.name} (${agent.id})`,
    `Session: ${session}`,
    `Admins: ${admins.join(', ') || 'none'}`,
    'Managed by BunWa. Do not rename this group; the exact subject is the lookup key.',
  ].join('\n').slice(0, 2048);
}

function resultBase(settings: HandoffSettings, groupName: string): HandoffProvisionResult {
  return {
    ok: false,
    session: settings.session,
    groupName,
    groupId: null,
    created: false,
    found: false,
    admins: settings.admins,
    adminJids: [],
    added: [],
    warnings: [],
    error: null,
    searchedGroups: 0,
  };
}

/**
 * Find the group by its exact normalized subject, add missing admins, or create
 * it when allowed. This is intentionally idempotent: calling it on every agent
 * save is safe and does not duplicate the group.
 */
export async function resolveHandoffGroup(
  manager: HandoffManager,
  agent: Agent,
  input: Partial<HandoffSettings> = {},
): Promise<HandoffProvisionResult> {
  const settings: HandoffSettings = { ...readHandoffSettings(agent), ...input };
  settings.admins = normalizeHandoffAdmins(settings.admins);
  const groupName = settings.groupName
    ? buildHandoffGroupName({
        agentName: agent.name,
        agentId: agent.id,
        session: settings.session,
        customName: settings.groupName,
      })
    : buildHandoffGroupName({
        agentName: agent.name,
        agentId: agent.id,
        session: settings.session,
      });
  const result = resultBase(settings, groupName);
  if (!settings.session) {
    result.error = 'Choose a WhatsApp session before creating the handoff group.';
    return result;
  }
  if (!settings.admins.length) {
    result.error = 'Add at least one admin phone number or handle.';
    return result;
  }

  let rawSession: unknown;
  try {
    rawSession = await manager.getWorkingSession(settings.session);
  } catch (error) {
    result.error = `Session ${settings.session} is not working: ${error instanceof Error ? error.message : String(error)}`;
    return result;
  }
  const session = rawSession as HandoffSession;
  if (!session || typeof session.getGroups !== 'function') {
    result.error = `Session ${settings.session} cannot list groups.`;
    return result;
  }

  // The admin list may contain @usernames; resolve them against the live
  // contact directory. Direct phone numbers and JIDs never need a lookup.
  const adminJids: string[] = [];
  for (const admin of settings.admins) {
    const direct = toAdminJid(admin);
    if (direct) {
      adminJids.push(direct);
      continue;
    }
    if (!isHandle(admin)) {
      result.warnings.push(`Ignored ${admin}: use a phone number with country code or a WhatsApp JID.`);
      continue;
    }
    const resolved = await resolveHandle(session, admin);
    if (resolved.jid) adminJids.push(resolved.jid);
    if (resolved.warning) result.warnings.push(resolved.warning);
  }
  result.adminJids = [...new Set(adminJids)];

  if (typeof session.refreshGroups === 'function') {
    try {
      await session.refreshGroups();
    } catch {
      // A stale cache is still worth searching; this is best-effort.
    }
  }

  let groups: GroupLike[] = [];
  try {
    groups = groupList(await session.getGroups({}));
  } catch (error) {
    result.error = `Could not list groups: ${error instanceof Error ? error.message : String(error)}`;
    return result;
  }
  result.searchedGroups = groups.length;
  const target = normalizeGroupSubject(groupName);
  const existing = groups.find((group) => {
    const subject = group.subject ?? group.name ?? group.title;
    return normalizeGroupSubject(subject) === target;
  });

  if (existing) {
    const groupId = groupIdOf(existing);
    if (!groupId) {
      result.error = `Found "${groupName}" but the engine returned no group id.`;
      return result;
    }
    result.ok = true;
    result.found = true;
    result.groupId = groupId;

    let participants: string[] = [];
    if (typeof session.getGroupParticipants === 'function') {
      try {
        const rawParticipants = await session.getGroupParticipants(groupId);
        participants = (Array.isArray(rawParticipants) ? rawParticipants : [])
          .map(participantJidOf)
          .filter((jid): jid is string => Boolean(jid));
      } catch {
        result.warnings.push('Could not read the group participants; checking the cached participant list.');
      }
    }
    if (!participants.length && Array.isArray(existing.participants)) {
      participants = existing.participants.map(participantJidOf).filter((jid): jid is string => Boolean(jid));
    }
    const missing = result.adminJids.filter(
      (jid) => !participants.some((participant) => sameParticipant(participant, jid)),
    );
    if (missing.length && typeof session.addParticipants === 'function') {
      try {
        await session.addParticipants(groupId, { participants: missing });
        result.added = missing;
      } catch (error) {
        result.warnings.push(`Could not add ${missing.join(', ')}: ${error instanceof Error ? error.message : String(error)}`);
      }
    } else if (missing.length) {
      result.warnings.push(`Missing admins (${missing.join(', ')}) and the engine cannot add participants.`);
    }
    return result;
  }

  if (!settings.createIfMissing) {
    result.error = `No group named "${groupName}" exists and create-if-missing is off.`;
    return result;
  }
  if (!result.adminJids.length) {
    result.error = 'No valid admin recipients; the group was not created.';
    return result;
  }
  if (typeof session.createGroup !== 'function') {
    result.error = 'This session engine cannot create groups.';
    return result;
  }

  try {
    const created = await session.createGroup({ name: groupName, participants: result.adminJids });
    const createdGroup = created && typeof created === 'object' ? (created as GroupLike) : null;
    result.groupId = groupIdOf(createdGroup);
    if (!result.groupId) {
      // Some engines return only a status. A short refresh/search is safer than
      // reporting a group that the next save cannot find.
      await new Promise((resolve) => setTimeout(resolve, 400));
      try {
        groups = groupList(await session.getGroups({}));
        const found = groups.find((group) => normalizeGroupSubject(group.subject ?? group.name) === target);
        result.groupId = groupIdOf(found);
      } catch {
        // The creation call may still have succeeded; surface the missing id.
      }
    }
    if (!result.groupId) {
      result.error = `Created "${groupName}" but could not read its id; run find-or-create again.`;
      return result;
    }
    result.ok = true;
    result.created = true;
    if (typeof session.setDescription === 'function') {
      try {
        await session.setDescription(result.groupId, handoffDescription(agent, settings.session, settings.admins));
      } catch {
        // The group subject is the lookup key; description support varies by
        // engine/WhatsApp Web build and must not fail provisioning.
      }
    }
    return result;
  } catch (error) {
    result.error = `Could not create "${groupName}": ${error instanceof Error ? error.message : String(error)}`;
    return result;
  }
}

/** Persist only the safe, useful outcome; never replace the admin list. */
export function applyHandoffResult(settings: Record<string, unknown>, result: HandoffProvisionResult): Record<string, unknown> {
  const existing = settings.handoff && typeof settings.handoff === 'object' && !Array.isArray(settings.handoff)
    ? (settings.handoff as Record<string, unknown>)
    : {};
  return {
    ...settings,
    handoff: {
      ...existing,
      resolvedGroupName: result.groupName,
      groupId: result.groupId,
      resolvedAt: new Date().toISOString(),
      lastError: result.error,
    },
  };
}

/** A deliberately conservative trigger for a customer asking for a person. */
export function isHandoffRequest(text: string): boolean {
  const body = text.trim();
  if (!body) return false;
  const patterns = [
    /\b(real|live|actual)\s+(person|human|agent|representative)\b/i,
    /\b(speak|talk|chat|connect|transfer|handover|hand\s*off)\s+(me\s+|us\s+)?(to|with)\s+(a\s+|an\s+)?(human|person|agent|representative|operator|manager|supervisor|someone)\b/i,
    /\b(human|representative|operator|supervisor)\b.*\b(please|now|help|available)\b/i,
    /\b(customer\s+(service|support|care)|support\s+team)\b/i,
  ];
  return patterns.some((pattern) => pattern.test(body));
}

export function formatHandoffMessage(input: {
  agentName: string;
  session: string;
  customer: string;
  reason: string;
  lastMessage: string;
}): string {
  return [
    '🚨 Human handoff requested',
    '',
    `Agent: ${input.agentName}`,
    `Session: ${input.session}`,
    `Customer: ${input.customer}`,
    `Reason: ${input.reason}`,
    '',
    `Last message: ${input.lastMessage.slice(0, 500) || '(media only)'}`,
    '',
    'Reply to the customer in their chat to take over. BunWa will pause automatic replies here.',
  ].join('\n');
}
