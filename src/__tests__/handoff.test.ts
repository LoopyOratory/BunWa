import { describe, expect, test } from 'bun:test';
import {
  HANDOFF_GROUP_SUBJECT_LIMIT,
  buildHandoffGroupName,
  formatHandoffMessage,
  isHandoffRequest,
  normalizeHandoffAdmins,
  normalizeGroupSubject,
  readHandoffSettings,
  resolveHandoffGroup,
  toAdminJid,
  applyHandoffResult,
} from '../core/agent/handoff';
import type { Agent } from '../core/agent/agent.types';

function agent(settings: Record<string, unknown> = {}): Agent {
  return {
    id: 'agent-123',
    name: 'Vivita Support',
    status: 'active',
    prompt: '',
    model: null,
    fallbackModel: null,
    voice: null,
    settings,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function fakeSession(groups: any[] = [], overrides: Record<string, unknown> = {}) {
  const calls = {
    getGroups: 0,
    createGroup: [] as Array<{ name: string; participants: string[] }>,
    addParticipants: [] as Array<{ id: string; participants: string[] }>,
    descriptions: [] as Array<{ id: string; description: string }>,
  };
  return {
    calls,
    getGroups: async () => {
      calls.getGroups += 1;
      return groups;
    },
    getGroupParticipants: async () => [],
    createGroup: async (request: { name: string; participants: string[] }) => {
      calls.createGroup.push(request);
      return { id: '120363000000000000@g.us', name: request.name, participants: request.participants };
    },
    addParticipants: async (id: string, request: { participants: string[] }) => {
      calls.addParticipants.push({ id, participants: request.participants });
    },
    setDescription: async (id: string, description: string) => {
      calls.descriptions.push({ id, description });
    },
    ...overrides,
  };
}

const managerWith = (session: any) => ({
  getWorkingSession: async () => session,
});

describe('handoff group naming', () => {
  test('uses a deterministic, human-readable subject when it fits', () => {
    const name = buildHandoffGroupName({
      agentName: 'Sup',
      agentId: 'agent-123',
      session: 'personal',
    });
    expect(name).toStartWith('BunWa Handoff · personal · Sup · ');
    expect(name).toMatch(/[0-9A-F]{4}$/);
    expect(name.length).toBeLessThanOrEqual(HANDOFF_GROUP_SUBJECT_LIMIT);
  });

  test('falls back to a stable hash for a long session and agent name', () => {
    const input = {
      agentName: 'A very long customer support agent name',
      agentId: 'agent-123',
      session: 'a-very-long-session-name',
    };
    const first = buildHandoffGroupName(input);
    const second = buildHandoffGroupName(input);
    expect(first).toBe(second);
    expect(first.length).toBeLessThanOrEqual(HANDOFF_GROUP_SUBJECT_LIMIT);
    expect(first).toStartWith('BunWa Handoff');
  });

  test('keeps a custom subject and compares subjects case/space-insensitively', () => {
    expect(
      buildHandoffGroupName({ agentName: 'Support', agentId: 'agent-123', session: 'personal', customName: '  Vei’s  Handoffs  ' }),
    ).toBe('Vei’s Handoffs');
    expect(normalizeGroupSubject('  BUNWA   H · Personal · Support ')).toBe('bunwa h · personal · support');
  });
});

describe('handoff recipients', () => {
  test('accepts comma/newline lists, phone numbers and JIDs, and de-duplicates', () => {
    expect(normalizeHandoffAdmins('233509981202, +233 20 993 3360\n@ama\n233509981202')).toEqual([
      '233509981202',
      '+233 20 993 3360',
      '@ama',
    ]);
    expect(toAdminJid('233509981202')).toBe('233509981202@c.us');
    expect(toAdminJid('+233 20 993 3360')).toBe('233209933360@c.us');
    expect(toAdminJid('233205167388@s.whatsapp.net')).toBe('233205167388@c.us');
    expect(toAdminJid('@ama')).toBeNull();
  });

  test('reads old settings and defaults missing fields safely', () => {
    const parsed = readHandoffSettings(agent({ chat: { enabled: true, session: 'personal' } }));
    expect(parsed.enabled).toBe(false);
    expect(parsed.session).toBe('personal');
    expect(parsed.admins).toEqual([]);
    expect(parsed.createIfMissing).toBe(true);
  });
});

describe('handoff provisioning', () => {
  test('finds an existing group and adds missing admins instead of creating a duplicate', async () => {
    const name = buildHandoffGroupName({ agentName: 'Vivita Support', agentId: 'agent-123', session: 'personal' });
    const session = fakeSession(
      [
        { id: '12036301@g.us', subject: name, participants: ['233509981202@c.us'] },
      ],
      { getGroupParticipants: async () => ['233509981202@c.us'] },
    );
    const result = await resolveHandoffGroup(managerWith(session), agent({ handoff: { enabled: true, session: 'personal', admins: ['233509981202', '233205167388'] } }));
    expect(result.ok).toBe(true);
    expect(result.found).toBe(true);
    expect(result.created).toBe(false);
    expect(result.groupId).toBe('12036301@g.us');
    expect(result.added).toEqual(['233205167388@c.us']);
    expect(session.calls.createGroup).toHaveLength(0);
    expect(session.calls.addParticipants).toEqual([{ id: '12036301@g.us', participants: ['233205167388@c.us'] }]);
  });

  test('creates a group with the exact subject and admin participants when it does not exist', async () => {
    const name = buildHandoffGroupName({ agentName: 'Vivita Support', agentId: 'agent-123', session: 'personal' });
    const session = fakeSession([]);
    const result = await resolveHandoffGroup(managerWith(session), agent({ handoff: { enabled: true, session: 'personal', admins: ['233509981202', '233205167388'] } }));
    expect(result.ok).toBe(true);
    expect(result.created).toBe(true);
    expect(session.calls.createGroup).toHaveLength(1);
    expect(session.calls.createGroup[0].name).toBe(name);
    expect(session.calls.createGroup[0].participants).toEqual(['233509981202@c.us', '233205167388@c.us']);
    expect(session.calls.descriptions[0].description).toContain('Agent: Vivita Support');
  });

  test('does not create a group without valid admins', async () => {
    const session = fakeSession([]);
    const result = await resolveHandoffGroup(managerWith(session), agent({ handoff: { enabled: true, session: 'personal', admins: [] } }));
    expect(result.ok).toBe(false);
    expect(result.error).toContain('admin');
    expect(session.calls.createGroup).toHaveLength(0);
  });

  test('persists the resolved id without replacing the admin list', () => {
    const next = applyHandoffResult(
      { handoff: { enabled: true, session: 'personal', admins: ['233509981202'] } },
      {
        ok: true,
        session: 'personal',
        groupName: 'BunWa H · personal · Support',
        groupId: '12036301@g.us',
        created: true,
        found: false,
        admins: ['233509981202'],
        adminJids: ['233509981202@c.us'],
        added: [],
        warnings: [],
        error: null,
        searchedGroups: 0,
      },
    );
    expect((next.handoff as any).groupId).toBe('12036301@g.us');
    expect((next.handoff as any).admins).toEqual(['233509981202']);
  });
});

describe('handoff trigger', () => {
  test('recognises clear requests for a person without firing on ordinary support language', () => {
    expect(isHandoffRequest('Can I speak to a human please?')).toBe(true);
    expect(isHandoffRequest('I need a real person')).toBe(true);
    expect(isHandoffRequest('Please transfer me to an agent')).toBe(true);
    expect(isHandoffRequest('What are your support hours?')).toBe(false);
    expect(isHandoffRequest('The agent model is slow')).toBe(false);
  });

  test('formats one group update with the customer and session in it', () => {
    const message = formatHandoffMessage({
      agentName: 'Support',
      session: 'personal',
      customer: '233209933360@c.us',
      reason: 'customer asked for a person',
      lastMessage: 'Can I speak to a human?',
    });
    expect(message).toContain('Human handoff requested');
    expect(message).toContain('233209933360@c.us');
    expect(message).toContain('personal');
    expect(message).toContain('Can I speak to a human?');
  });
});
