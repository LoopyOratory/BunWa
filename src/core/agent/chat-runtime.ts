/**
 * Chat runtime — the piece that answers inbound WhatsApp chats.
 *
 * Pipeline per the product spec, deliberately human-paced:
 *   read (sendSeen) -> typing indicator held a random 5.01-15.00 s ->
 *   stop typing -> send the reply.
 *
 * No engine is patched: this subscribes to the same normalized event stream
 * the /ws monitor uses (manager.getSessionEvents with MESSAGE and
 * MESSAGE_ANY) and drives the session's existing sendSeen / setPresence /
 * sendText surface. An agent opts in per session via
 * `settings.chat = { enabled: true, session: 'calltest' }`.
 *
 * Guardrails (platform rules, not options):
 * - The bot never replies while a human is active: any fromMe message the
 *   runtime did not send itself marks the chat human-active for 30 minutes
 *   (auto-handback), so an admin answering from their phone stops the bot
 *   from talking over them.
 * - Group chats and broadcasts are out of scope for v1 (skipped, logged once).
 * - Every turn is persisted through the runtime recorder, and the engagement
 *   heartbeat lights the "Chatting with X" badge during a reply.
 * - Model failures record a `model.error` event and send nothing — an
 *   error-reply loop is worse than a late reply.
 */

/**
 * The environment variable a provider reads when the stored api key is blank.
 * Mirrors the dashboard's "leave the key blank to use the env var" behaviour.
 */
function providerEnvApiKey(baseUrl: string | null | undefined): string {
  const url = (baseUrl ?? '').toLowerCase();
  if (url.includes('opencode.ai')) return process.env.OPENCODE_GO_API_KEY?.trim() || '';
  if (url.includes('openai.com')) return process.env.OPENAI_API_KEY?.trim() || '';
  if (url.includes('generativelanguage') || url.includes('googleapis.com')) {
    return process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || '';
  }
  if (url.includes('anthropic.com')) return process.env.ANTHROPIC_API_KEY?.trim() || '';
  return '';
}

/**
 * Strip leading greetings from a reply. Models (especially free ones) tend to
 * add "Hi there!", "Hello!", etc. even when told not to. This is a safety net.
 */
function stripLeadingGreeting(text: string): string {
  // Models decorate greetings: "👋 Welcome to Vivita.", "*Hi there*, ...".
  // Strip the leading emoji/asterisks before matching, or the pattern misses
  // and the customer gets re-greeted on every turn.
  const greetingPatterns = [
    /^[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F*_~\s]*(?=(hi|hello|hey|hiya|howdy|greetings|good\b|welcome\b))/iu,
    /^(hi|hello|hey|hiya|howdy|greetings|good (morning|afternoon|evening|day))[!,.\s]*/i,
    /^(hi there|hello there|hey there|hiya there)[!,.\s]*/i,
    /^(welcome back|welcome to vivita|welcome)[!,.\s]*/i,
  ];
  let result = text.trim();
  let stripped = false;
  for (const pattern of greetingPatterns) {
    const next = result.replace(pattern, '');
    if (next !== result) {
      stripped = true;
      result = next;
    }
  }
  // If we stripped everything, return original
  if (!result.trim()) return text.trim();
  // Only re-capitalize when a greeting was actually removed — otherwise this
  // silently rewrites the model's casing (e.g. "first reply" → "First reply").
  if (!stripped) return result.trim();
  result = result.charAt(0).toUpperCase() + result.slice(1);
  return result.trim();
}

import type { SessionManager } from '../manager.core';
import { agentService } from './agent.service';
import { RuntimeRecorder } from './runtime-recorder';
import { readAttachment, MAX_ATTACHMENT_BYTES, type AttachmentInput } from './attachment-reader';
import { readMediaFile } from '../../mcp/tools/media.tools';
import { synthesizeSpeech } from './tts';
import { humanizeConfig, readDelayMs, sendPauseMs, typingMsForReply } from './humanize';
import { applyHandoffResult, formatHandoffMessage, isHandoffRequest, readHandoffSettings, resolveHandoffGroup } from './handoff';
import { readChatSessions } from './chat-bindings';
import type { Agent, ModelSettingsSecrets } from './agent.types';
import { BUNWAPresenceStatus, BUNWAEvents } from '../../structures/enums.dto';

/** Typing hold bounds. 5.01 s floor on purpose: an even 5.0 s reads as a bot. */
const TYPING_MIN_MS = Number(process.env.BUNWA_CHAT_TYPING_MIN_MS || 5010);
const TYPING_MAX_MS = Number(process.env.BUNWA_CHAT_TYPING_MAX_MS || 15000);
/** A human reply silences the bot for this long, then it hands back. */
const HUMAN_ACTIVE_HAND_BACK_MINUTES = Number(process.env.BUNWA_CHAT_HAND_BACK_MINUTES || 30);
/** How long the model may take before the reply is abandoned (ms). */
const MODEL_TIMEOUT_MS = 45_000;
// An attachment that cannot be fetched (expired media, a stalled Signal
// session, a wedged download) must degrade to a note, never silence.
const ATTACHMENT_TIMEOUT_MS = 20_000;
/**
 * Reasoning models (beam-free, deepseek, gemini-flash) spend completion tokens
 * on hidden reasoning before the visible answer. With a small budget they stop
 * at `finish_reason: length` with `content: null` and the customer gets
 * nothing, so the budget has to leave room for reasoning plus the reply.
 */
const MODEL_MAX_TOKENS = Number(process.env.BUNWA_CHAT_MAX_TOKENS || 2048);
/** Conversation turns included as history for the model. */
const HISTORY_TURNS = 12;
/** Replies longer than this go out as voice notes (audio, per product rule). */
const AUDIO_REPLY_MIN_CHARS = Number(process.env.BUNWA_CHAT_AUDIO_MIN_CHARS || 300);
/** A back-and-forth (this many customer turns in the conversation) goes audio. */
const AUDIO_REPLY_MIN_TURNS = Number(process.env.BUNWA_CHAT_AUDIO_MIN_TURNS || 3);

export interface NormalizedChatMessage {
  id: string;
  from: string;
  to: string;
  author?: string;
  body: string;
  type: string;
  timestamp: number;
  fromMe: boolean;
  hasMedia?: boolean;
}

interface ChatRuntimeDeps {
  manager: SessionManager;
  logger?: Pick<Console, 'info' | 'warn'>;
  /** Injectable clock/sleep/rng for tests. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  randomTypingMs?: () => number;
  fetchImpl?: typeof fetch;
  /** Injectable bindings/recorder/model-settings for tests. */
  resolveAgentId?: (session: string) => Promise<string>;
  makeRecorder?: (agentId: string, chatId: string) => RuntimeRecorder;
  getModelSettings?: () => Promise<ModelSettingsSecrets | null>;
  /** Inbound media -> text (vision description, document text, STT transcript). */
  resolveAttachment?: (session: string, chatId: string, messageId: string, caption?: string) => Promise<{ kind: string; text: string } | null>;
  synthesizeSpeech?: (text: string) => Promise<Buffer | null>;
}

const isGroup = (jid: string) => jid.endsWith('@g.us');
const isBroadcast = (jid: string) => jid.endsWith('@broadcast') || jid.endsWith('@status');
/**
 * WhatsApp delivers a status update with the publisher in `from` and
 * `status@broadcast` in `to` on some engines. Checking only `from` let the bot
 * answer status updates, so check both sides and the engine's status type.
 */
const isStatusUpdate = (payload: NormalizedChatMessage) =>
  payload.from === 'status@broadcast' ||
  payload.to === 'status@broadcast' ||
  payload.from.endsWith('@status') ||
  payload.to.endsWith('@status') ||
  payload.type === 'status';

class ChatRuntimeService {
  private manager: SessionManager | null = null;
  private logger: Pick<Console, 'info' | 'warn'> = console;
  private now: () => number = () => Date.now();
  private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms));
  private randomTypingMs: () => number = () => TYPING_MIN_MS + Math.random() * Math.max(0, TYPING_MAX_MS - TYPING_MIN_MS);
  /** True when a test injected a typing duration; production uses humanize. */
  private typingOverride = false;
  private fetchImpl: typeof fetch = fetch;
  private resolveAgentIdImpl?: (session: string) => Promise<string>;
  private makeRecorderImpl?: (agentId: string, chatId: string) => RuntimeRecorder;
  private getModelSettingsImpl?: () => Promise<ModelSettingsSecrets | null>;
  private resolveAttachmentImpl?: (session: string, chatId: string, messageId: string, caption?: string) => Promise<{ kind: string; text: string } | null>;
  private synthesizeSpeechImpl?: (text: string) => Promise<Buffer | null>;

  /** Live subscriptions: session -> unsubscribe. */
  private subscriptions = new Map<string, () => void>();
  /**
   * The session object each subscription was attached to. SessionManager.start()
   * builds a fresh engine object for every start, so a subscription made before
   * a pairing/restart points at the old object and never sees messages again.
   */
  private subscribedSession = new Map<string, unknown>();
  /** Chats where a human replied recently: chatId -> humanActiveUntil (ms). */
  private humanActiveUntil = new Map<string, number>();
  /** Message ids this runtime sent, so its own echoes are not mistaken for human replies. */
  private botSentIds = new Set<string>();
  /**
   * Sent text keyed by chat+body, with an expiry. The id check covers the
   * normal path; this covers the race where the echo is delivered before the
   * send receipt resolves, and engines that return a serialized id.
   */
  private botSentBodies = new Map<string, number>();
  /** Per-chat single-flight: an in-flight pipeline swallows rapid follow-ups. */
  private inFlight = new Map<string, boolean>();
  private pending = new Map<string, NormalizedChatMessage>();
  /** Message ids already handled (replays must not re-answer). */
  private handledIds = new Set<string>();

  /** Bound sessions (for polling fallback). */
  private boundSessions = new Set<string>();
  /** Polling timer for unread messages (fallback when events don't fire). */
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  configure(deps: ChatRuntimeDeps): void {
    this.manager = deps.manager ?? this.manager;
    this.logger = deps.logger ?? this.logger;
    if (deps.now) this.now = deps.now;
    if (deps.sleep) this.sleep = deps.sleep;
    if (deps.randomTypingMs) {
      this.randomTypingMs = deps.randomTypingMs;
      this.typingOverride = true;
    }
    if (deps.fetchImpl) this.fetchImpl = deps.fetchImpl;
    else if (typeof this.fetchImpl !== 'function') this.fetchImpl = globalThis.fetch;
    if (deps.resolveAgentId) this.resolveAgentIdImpl = deps.resolveAgentId;
    if (deps.makeRecorder) this.makeRecorderImpl = deps.makeRecorder;
    if (deps.getModelSettings) this.getModelSettingsImpl = deps.getModelSettings;
    if (deps.resolveAttachment) this.resolveAttachmentImpl = deps.resolveAttachment;
    if (deps.synthesizeSpeech) this.synthesizeSpeechImpl = deps.synthesizeSpeech;
  }

  /**
   * Subscribe the runtime to every session an agent is bound to. Idempotent;
   * call again after the binding set changes.
   */
  async start(): Promise<void> {
    if (!this.manager) return;
    const agents = await agentService.listAgents();
    const bound = new Map<string, Agent[]>();
    for (const agent of agents) {
      const sessions = readChatSessions((agent.settings as Record<string, unknown> | undefined)?.chat);
      for (const session of sessions) {
        bound.set(session, [...(bound.get(session) ?? []), agent]);
      }
    }

    // Save bound sessions for polling fallback.
    this.boundSessions = new Set(bound.keys());

    // Subscribe new sessions, drop gone ones.
    for (const session of bound.keys()) {
      let current: unknown;
      // A stopped/not-yet-started session has no event stream yet; subscribing
      // here would latch onto an empty observable forever. Skip it and let the
      // periodic refresh pick it up once the manager has a live object.
      try {
        current = this.manager.getSession(session);
      } catch {
        continue;
      }
      const existing = this.subscriptions.get(session);
      if (existing && this.subscribedSession.get(session) === current) continue;
      if (existing) {
        existing();
        this.subscriptions.delete(session);
        this.subscribedSession.delete(session);
        this.logger.info?.(`chat runtime: session '${session}' restarted — resubscribing`);
      }
      const unsubscribe = this.subscribeSession(session);
      this.subscriptions.set(session, unsubscribe);
      this.subscribedSession.set(session, current);
      this.logger.info?.(`chat runtime: listening for inbound messages on session '${session}'`);
    }
    for (const [session, unsubscribe] of this.subscriptions) {
      if (!bound.has(session)) {
        unsubscribe();
        this.subscriptions.delete(session);
        this.subscribedSession.delete(session);
        this.logger.info?.(`chat runtime: no agent bound to '${session}', unsubscribed`);
      }
    }

    this.startPolling();
  }

  stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const unsubscribe of this.subscriptions.values()) unsubscribe();
    this.subscriptions.clear();
    this.botSentBodies.clear();
  }

  private startPolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.pollUnread().catch((err) =>
        this.logger?.warn?.(`chat runtime: poll error: ${String(err)}`),
      );
    }, 4000);
  }

  private async pollUnread(): Promise<void> {
    if (!this.manager) return;
    for (const session of this.boundSessions) {
      if (!this.manager.isRunning(session)) continue;
      const whatsapp = this.manager.getSession(session);
      if (!whatsapp) continue;
      let chats: any[] = [];
      try {
        chats = await (whatsapp as any).getChats?.({ limit: 1000, offset: 0 });
      } catch {
        continue;
      }
      if (!Array.isArray(chats)) continue;
      for (const chat of chats) {
        if (!chat?.id || !chat.unreadCount) continue;
        if (isGroup(chat.id) || isBroadcast(chat.id)) continue;
        let msgs: any[] = [];
        try {
          msgs = await (whatsapp as any).getChatMessages?.(chat.id, { limit: 5 }, {});
        } catch {
          continue;
        }
        if (!Array.isArray(msgs) || !msgs.length) continue;
        // Find the latest inbound (fromMe false) message.
        const inboundMsgs = msgs.filter((m: any) => !m.fromMe);
        if (!inboundMsgs.length) continue;
        const m = inboundMsgs[inboundMsgs.length - 1];
        if (!m || m.fromMe) continue;
        if (!m.body?.trim() && !m.hasMedia) continue;
        const payload: NormalizedChatMessage = {
          id: m.id,
          from: m.from || chat.id,
          to: m.to,
          body: m.body || '',
          type: m.type,
          timestamp: m.timestamp,
          fromMe: false,
          hasMedia: Boolean(m.hasMedia),
        };
        if ((this.humanActiveUntil.get(chat.id) ?? 0) > this.now()) continue;
        // Route the polling fallback through the same pipeline as the event
        // path: dedupe, logging, in-flight coalescing and attachment handling
        // must not differ by discovery path. Two independent calls into
        // answer() used to resolve the same document twice — one reply, one
        // 20s timeout and a duplicate note.
        try {
          await (whatsapp as any).sendSeen?.({ chatId: chat.id, messageId: payload.id });
        } catch {
          // A read receipt is best-effort; polling still answers.
        }
        await this.onMessage(session, BUNWAEvents.MESSAGE, payload);
      }
    }
  }

  private subscribeSession(session: string): () => void {
    if (!this.manager) return () => {};
    const stream = this.manager.getSessionEvents(session, [BUNWAEvents.MESSAGE, BUNWAEvents.MESSAGE_ANY]);
    const subscription = stream.subscribe({
      next: (tagged: { event: BUNWAEvents; payload: NormalizedChatMessage }) => {
        void this.onMessage(session, tagged.event, tagged.payload);
      },
      error: (err) => this.logger.warn?.(`chat runtime: '${session}' stream error: ${String(err)}`),
    });
    return () => subscription.unsubscribe();
  }

  private async onMessage(session: string, event: BUNWAEvents, payload: NormalizedChatMessage): Promise<void> {
    if (!payload?.from) return;
    if (isStatusUpdate(payload)) return;

    // Outbound: watch for human replies (the bot's own echoes are expected).
    if (payload.fromMe) {
      // `payload.id` is the serialized WAHA id (`true_<chat>_<id>`), while a
      // send receipt carries the bare WhatsApp id. Compare the trailing id so
      // the bot's own echo is not mistaken for a human reply.
      const bareId = payload.id.includes('_')
        ? payload.id.slice(payload.id.lastIndexOf('_') + 1)
        : payload.id;
      const echoKey = `${payload.from}\u0000${payload.body ?? ''}`;
      const bodyEchoUntil = this.botSentBodies.get(echoKey) ?? 0;
      const ownEcho =
        this.botSentIds.has(payload.id) ||
        this.botSentIds.has(bareId) ||
        (bodyEchoUntil > this.now() && Boolean(payload.body));
      if (!ownEcho) {
        this.humanActiveUntil.set(payload.from, this.now() + HUMAN_ACTIVE_HAND_BACK_MINUTES * 60_000);
        this.logger.info?.(`chat runtime: human reply detected in '${payload.from}' — bot pauses for ${HUMAN_ACTIVE_HAND_BACK_MINUTES} min`);
      } else {
        this.botSentIds.delete(payload.id);
        this.botSentIds.delete(bareId);
        this.botSentBodies.delete(echoKey);
      }
      return;
    }

    // Inbound (MESSAGE carries inbound only on both engines).
    if (event !== BUNWAEvents.MESSAGE) return;
    const chatId = payload.from;
    if (isBroadcast(chatId)) return;
    if (isGroup(chatId)) {
      this.logger.info?.(`chat runtime: skipping group message in '${chatId}' (v1 handles 1:1 chats)`);
      return;
    }
    if (!payload.body?.trim() && !payload.hasMedia) return;
    this.logger.info?.(
      `chat runtime: inbound ${payload.type}${payload.hasMedia ? ' (media)' : ''} from '${chatId}'`,
    );
    if ((this.humanActiveUntil.get(chatId) ?? 0) > this.now()) return;

    // The event path and the polling fallback serialize the same message
    // differently (`false_<chat>_<id>` vs `<id>`). Dedupe on the bare id per
    // chat, or the same document/image is resolved twice — one reply, one
    // timeout and a duplicate note.
    const bareId = payload.id.includes('_')
      ? payload.id.slice(payload.id.lastIndexOf('_') + 1)
      : payload.id;
    const dedupeKey = `${chatId}\u0000${bareId}`;
    if (this.handledIds.has(dedupeKey)) return;
    this.handledIds.add(dedupeKey);
    if (this.handledIds.size > 5000) this.handledIds.clear();

    // Single-flight per chat: while replying, keep only the newest message.
    if (this.inFlight.get(chatId)) {
      this.pending.set(chatId, payload);
      return;
    }
    await this.answer(session, chatId, payload);
    // Answer any message that arrived mid-reply (coalesced to the latest).
    const next = this.pending.get(chatId);
    if (next) {
      this.pending.delete(chatId);
      await this.answer(session, chatId, next);
    }
  }

  private async answer(session: string, chatId: string, inbound: NormalizedChatMessage): Promise<void> {
    const whatsapp = this.manager?.getSession(session);
    if (!whatsapp) return;
    this.inFlight.set(chatId, true);
    const agentId = this.resolveAgentIdImpl ? await this.resolveAgentIdImpl(session) : await this.boundAgentId(session);
    const recorder = this.makeRecorderImpl
      ? this.makeRecorderImpl(agentId, chatId)
      : new RuntimeRecorder({
          baseUrl: process.env.BUNWA_URL || 'http://127.0.0.1:3001',
          apiKey: process.env.BUNWA_API_KEY || process.env.BUNWA_API_KEY || '',
          agentId,
          contact: chatId,
          fetchImpl: this.fetchImpl,
          logger: this.logger,
        });
    const conversationId = await recorder.begin({ kind: 'chat', session });
    let outcome: 'answered' | 'handoff' = 'answered';
    // Inbound media becomes text the model can reason about: images through
    // the vision model, documents through local extraction, voice notes
    // through the stt role. A failed resolution degrades to a plain note,
    // never to a dropped conversation.
    let effectiveBody = inbound.body;
    let customerTurns = 1;
    if (inbound.hasMedia) {
      const attachment = await Promise.race([
        this.resolveAttachmentImpl
          ? this.resolveAttachmentImpl(session, chatId, inbound.id, inbound.body)
          : this.resolveAttachment(session, chatId, inbound.id, inbound.body),
        new Promise<null>((resolve) =>
          setTimeout(() => {
            this.logger.warn?.(
              `chat runtime: attachment resolution timed out for '${chatId}' — answering with a note`,
            );
            resolve(null);
          }, ATTACHMENT_TIMEOUT_MS),
        ),
      ]);
      if (attachment?.text?.trim()) {
        effectiveBody = `${inbound.body?.trim() ? `${inbound.body.trim()}\n` : ''}[customer sent ${attachment.kind}: ${attachment.text.trim()}]`;
      } else {
        effectiveBody = `${inbound.body?.trim() ? `${inbound.body.trim()}\n` : ''}[customer sent a ${attachment?.kind ?? 'media attachment'} that could not be read]`;
      }
    }
    if (conversationId) {
      try {
        const history = await agentService.listConversationMessages(conversationId, { limit: 100 });
        customerTurns = history.filter((message) => message.role === 'customer').length + 1;
      } catch {
        // The turn count only feeds the audio-reply policy.
      }
    }
    // The inbound turn lands before the reply so the conversation history the
    // next turn reads from is in true chronological order.
    await recorder.caller(inbound.body || effectiveBody);
    // A handoff is an intentional stop: notify the configured group, tell the
    // customer a person is joining, and do not compose an AI reply over it.
    if (await this.maybeRequestHandoff(session, chatId, inbound, agentId, whatsapp)) {
      outcome = 'handoff';
      return;
    }
    const pace = humanizeConfig();
    let typingMs = 0;
    let typingStartedAt = this.now();
    try {
      // 1. Read receipt first: the customer sees the blue ticks at once.
      await this.guarded(() => whatsapp.sendSeen({ chatId, messageId: inbound.id }), 'sendSeen');
      // 2. A human does not read and start typing in the same millisecond.
      await this.sleep(readDelayMs(pace));
      typingStartedAt = this.now();
      await this.guarded(() => whatsapp.setPresence(BUNWAPresenceStatus.TYPING, chatId), 'typing on');

      // 3. Compose while the typing indicator is on, then hold it for a
      //    length-aware time. Model latency counts toward the hold, so a slow
      //    model does not add the full pause on top.
      const reply = await this.composeReply(agentId, conversationId, chatId, { ...inbound, body: effectiveBody });
      typingMs = this.typingOverride ? this.randomTypingMs() : typingMsForReply(reply ?? '', pace);
      const elapsed = this.now() - typingStartedAt;
      if (typingMs > elapsed) await this.sleep(typingMs - elapsed);

      // 4. Stop typing, wait a beat, then send — per the spec, in that order.
      await this.guarded(() => whatsapp.setPresence(BUNWAPresenceStatus.PAUSED, chatId), 'typing off');
      if (!reply) {
        await recorder.recordEvent('model.error', { chatId, reason: 'no reply composed' });
        return;
      }
      await this.sleep(sendPauseMs(pace));
      // Delivery policy: a long reply, or a back-and-forth on an issue, goes
      // out as a voice note (Fish TTS); anything short on a fresh thread stays
      // text. A synthesis failure falls back to text — the customer is never
      // left waiting on a TTS outage.
      const asAudio =
        reply.length > AUDIO_REPLY_MIN_CHARS ||
        (customerTurns >= AUDIO_REPLY_MIN_TURNS && reply.length > 80);
      let sent: unknown = null;
      if (asAudio) {
        const audio = await (this.synthesizeSpeechImpl ? this.synthesizeSpeechImpl(reply) : synthesizeSpeech(reply));
        if (audio) {
          sent = await this.guarded(
            () => (whatsapp as any).sendVoice({ chatId, file: audio, convert: true }),
            'sendVoice',
          );
          if (sent) await recorder.recordEvent('reply.delivered', { chatId, mode: 'voice', chars: reply.length });
        }
      }
      if (!sent) {
        sent = await this.guarded(() => whatsapp.sendText({ chatId, text: reply }), 'sendText');
        if (sent && asAudio) {
          await recorder.recordEvent('reply.delivered', { chatId, mode: 'text (tts fallback)', chars: reply.length });
        }
      }
      const sentId = this.extractMessageId(sent);
      if (sentId) this.botSentIds.add(sentId);
      // Fallback for the echo arriving before the send receipt, or an engine
      // returning a serialized id: remember the exact text briefly.
      if (reply) this.botSentBodies.set(`${chatId}\u0000${reply}`, this.now() + 120_000);
      await recorder.reply(reply);
    } catch (error) {
      this.logger.warn?.(`chat runtime: pipeline failed in '${chatId}': ${error instanceof Error ? error.message : String(error)}`);
      await recorder.recordEvent('model.error', { chatId, reason: String(error) });
    } finally {
      const held = this.now() - typingStartedAt;
      this.inFlight.delete(chatId);
      this.logger.info?.(`chat runtime: replied in '${chatId}' after ${(held / 1000).toFixed(1)} s (typing hold ${(typingMs / 1000).toFixed(1)} s)`);
      await recorder.end({ outcome });
    }
  }

  /** Never let a presence/read failure break the reply itself. */
  private async guarded<T>(call: () => Promise<T>, what: string): Promise<T | null> {
    try {
      return await call();
    } catch (error) {
      this.logger.warn?.(`chat runtime: ${what} failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  /**
   * Customer-requested handoff. The group is the durable notification channel;
   * the dashboard is a view over the same agent settings. If the group is not
   * provisioned yet, try once from the runtime (the same idempotent path the
   * settings tab calls), then fall back to the normal answer rather than
   * silently swallowing a customer request.
   */
  private async maybeRequestHandoff(
    session: string,
    chatId: string,
    inbound: NormalizedChatMessage,
    agentId: string,
    whatsapp: any,
  ): Promise<boolean> {
    if (!agentId || !whatsapp || !isHandoffRequest(inbound.body)) return false;
    const agent = await agentService.getAgent(agentId).catch(() => null);
    if (!agent) return false;
    let settings = readHandoffSettings(agent);
    if (!settings.enabled || !settings.admins.length) return false;

    if (!settings.groupId) {
      if (!this.manager) return false;
      const result = await resolveHandoffGroup(this.manager, agent, settings);
      if (!result.ok || !result.groupId) {
        this.logger.warn?.(
          `chat runtime: handoff group is not ready for '${agentId}': ${result.error ?? 'unknown error'}`,
        );
        return false;
      }
      const updated = await agentService.updateAgent(agent.id, {
        settings: applyHandoffResult(agent.settings, result),
      });
      settings = readHandoffSettings(updated ?? agent);
      if (!settings.groupId) return false;
    }

    const message = formatHandoffMessage({
      agentName: agent.name,
      session,
      customer: chatId,
      reason: 'customer asked for a person',
      lastMessage: inbound.body,
    });
    try {
      await whatsapp.sendText({ chatId: settings.groupId, text: message });
    } catch (error) {
      this.logger.warn?.(
        `chat runtime: handoff group send failed in '${chatId}': ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }

    this.humanActiveUntil.set(chatId, this.now() + HUMAN_ACTIVE_HAND_BACK_MINUTES * 60_000);
    this.logger.info?.(
      `chat runtime: handoff requested in '${chatId}' — posted to '${settings.groupId}' and paused auto-replies`,
    );
    await this.guarded(
      () =>
        whatsapp.sendText({
          chatId,
          text: 'I’ve asked a human teammate to join this chat. They’ll take over here shortly.',
        }),
      'handoff acknowledgement',
    );
    await agentService
      .recordEvent({
        type: 'handoff.requested',
        agentId,
        data: { chatId, session, groupId: settings.groupId, groupName: settings.groupName },
      })
      .catch(() => null);
    return true;
  }

  private async composeReply(
    agentId: string,
    conversationId: string | null,
    chatId: string,
    inbound: NormalizedChatMessage,
  ): Promise<string | null> {
    if (!agentId) return null;
    const system = await agentService.effectivePrompt(agentId, chatId, inbound.body).catch(() => null);
    const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    let isContinuing = false;
    if (conversationId) {
      try {
        const messages = await agentService.listConversationMessages(conversationId, { limit: HISTORY_TURNS * 2 + 1 });
        for (const message of [...messages].reverse()) {
          if (history.length >= HISTORY_TURNS) break;
          if (!message.text?.trim()) continue;
          history.push({ role: message.role === 'agent' ? 'assistant' : 'user', content: message.text.slice(0, 2000) });
        }
        history.reverse();
        // Check if this is a continuing conversation (last message within 6 hours)
        if (messages.length > 0) {
          const lastMsg = messages[messages.length - 1];
          const lastTime = new Date(lastMsg.createdAt).getTime();
          const sixHoursAgo = Date.now() - 6 * 60 * 60 * 1000;
          if (lastTime > sixHoursAgo) {
            isContinuing = true;
          }
        }
      } catch {
        // History is best-effort; the current message alone still works.
      }
    }
    history.push({ role: 'user', content: inbound.body.slice(0, 4000) });

    // Build system prompt with conversation continuity instruction
    let systemPrompt = system || '';
    if (isContinuing) {
      systemPrompt += '\n\nIMPORTANT: This is a CONTINUING conversation (last message was within the last 6 hours). Do NOT greet, introduce yourself, or say "hi/hello/hey". Continue the conversation naturally. Answer directly.';
    } else {
      systemPrompt += '\n\nIMPORTANT: Do not introduce yourself or greet the customer unless this is the very first message. Answer directly and concisely.';
    }

    const settings = this.getModelSettingsImpl
      ? await this.getModelSettingsImpl().catch(() => null)
      : await agentService.getModelSettingsSecrets().catch(() => null);
    // An api key can be blank on purpose: "inherit the env var for this
    // provider" is a valid configuration, and `createChatClient` fills it in.
    // Only a missing base URL or model means there is nothing to call.
    if (!settings || !settings.model || (!settings.apiKey && !providerEnvApiKey(settings.baseUrl))) {
      this.logger.warn?.('chat runtime: no chat model configured — nothing to send');
      return null;
    }
    const messages = [
      ...(systemPrompt ? [{ role: 'system' as const, content: systemPrompt }] : []),
      ...history,
    ];
    const rawReply = await this.callChatModel(settings, messages);
    // Post-process: strip leading greetings. A reply that was ONLY a greeting is
    // still a reply — stripping it down to nothing must not turn into a silent
    // customer or a second model call.
    const reply = rawReply ? stripLeadingGreeting(rawReply) || rawReply.trim() : null;
    if (reply) return reply;
    // Fallback model when the primary fails or returns no text (same contract
    // as vision). A blank fallback key inherits the provider env var, exactly
    // like the primary — gating on the stored key alone silently disabled every
    // env-provisioned fallback. The safety-net post-processing applies here too.
    if (settings.fallbackModel && (settings.fallbackApiKey || providerEnvApiKey(settings.fallbackBaseUrl))) {
      const fallback = await this.callChatModel(
        {
          baseUrl: settings.fallbackBaseUrl,
          apiKey: settings.fallbackApiKey,
          model: settings.fallbackModel,
        },
        messages,
      );
      return fallback ? stripLeadingGreeting(fallback) : null;
    }
    return null;
  }

  /** OpenAI-compatible /chat/completions call (same pattern as the vision reader). */
  private async callChatModel(
    settings: { baseUrl: string | null; apiKey: string | null; model: string | null },
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  ): Promise<string | null> {
    if (!settings.baseUrl || (!settings.apiKey && !providerEnvApiKey(settings.baseUrl)) || !settings.model) return null;
    if (typeof this.fetchImpl !== 'function') {
      // A test (or a caller) can wipe the shared singleton's fetch between
      // requests; fail loudly in the log instead of throwing on `undefined(...)`.
      this.logger.warn?.('chat runtime: no fetch implementation configured');
      return null;
    }
    const url = `${settings.baseUrl.replace(/\/$/, '')}/chat/completions`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.apiKey || providerEnvApiKey(settings.baseUrl)}`,
          ...(settings.baseUrl?.includes('opencode.ai') ? { 'x-opencode-session': 'bunwa-chat' } : {}),
        },
        body: JSON.stringify({
          model: settings.model,
          messages,
          max_tokens: MODEL_MAX_TOKENS,
          temperature: 0.7,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        this.logger.warn?.(`chat runtime: model ${settings.model} -> HTTP ${response.status}`);
        return null;
      }
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | null }; finish_reason?: string }>;
      };
      const choice = data.choices?.[0];
      const text = choice?.message?.content?.trim();
      if (text) return text;
      this.logger.warn?.(
        `chat runtime: model ${settings.model} returned no text (finish_reason=${choice?.finish_reason ?? 'unknown'})`,
      );
      return null;
    } catch (error) {
      this.logger.warn?.(`chat runtime: model ${settings.model} call failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async boundAgentId(session: string): Promise<string> {
    const agents = await agentService.listAgents();
    for (const agent of agents) {
      const sessions = readChatSessions((agent.settings as Record<string, unknown> | undefined)?.chat);
      if (sessions.includes(session)) return agent.id;
    }
    return '';
  }

  /**
   * Production media resolver — the same recipe as the MessageReadAttachment
   * MCP tool: load the message with media downloaded, read the stored file,
   * then images/documents through the shared attachment reader and audio
   * through the stt role.
   */
  private async resolveAttachment(
    session: string,
    chatId: string,
    messageId: string,
    caption?: string,
  ): Promise<{ kind: string; text: string } | null> {
    // Per-agent attachments (agent.settings.media = { stt, vision }) override the
    // platform roles for this reader; anything unset inherits them.
    try {
      const whatsapp = await this.manager?.getWorkingSession(session);
      const message: any = await (whatsapp as any)?.getChatMessage(chatId, messageId, { downloadMedia: true });
      const media = message?.media;
      if (!media) return null;
      const storedName = media.url ? decodeURIComponent(String(media.url).split('/').pop() ?? '') : '';
      const readName = storedName || media.filename || '';
      if (!readName) return null;
      const { bytes, mimetype } = await readMediaFile(session, readName, MAX_ATTACHMENT_BYTES);
      // The stored file is named `<id>.bin`, so the extension-inferred type is
      // application/octet-stream. WhatsApp's own media.mimetype is authoritative
      // (voice notes are audio/ogg; codecs=opus) — without it every voice note
      // fell through to the document reader and was rejected as unsupported.
      const effectiveMime = (media.mimetype as string | undefined)?.trim() || mimetype;
      // One reader for every attachment type: it routes by mimetype (audio
      // through the stt role, images through vision, documents through
      // extraction). A caption travels with the image/document prompt.
      const input: AttachmentInput = { bytes, mimetype: effectiveMime, filename: media.filename || readName, caption };
      const settings = await agentService.getVisionSettings();
      const result = await readAttachment(input, { settings });
      this.logger.info?.(
        `chat runtime: attachment ${result.kind} (${effectiveMime}) resolved for '${chatId}'`,
      );
      if (result.kind === 'audio') return { kind: 'voice note', text: result.text };
      if (result.kind === 'image') return { kind: 'image', text: result.text };
      return { kind: 'document', text: result.text };
    } catch (error) {
      this.logger.warn?.(`chat runtime: attachment resolution failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  /** The engines return different send receipts; accept the common shapes. */
  private extractMessageId(sent: unknown): string | null {
    if (!sent || typeof sent !== 'object') return null;
    const record = sent as Record<string, unknown>;
    const direct = record.id ?? (record as any).to?.id ?? (record as any).key?.id;
    if (typeof direct === 'string') return direct;
    if (typeof direct === 'object' && direct && typeof (direct as Record<string, unknown>).id === 'string') {
      return (direct as Record<string, unknown>).id as string;
    }
    return null;
  }

  /** Test/admin surface: fire the pipeline for a synthetic inbound message. */
  async handleInbound(session: string, message: NormalizedChatMessage): Promise<void> {
    await this.onMessage(session, BUNWAEvents.MESSAGE, message);
  }

  /** Test/admin surface: current human-active state. */
  isHumanActive(chatId: string): boolean {
    return (this.humanActiveUntil.get(chatId) ?? 0) > this.now();
  }
}

export const chatRuntime = new ChatRuntimeService();
