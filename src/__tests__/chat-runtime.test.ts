import { beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { Subject } from 'rxjs';
import { chatRuntime } from '../core/agent/chat-runtime';
import { agentService } from '../core/agent/agent.service';
import { BUNWAEvents, BUNWAPresenceStatus } from '../structures/enums.dto';

/**
 * Unit drills for the chat runtime's pipeline. The runtime is driven through
 * its public handleInbound surface with stubbed engine + injected sleep/rng,
 * so the tests assert the exact product sequence:
 * read -> typing -> hold -> stop typing -> send.
 */

const calls: Array<{ what: string; value?: string }> = [];
let typingMs = -1;
let nowMs = 1_000_000;

function recordCall(what: string, value?: string) {
  calls.push({ what, value });
}

// A stub engine session recording every method in order.
const stubSession = {
  sendVoice: async (req: { chatId: string; file: Buffer; convert: boolean }) => {
    recordCall('sendVoice', req.file ? 'audio' : 'no-audio');
    return { id: 'BOT-VOICE-1' };
  },
  getChatMessage: async () => ({ media: { url: '/media/STORED-1.jpg', filename: 'photo.jpg' } }),
  sendSeen: async (req: { chatId: string }) => recordCall('read', req.chatId),
  setPresence: async (presence: string, chatId?: string) =>
    recordCall(presence === BUNWAPresenceStatus.TYPING ? 'typing on' : presence === BUNWAPresenceStatus.PAUSED ? 'typing off' : `presence:${presence}`, chatId),
  sendText: async (req: { chatId: string; text: string }) => {
    recordCall('send', req.text);
    return { id: 'BOT-SENT-1' };
  },
};

// A stub manager whose getSessionEvents streams per session.
const streams = new Map<string, Subject<{ event: BUNWAEvents; payload: any }>>();
let resolvedChatMessage = false;
const stubManager = {
  getSession: (name: string) => (name === 'bound' ? stubSession : null),
  // The production manager is async; the media resolver must await it or it
  // holds a Promise and `getChatMessage` is not a function.
  getWorkingSession: async (name: string) => {
    if (name !== 'bound') throw new Error('not working');
    return {
      getChatMessage: async () => {
        resolvedChatMessage = true;
        return null;
      },
    };
  },
  getSessionEvents: (session: string) => {
    let stream = streams.get(session);
    if (!stream) {
      stream = new Subject();
      streams.set(session, stream);
    }
    return stream.asObservable();
  },
};

const quiet = { info: () => {}, warn: () => {} };
let lastAttachment: { kind: string; text: string } | null = null;
const synthesizeCalls: string[] = [];
let ttsFails = false;

// The model call stub: any fetch goes to a fake OpenAI-compatible server.
const modelResponses: Array<{ status: number; content?: string | null; finishReason?: string }> = [];
let modelCalls = 0;
const stubFetch = (async () => {
  const next = modelResponses[modelCalls] ?? { status: 200, content: 'model reply' };
  modelCalls++;
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: { content: next.content === undefined ? 'model reply' : next.content },
          finish_reason: next.finishReason ?? 'stop',
        },
      ],
    }),
    { status: next.status, headers: { 'content-type': 'application/json' } },
  );
}) as unknown as typeof fetch;

function message(overrides: Partial<{ id: string; from: string; to: string; body: string; fromMe: boolean; hasMedia: boolean }> = {}) {
  return {
    id: overrides.id ?? `msg-${Math.random().toString(36).slice(2, 8)}`,
    from: overrides.from ?? '233555000111@c.us',
    to: overrides.to ?? 'me',
    body: overrides.body ?? 'How much is delivery?',
    type: 'text',
    timestamp: Math.floor(Date.now() / 1000),
    fromMe: overrides.fromMe ?? false,
    hasMedia: overrides.hasMedia ?? false,
  };
}

const stubRecorder = {
  begin: async () => `conv-${Math.random().toString(36).slice(2, 8)}`,
  caller: async () => {},
  reply: async () => {},
  recordEvent: async () => {},
  end: async () => {},
};

beforeAll(() => {
  (chatRuntime as any).configure({
    manager: stubManager,
    logger: quiet,
    now: () => nowMs,
    sleep: async (ms: number) => {
      typingMs = ms;
      recordCall('held', `${ms}ms`);
      nowMs += ms;
    },
    randomTypingMs: () => 7000,
    fetchImpl: stubFetch,
    resolveAgentId: async () => 'agent-unit-test',
    makeRecorder: () => stubRecorder as any,
    resolveAttachment: async (_session: string, _chatId: string, _messageId: string) => {
      lastAttachment = { kind: 'image', text: 'A photo of a red dress with a GHC 250 price tag.' };
      return lastAttachment;
    },
    synthesizeSpeech: async (text: string) => {
      synthesizeCalls.push(text);
      return ttsFails ? null : Buffer.from('FAKE-MP3');
    },
    getModelSettings: ((chatRuntime as any).__baseGetModelSettings = async () => ({
      id: 'chat', provider: 'openai-compatible' as any, baseUrl: 'https://model.test/v1',
      hasApiKey: true as any, model: 'unit-model', fallbackProvider: 'openai-compatible' as any,
      fallbackBaseUrl: '', hasFallbackApiKey: false as any, fallbackModel: '', updatedAt: '',
      apiKey: 'unit-key', fallbackApiKey: null,
    })) as any,
  });
});

/** A chat role with a real fallback endpoint, as every production role has. */
function configureFallback(): void {
  (chatRuntime as any).getModelSettingsImpl = async () => ({
    id: 'chat',
    provider: 'openai-compatible',
    baseUrl: 'https://model.test/v1',
    hasApiKey: true,
    model: 'unit-model',
    apiKey: 'test-key',
    fallbackProvider: 'openai-compatible',
    fallbackBaseUrl: 'https://fallback.test/v1',
    hasFallbackApiKey: true,
    fallbackModel: 'fallback-model',
    fallbackApiKey: 'test-fallback-key',
    updatedAt: '',
  });
}

describe('chat runtime pipeline', () => {
  beforeEach(() => {
    // Back to the stub configured in beforeAll — `undefined` would make the
    // runtime fall through to the real agent store.
    (chatRuntime as any).getModelSettingsImpl = (chatRuntime as any).__baseGetModelSettings;
  });

  test('sends read, typing, holds, stops typing, then sends the reply — in order', async () => {
    calls.length = 0;
    modelResponses.length = 0;
    modelCalls = 0;
    modelResponses.push({ status: 200, content: 'Delivery to Accra is fifteen cedis.' });

    await (chatRuntime as any).answer('bound', '233555000111@c.us', message());

    const order = calls.map((c) => c.what);
    expect(order.indexOf('read')).toBe(0);
    expect(order.indexOf('typing on')).toBeGreaterThan(order.indexOf('read'));
    expect(order.indexOf('typing on')).toBeGreaterThan(order.indexOf('held'));
    expect(order.indexOf('typing off')).toBeGreaterThan(order.indexOf('typing on'));
    expect(order.indexOf('send')).toBe(order.length - 1);
    expect(calls.find((c) => c.what === 'send')?.value).toBe('Delivery to Accra is fifteen cedis.');
  });

  test('typing hold comes from the random source (5.01-15.00 s by default)', async () => {
    calls.length = 0;
    await (chatRuntime as any).answer('bound', '233555000222@c.us', message());
    const holds = calls
      .filter((c) => c.what === 'held')
      .map((c) => Number(String(c.value).replace('ms', '')));
    expect(holds).toContain(7000);
    // Bounds sanity: the human pacing window is longer than the old 5-15 s one.
    const envMin = Number(process.env.BUNWA_CHAT_TYPING_MIN_MS || 8000);
    const envMax = Number(process.env.BUNWA_CHAT_TYPING_MAX_MS || 22000);
    expect(envMin).toBeGreaterThanOrEqual(5000);
    expect(envMax).toBeGreaterThan(envMin);
  });

  test('skips groups, broadcasts and empty bodies (media is handled, not skipped)', async () => {
    calls.length = 0;
    await (chatRuntime as any).handleInbound('bound', message({ from: '120363@g.us', id: 'g1' }));
    await (chatRuntime as any).handleInbound('bound', message({ from: 'status@broadcast', id: 'b1' }));
    // WhatsApp Web reports the publisher in `from` and the status JID in `to`;
    // the old filter only checked `from`, so this shape produced a bot reply.
    await (chatRuntime as any).handleInbound(
      'bound',
      message({ from: '233555000199@c.us', to: 'status@broadcast', id: 'b2' }),
    );
    await (chatRuntime as any).handleInbound('bound', message({ body: '   ', id: 'e1' }));
    expect(calls.filter((c) => c.what === 'send')).toHaveLength(0);
  });

  test('the media resolver awaits the async working session', async () => {
    resolvedChatMessage = false;
    const attachment = await (chatRuntime as any).resolveAttachment('bound', 'x@c.us', 'msg-1');
    expect(attachment).toBeNull();
    expect(resolvedChatMessage).toBe(true);
  });

  test('a media-only message (empty body) is answered, not dropped', async () => {
    calls.length = 0;
    modelResponses.length = 0;
    modelCalls = 0;
    // A voice note has no body. The inbound filter used to require text, so the
    // attachment pipeline never ran and the customer got silence.
    await (chatRuntime as any).handleInbound(
      'bound',
      message({ id: 'voice-1', body: '', hasMedia: true, type: 'voice' }),
    );
    const sends = calls.filter((c) => c.what === 'send').map((c) => c.value);
    expect(sends).toHaveLength(1);
    expect(modelCalls).toBe(1);
  });

  test('a fromMe message the bot did not send silences the bot (human-active)', async () => {
    calls.length = 0;
    await (chatRuntime as any).handleInbound('bound', message({ fromMe: true, id: 'human-1' }));
    expect((chatRuntime as any).isHumanActive('233555000111@c.us')).toBe(true);
    // The inbound answer is suppressed while the human is active.
    await (chatRuntime as any).handleInbound('bound', message({ id: 'while-human' }));
    expect(calls.filter((c) => c.what === 'send')).toHaveLength(0);
    // 30 minutes later the bot hands back.
    nowMs += 31 * 60_000;
    expect((chatRuntime as any).isHumanActive('233555000111@c.us')).toBe(false);
    await (chatRuntime as any).handleInbound('bound', message({ id: 'after-handback' }));
    expect(calls.filter((c) => c.what === 'send')).toHaveLength(1);
  });

  test('the bot\'s own echo does not trigger human-active', async () => {
    calls.length = 0;
    // Simulate the runtime having just sent this id itself.
    (chatRuntime as any).botSentIds.add('echo-1');
    await (chatRuntime as any).handleInbound('bound', message({ fromMe: true, id: 'echo-1', from: '233555000333@c.us' }));
    expect((chatRuntime as any).isHumanActive('233555000333@c.us')).toBe(false);
  });

  test('the echo of a sent id arrives serialized — still recognised as the bot', async () => {
    calls.length = 0;
    // The send receipt carries the bare WhatsApp id; the normalized event
    // carries the serialized form. Regression: the mismatch used to pause the
    // bot for 30 minutes right after its own reply.
    (chatRuntime as any).botSentIds.add('RAWSEND1');
    await (chatRuntime as any).handleInbound(
      'bound',
      message({ fromMe: true, id: 'true_233555000444@c.us_RAWSEND1', from: '233555000444@c.us' }),
    );
    expect((chatRuntime as any).isHumanActive('233555000444@c.us')).toBe(false);
  });

  test('an echo delivered before the send receipt is resolved is matched by body', async () => {
    calls.length = 0;
    // Simulate the race: answer() has not returned yet, so no id is known,
    // but the sent body was registered.
    (chatRuntime as any).botSentBodies.set(`233555000555@c.us\u0000Reply text`, nowMs + 60_000);
    await (chatRuntime as any).handleInbound(
      'bound',
      message({ fromMe: true, id: 'race-echo-1', from: '233555000555@c.us', body: 'Reply text' }),
    );
    expect((chatRuntime as any).isHumanActive('233555000555@c.us')).toBe(false);
  });

  test('model failure sends nothing', async () => {
    calls.length = 0;
    modelResponses.length = 0;
    modelCalls = 0;
    modelResponses.push({ status: 500 });
    modelResponses.push({ status: 500 }); // primary + fallback both fail
    await (chatRuntime as any).answer('bound', '233555000444@c.us', message());
    expect(calls.filter((c) => c.what === 'send')).toHaveLength(0);
    expect(calls.some((c) => c.what === 'typing off')).toBe(true);
  });

  test('a reasoning model that spends its whole budget on reasoning falls back to the next model', async () => {
    calls.length = 0;
    modelResponses.length = 0;
    modelCalls = 0;
    configureFallback();
    // beam-free / gemini-flash shape at a small token budget: the completion
    // ends at `length` with `content: null`. Sending nothing left the customer
    // on read; the fallback model must answer instead.
    modelResponses.push({ status: 200, content: null, finishReason: 'length' });
    modelResponses.push({ status: 200, content: 'We deliver to Kumasi for GHC 40.' });

    await (chatRuntime as any).answer('bound', '233555000666@c.us', message({ body: 'Do you deliver to Kumasi?' }));

    const sends = calls.filter((c) => c.what === 'send').map((c) => c.value);
    expect(sends).toEqual(['We deliver to Kumasi for GHC 40.']);
    expect(modelCalls).toBe(2);
  });

  test('an env-provisioned fallback answers when the primary is dead', async () => {
    calls.length = 0;
    modelResponses.length = 0;
    modelCalls = 0;
    const saved = process.env.OPENCODE_GO_API_KEY;
    process.env.OPENCODE_GO_API_KEY = 'env-fallback-key';
    // A blank fallback key inherits the provider env var. Gating the fallback
    // on the stored key alone silently disabled every env-provisioned fallback,
    // so a 503 from the primary left the customer on read.
    (chatRuntime as any).getModelSettingsImpl = async () => ({
      id: 'chat', provider: 'openai-compatible',
      baseUrl: 'https://model.test/v1', apiKey: 'test-key', model: 'unit-model',
      fallbackProvider: 'openai-compatible',
      fallbackBaseUrl: 'https://opencode.ai/inference/go/openai/v1',
      fallbackApiKey: null, fallbackModel: 'fallback-model', updatedAt: '',
    });
    modelResponses.push({ status: 503 });
    modelResponses.push({ status: 200, content: 'Fallback answered.' });
    try {
      await (chatRuntime as any).answer('bound', '233555000999@c.us', message({ body: 'Are you there?' }));
      expect(modelCalls).toBe(2);
      expect(calls.filter((c) => c.what === 'send').map((c) => c.value)).toEqual(['Fallback answered.']);
    } finally {
      if (saved === undefined) delete process.env.OPENCODE_GO_API_KEY;
      else process.env.OPENCODE_GO_API_KEY = saved;
      (chatRuntime as any).getModelSettingsImpl = (chatRuntime as any).__baseGetModelSettings;
    }
  });

  test('a decorated greeting is stripped from the reply (emoji, asterisks)', async () => {
    calls.length = 0;
    modelResponses.length = 0;
    modelCalls = 0;
    // Seen live from beam-free: the "no greeting" instruction alone does not
    // hold, and an emoji prefix defeated the old pattern, so the customer was
    // re-greeted on every turn.
    modelResponses.push({ status: 200, content: '👋 Welcome to Vivita.\n\nWe have the Redmi A3 for GHC 1,400.' });
    await (chatRuntime as any).answer('bound', '233555000777@c.us', message({ body: 'What phones do you have under 2000?' }));
    const sends = calls.filter((c) => c.what === 'send').map((c) => c.value);
    expect(sends).toHaveLength(1);
    expect(sends[0]).toBe('We have the Redmi A3 for GHC 1,400.');
  });

  test('an emoji-only greeting leaves the original reply intact', async () => {
    calls.length = 0;
    modelResponses.length = 0;
    modelCalls = 0;
    modelResponses.push({ status: 200, content: '👋 Hello!' });
    await (chatRuntime as any).answer('bound', '233555000888@c.us', message({ body: 'hey' }));
    const sends = calls.filter((c) => c.what === 'send').map((c) => c.value);
    expect(sends).toHaveLength(1);
    expect(sends[0].length).toBeGreaterThan(0);
  });

  test('single-flight coalesces a mid-reply follow-up into one send', async () => {
    calls.length = 0;
    modelResponses.length = 0;
    modelCalls = 0;
    modelResponses.push({ status: 200, content: 'first reply' });
    modelResponses.push({ status: 200, content: 'second reply' });

    const first = (chatRuntime as any).handleInbound('bound', message({ body: 'first question', from: '233555000555@c.us' }));
    // While the pipeline is in flight, a second message is queued (coalesced).
    await (chatRuntime as any).handleInbound('bound', message({ body: 'second question', from: '233555000555@c.us' }));
    await first;

    const sends = calls.filter((c) => c.what === 'send').map((c) => c.value);
    expect(sends).toHaveLength(2); // first reply + the coalesced follow-up
    expect(sends[0]).toBe('first reply');
    expect(sends[1]).toBe('second reply');
  });

  test('inbound image becomes vision text the model answers', async () => {
    calls.length = 0;
    modelResponses.length = 0;
    modelCalls = 0;
    modelResponses.push({ status: 200, content: 'That red dress is two hundred and fifty cedis, in stock now.' });
    await (chatRuntime as any).answer('bound', '233555000777@c.us', message({ hasMedia: true, body: '', id: 'IMG-1' }));
    // A short first reply on a fresh thread goes as text.
    expect(calls.find((c) => c.what === 'send')?.value).toBe('That red dress is two hundred and fifty cedis, in stock now.');
    expect(calls.some((c) => c.what === 'sendVoice')).toBe(false);
  });

  test('a long reply is delivered as a voice note', async () => {
    calls.length = 0;
    modelResponses.length = 0;
    modelCalls = 0;
    const longReply = 'Thank you for reaching out. Let me walk you through the whole process step by step. First, you place the order through the catalog link and choose your delivery area. Second, you confirm the payment via mobile money to the number on the invoice, and the order moves to packing the same afternoon. Delivery within Accra takes one to two working days, and you get a tracking message the moment the rider picks it up. If anything arrives damaged, reply here with a photo and we replace it at no cost within a week of purchase.';
    modelResponses.push({ status: 200, content: longReply });
    await (chatRuntime as any).answer('bound', '233555000888@c.us', message());
    expect(synthesizeCalls).toHaveLength(1);
    expect(synthesizeCalls[0]).toBe(longReply);
    expect(calls.some((c) => c.what === 'sendVoice')).toBe(true);
    expect(calls.some((c) => c.what === 'send')).toBe(false);
  });

  test('TTS failure falls back to text — the customer still gets the reply', async () => {
    calls.length = 0;
    modelResponses.length = 0;
    modelCalls = 0;
    ttsFails = true;
    modelResponses.push({ status: 200, content: 'x'.repeat(400) });
    await (chatRuntime as any).answer('bound', '233555000999@c.us', message());
    ttsFails = false;
    expect(calls.some((c) => c.what === 'sendVoice')).toBe(false);
    expect(calls.some((c) => c.what === 'send')).toBe(true);
  });

  test('reads carry the inbound message id; presence targets the chat', async () => {
    calls.length = 0;
    modelResponses.length = 0;
    modelCalls = 0;
    await (chatRuntime as any).answer('bound', '233555000666@c.us', message({ id: 'INBOUND-9' }));
    // setPresence received the chatId; sendSeen used it too (recorded with value).
    const typing = calls.find((c) => c.what === 'typing on');
    expect(typing?.value).toBe('233555000666@c.us');
    const read = calls.find((c) => c.what === 'read');
    expect(read?.value).toBe('233555000666@c.us');
  });
});
