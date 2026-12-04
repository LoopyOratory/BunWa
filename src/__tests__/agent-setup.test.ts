import 'reflect-metadata';
import { beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { Hono } from 'hono';
import { Subject } from 'rxjs';
import { container } from 'tsyringe';
import { BunSqliteClient, SqlAgentStore } from '../core/agent/agent.sql';
import { agentService, setAgentStoreForTests } from '../core/agent/agent.service';
import { chatRuntime } from '../core/agent/chat-runtime';
import { createAgentsRouter } from '../api/agents.routes';
import { SessionManager } from '../core/manager.core';
import { AuditService } from '../core/audit/audit.service';

process.env.BUNWA_API_KEY = 'agent-setup-test-key';
process.env.BUNWA_KEY_ENCRYPTION_SECRET ??= 'test-secret';

// The API-key middleware audits every request; give it an in-memory audit DB.
container.registerInstance(AuditService, new AuditService(new Database(':memory:')));

/**
 * Creating an agent used to be a leap of faith: the record was saved as a
 * draft, the chat model was configured somewhere else, and nothing said why a
 * finished agent stayed silent. These tests pin the new contract — one request
 * makes a live agent, and an impossible request says exactly what is missing.
 */

let working: string[] = [];
container.registerInstance(
  SessionManager,
  {
    getSessions: async () => working.map((name) => ({ name, status: 'WORKING' })),
  } as unknown as SessionManager,
);

const app = new Hono();
app.route('/api/agents', createAgentsRouter());

async function call(method: string, path: string, body?: unknown) {
  return app.request(path, {
    method,
    headers: { 'x-api-key': process.env.BUNWA_API_KEY ?? '', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function configureChatModel() {
  await agentService.updateModelRoleSettings('chat', {
    provider: 'openai-compatible',
    baseUrl: 'https://model.test/v1',
    model: 'test-model',
    apiKey: 'test-key',
  });
}

beforeEach(async () => {
  const store = new SqlAgentStore(new BunSqliteClient(new Database(':memory:')));
  await store.init();
  setAgentStoreForTests(store);
  working = ['vivita'];
});

describe('agent templates', () => {
  test('lists the four starters', async () => {
    const res = await call('GET', '/api/agents/templates');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { templates: Array<{ id: string; name: string }> };
    expect(body.templates.map((template) => template.id)).toEqual(['support', 'sales', 'faq', 'booking']);
  });
});

describe('agent setup readiness', () => {
  test('is not ready without a chat model, and says what to do', async () => {
    const res = await call('GET', '/api/agents/setup');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ready: boolean; checks: Array<{ id: string; ok: boolean; fix?: { label: string } }> };
    expect(body.ready).toBe(false);
    expect(body.checks.find((check) => check.id === 'session')?.ok).toBe(true);
    const model = body.checks.find((check) => check.id === 'chatModel');
    expect(model?.ok).toBe(false);
    expect(model?.fix?.label).toBe('Set the chat model');
    expect(body.sessions).toEqual(['vivita']);
  });

  test('is ready once the chat role can be called', async () => {
    await configureChatModel();
    const body = (await (await call('GET', '/api/agents/setup')).json()) as { ready: boolean };
    expect(body.ready).toBe(true);
  });
});

describe('one-shot agent creation', () => {
  test('composes the prompt, binds the sessions and goes live in one request', async () => {
    await configureChatModel();
    const res = await call('POST', '/api/agents', {
      name: 'Vivita Support',
      purpose: 'Help customers choose the right shoes',
      sessions: ['vivita'],
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { agent: any; next: string[] };
    expect(body.agent.status).toBe('active');
    expect(body.agent.prompt).toContain('You Help customers choose the right shoes.');
    expect(body.agent.prompt).toContain('Never invent prices');
    expect(body.agent.settings.chat).toEqual({ enabled: true, session: 'vivita', sessions: ['vivita'] });
    expect(body.agent.settings.reviewEnabled).toBe(true);
    expect(body.next).toContain('test-message');
  });

  test('defaults to the only working session when none is named', async () => {
    await configureChatModel();
    const body = (await (await call('POST', '/api/agents', { name: 'Support', purpose: 'Answer questions' })).json()) as {
      agent: any;
    };
    expect(body.agent.settings.chat.sessions).toEqual(['vivita']);
    expect(body.agent.status).toBe('active');
  });

  test('refuses to build an agent that has no model to speak with', async () => {
    const res = await call('POST', '/api/agents', { name: 'Support', purpose: 'Answer questions' });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { checks: Array<{ id: string; ok: boolean }> };
    expect(body.checks.find((check) => check.id === 'chatModel')?.ok).toBe(false);
  });

  test('refuses when no WhatsApp session is working', async () => {
    await configureChatModel();
    working = [];
    const res = await call('POST', '/api/agents', { name: 'Support', purpose: 'Answer questions' });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { message: string }).message).toContain('No WhatsApp session');
  });

  test('asks which session when several are working', async () => {
    await configureChatModel();
    working = ['vivita', 'loopy'];
    const res = await call('POST', '/api/agents', { name: 'Support', purpose: 'Answer questions' });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { workingSessions: string[] }).workingSessions).toEqual(['vivita', 'loopy']);
  });

  test('rejects an unknown template by name', async () => {
    await configureChatModel();
    const res = await call('POST', '/api/agents', { name: 'Support', purpose: 'Answer', template: 'wizard' });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { message: string }).message).toContain("Unknown template 'wizard'");
  });

  test('validates the request body', async () => {
    const res = await call('POST', '/api/agents', { purpose: 'No name at all' });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { issues: Array<{ path: string }> };
    expect(body.issues.some((issue) => issue.path === 'name')).toBe(true);
  });

  test('keeps the legacy shape working', async () => {
    const res = await call('POST', '/api/agents', {
      name: 'Legacy',
      prompt: 'Pasted prompt',
      settings: { chat: { enabled: false, session: '', sessions: [] } },
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { agent: any };
    expect(body.agent.status).toBe('draft');
    expect(body.agent.prompt).toBe('Pasted prompt');
    expect(body.agent.settings.chat.enabled).toBe(false);
  });

  test('a legacy create that binds sessions is live too', async () => {
    const res = await call('POST', '/api/agents', {
      name: 'Legacy bound',
      settings: { chat: { enabled: true, session: 'vivita', sessions: ['vivita'] } },
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { agent: any }).agent.status).toBe('active');
  });
});

describe('pause stops the chat runtime', () => {
  test('a paused agent does not answer; the next bound agent does', async () => {
    const store = new SqlAgentStore(new BunSqliteClient(new Database(':memory:')));
    await store.init();
    setAgentStoreForTests(store);

    const paused = await store.createAgent({
      name: 'Paused',
      status: 'paused',
      settings: { chat: { enabled: true, session: 's1', sessions: ['s1'] } },
    });
    const active = await store.createAgent({
      name: 'Active',
      status: 'active',
      settings: { chat: { enabled: true, session: 's1', sessions: ['s1'] } },
    });
    // A second session only the paused agent is bound to.
    await store.createAgent({
      name: 'Paused only',
      status: 'paused',
      settings: { chat: { enabled: true, session: 'paused-only', sessions: ['paused-only'] } },
    });
    expect(paused.id).not.toBe(active.id);

    const resolved = await (chatRuntime as any).boundAgentId('s1');
    expect(resolved).toBe(active.id);
    expect(await (chatRuntime as any).boundAgentId('paused-only')).toBe('');

    (chatRuntime as any).configure({
      manager: {
        getSession: () => {
          throw new Error('not running');
        },
        getSessionEvents: () => new Subject(),
      },
      logger: { info: () => {}, warn: () => {} },
    });
    await (chatRuntime as any).start();
    const bound = [...((chatRuntime as any).boundSessions as Set<string>)];
    expect(bound).toContain('s1');
    expect(bound).not.toContain('paused-only');
    await store.close();
  });
});
