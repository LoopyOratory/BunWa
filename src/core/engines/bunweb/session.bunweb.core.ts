import makeWASocket, {
  Browsers,
  Chat,
  Contact,
  decryptPollVote,
  DisconnectReason,
  downloadMediaMessage,
  extractMessageContent,
  fetchLatestWaWebVersion,
  generateMessageIDV2,
  generateWAMessageFromContent,
  getAggregateVotesInPollMessage,
  getContentType,
  getKeyAuthor,
  isPnUser,
  isRealMessage,
  isLidUser,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  MiscMessageGenerationOptions,
  normalizeMessageContent,
  PresenceData,
  proto,
  SocketConfig,
  WABrowserDescription,
  WAMessageContent,
  WAMessageKey,
  WAMessageUpdate,
  areJidsSameUser,
  jidDecode,
  updateMessageWithReceipt,
  updateMessageWithReaction,
  USyncQuery,
  USyncUser,
} from '@whiskeysockets/baileys';
import type { BinaryNode, CacheStore } from '@whiskeysockets/baileys';
import { WACallEvent } from '@whiskeysockets/baileys/lib/Types/Call';
import { BaileysEventMap } from '@whiskeysockets/baileys/lib/Types/Events';
import { GroupMetadata } from '@whiskeysockets/baileys/lib/Types/GroupMetadata';
import {
  Label as BUNWEBLabel,
  LabelActionBody,
} from '@whiskeysockets/baileys/lib/Types/Label';
import {
  ChatLabelAssociation,
  LabelAssociationType,
} from '@whiskeysockets/baileys/lib/Types/LabelAssociation';
import { MessageUserReceiptUpdate } from '@whiskeysockets/baileys/lib/Types/Message';
import { ILogger } from '@whiskeysockets/baileys/lib/Utils/logger';
import { UnprocessableEntityException } from "../../exceptions";
import {
  getChannelInviteLink,
  getPublicUrlFromDirectPath,
  WhatsappSession,
} from '../../session/session.abc';
import {
  ToGroupInfo,
  ToGroupParticipant,
  ToGroupV2JoinEvent,
  ToGroupV2LeaveEvent,
  ToGroupV2Participants,
  ToGroupV2UpdateEvent,
} from './groups.bunweb';
import { randomId, sendButtonMessage, buildButtonBinaryNodes, wrapInteractiveMessage } from './bunweb.buttons';
import {
  createNewsletter,
  fetchSubscribedNewsletters,
  BUNWEBNewsletterMetadata,
  searchNewsletterDirectoryByText,
  searchNewsletterDirectoryByView,
  toNewsletterMetadata,
} from './bunweb.newsletter';
import { BunwebAuthFactoryCore } from './BunwebAuthFactoryCore';
import { BunwebInMemoryStore } from './store/BunwebInMemoryStore';
import {
  AvailableInPlusVersion,
  BadRequestException,
  NotFoundException,
  NotImplementedByEngineError,
  PairingRateLimitedException,
} from '../../exceptions';
import { toVcardV3 } from '../../vcard';
import { createAgentProxy } from '../../helpers.proxy';
import {
  UNSUPPORTED_FILE_INPUT,
  isBase64,
  isHttpUrl,
  parseDataUrl,
} from '../../media/media-input';
import type { Agent } from 'https';
import { IMediaEngineProcessor } from '../../media/IMediaEngineProcessor';
import { LottieMediaProcessorWrapper } from '../../media/LottieMediaProcessorWrapper';
import { materializeAudioBytes, isOggOpus, getAudioDurationSeconds } from '../../media/audio';
import { QR } from '../../QR';
import { AckToStatus, StatusToAck } from '../../utils/acks';
import { pairs } from '../../../utils/pairs';
import { parseMessageIdSerialized } from '../../utils/ids';
import { normalizePoll } from '../../utils/poll';
import {
  buildCustomLinkPreview,
  buildLinkPreview,
  type BuildLinkPreviewOptions,
  type CustomPreviewInput,
  type LinkPreviewInfo,
} from '../../utils/link-preview';
import { isJidNewsletter, normalizeJid, participantId, toCusFormat, toJID, JidFilter, jidsFromKey, isJidBroadcast } from '../../utils/jids';
import { DistinctAck, DistinctMessages } from '../../utils/reactive';
import { flipObject, splitAt } from '../../../helpers';
import { PairingCodeResponse } from '../../../structures/auth.dto';
import { CallData } from '../../../structures/calls.dto';
import {
  Channel,
  ChannelListResult,
  ChannelMessage,
  ChannelRole,
  ChannelSearchByText,
  ChannelSearchByView,
  CreateChannelRequest,
  ListChannelsQuery,
  PreviewChannelMessages,
} from '../../../structures/channels.dto';
import {
  ChatSummary,
  GetChatMessageQuery,
  GetChatMessagesFilter,
  GetChatMessagesQuery,
  GetChatsOverviewParams,
  GetChatsParams,
  OverviewFilter,
  PinDuration,
  ReadChatMessagesQuery,
  ReadChatMessagesResponse,
} from '../../../structures/chats.dto';
import { SendButtonsRequest } from '../../../structures/chatting.buttons.dto';
import {
  ChatRequest,
  CheckNumberStatusQuery,
  EditMessageRequest,
  MessageButtonReply,
  MessageContactVcardRequest,
  MessageDestination,
  MessageFileRequest,
  MessageForwardRequest,
  MessageImageRequest,
  MessageLinkCustomPreviewRequest,
  MessageLinkPreviewRequest,
  MessageLocationRequest,
  MessagePollRequest,
  MessagePollVoteRequest,
  MessageReactionRequest,
  MessageReplyRequest,
  MessageStarRequest,
  MessageTextRequest,
  MessageVideoRequest,
  MessageVoiceRequest,
  SendSeenRequest,
  WANumberExistResult,
} from '../../../structures/chatting.dto';
import { SendListRequest } from '../../../structures/chatting.list.dto';
import { EventMessageRequest } from '../../../structures/events.dto';
import {
  ContactQuery,
  ContactRequest,
  ContactUpdateBody,
} from '../../../structures/contacts.dto';
import {
  ACK_UNKNOWN,
  SECOND,
  BUNWAEngine,
  BUNWAEvents,
  BUNWAPresenceStatus,
  BUNWASessionStatus,
  WAMessageAck,
} from '../../../structures/enums.dto';
import { BinaryFile, RemoteFile } from '../../../structures/files.dto';
import {
  CreateGroupRequest,
  GroupInfo,
  GroupParticipant,
  ParticipantsRequest,
  SettingsSecurityChangeInfo,
} from '../../../structures/groups.dto';
import {
  Label,
  LabelChatAssociation,
  LabelDTO,
  LabelID,
} from '../../../structures/labels.dto';
import { LidToPhoneNumber } from '../../../structures/lids.dto';
import { WAMedia } from '../../../structures/media.dto';
import { ReplyToMessage } from '../../../structures/message.dto';
import { PaginationParams } from '../../../structures/pagination.dto';
import {
  BUNWAChatPresences,
  BUNWAPresenceData,
} from '../../../structures/presence.dto';
import {
  WAMessage,
  WAMessageInteractiveReply,
  WAMessageOrder,
  WAMessageProduct,
  WAMessageReaction,
} from '../../../structures/responses.dto';
import { MeInfo } from '../../../structures/sessions.dto';
import {
  BROADCAST_ID,
  DeleteStatusRequest,
  ImageStatus,
  StatusRequest,
  TextStatus,
  VideoStatus,
  VoiceStatus,
} from '../../../structures/status.dto';
import {
  EnginePayload,
  PollVote,
  PollVotePayload,
  WAMessageAckBody,
  WAMessageEditedBody,
  WAMessageRevokedBody,
} from '../../../structures/webhooks.dto';
import { readdir, unlink } from 'fs/promises';
import { join } from 'path';
import {
  HistorySyncTracker,
  emptyHistorySyncStatus,
  type HistorySyncStatus,
} from './store/HistorySyncTracker';
import { LocalStore } from '../../storage/LocalStore';
import { LoggerBuilder } from '../../../utils/logging';
import { sleep, waitUntil } from '../../../utils/promiseTimeout';
import { exclude } from '../../../utils/reactive/ops/exclude';
import { SingleDelayedJobRunner } from '../../../utils/SingleDelayedJobRunner';
import { SinglePeriodicJobRunner } from '../../../utils/SinglePeriodicJobRunner';
import { StatusTracker } from '../../../utils/StatusTracker';
import { DefaultMap } from '../../../utils/DefaultMap';

import { TtlCache } from '../../../utils/ttl-cache';
import {
  filter,
  fromEvent,
  groupBy,
  identity,
  merge,
  mergeAll,
  mergeMap,
  Observable,
  partition,
  share,
  tap,
  Subject,
} from 'rxjs';
import { debounceTime, map } from 'rxjs/operators';

import { IBunwebStore } from './store/IBunwebStore';
import { BunwebPersistentStore } from './store/BunwebPersistentStore';
import { BunwebStorageFactoryCore } from './store/BunwebStorageFactoryCore';
import { ensureNumber, extractMediaContent } from './utils';
import { Agents } from './types';
import {
  IsEditedMessage,
  IsHistorySyncNotification,
  IsSecretEncryptedMessageEdit,
} from '../../../utils/pwa';
import {
  decryptSecretEncryptedMessageEditProto,
  getOrigSenderJidForMsgSecret,
  jidToNonAD,
} from '../../utils/secretEncryptedMessageEdit';
import { extractWALocation } from '../waproto/location';
import { extractVCards } from '../waproto/vcards';
import { Activity } from '../../session/activity';
import {
  BUNWA_CLIENT_BROWSER_NAME,
  BUNWA_CLIENT_DEVICE_NAME,
} from '../../env';
import { StatusStringToStatus } from '../../utils/acks';
import { hexFromLabelColor, labelColorFromHex } from './label-colors';
import promiseRetry from 'promise-retry';
import { container } from 'tsyringe';
import {
  isUsernameAddress,
  isValidWhatsAppUsername,
  usernameHandle,
} from '../../../common/security/wa-id';

export const BaileysEvents = {
  CONNECTION_UPDATE: 'connection.update',
  CREDS_UPDATE: 'creds.update',
  MESSAGES_UPDATE: 'messages.update',
  MESSAGES_UPSERT: 'messages.upsert',
  MESSAGE_RECEIPT_UPDATE: 'message-receipt.update',
  GROUPS_UPSERT: 'groups.upsert',
  PRESENCE_UPDATE: 'presence.update',
};

/**
 * Baileys ships a bundled WhatsApp Web version that ages quickly, and WhatsApp
 * is stricter with companions that present a stale one. Resolve the current
 * version once per process; a slow or failed lookup must never delay a session,
 * so races a 5s timeout and falls back to the client default.
 */
let waWebVersionPromise: Promise<[number, number, number] | null> | undefined;
function resolveWaWebVersion(): Promise<[number, number, number] | null> {
  if (!waWebVersionPromise) {
    waWebVersionPromise = Promise.race([
      fetchLatestWaWebVersion().then(({ version }) =>
        Array.isArray(version) && version.length === 3
          ? (version as [number, number, number])
          : null,
      ),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5_000)),
    ]).catch(() => null);
  }
  return waWebVersionPromise;
}

const PresenceStatuses = {
  unavailable: BUNWAPresenceStatus.OFFLINE,
  available: BUNWAPresenceStatus.ONLINE,
  composing: BUNWAPresenceStatus.TYPING,
  recording: BUNWAPresenceStatus.RECORDING,
  paused: BUNWAPresenceStatus.PAUSED,
};
const ToEnginePresenceStatus = flipObject(PresenceStatuses);

/** A username handle WhatsApp resolved to a privacy id (LID). */
interface ResolvedUsername {
  status: 'resolved';
  username: string;
  lid: string;
  usernameState: string | null;
}

/**
 * The three outcomes of a username lookup. There is deliberately no boolean
 * here: a failed or empty lookup is not a negative answer, so it cannot be
 * collapsed into "not registered".
 */
type UsernameLookupResult =
  | ResolvedUsername
  | { status: 'not_resolvable'; username: string }
  | { status: 'could_not_check'; username: string; reason: string };

/** Reads a child node by tag from a BinaryNode whose content is a node list. */
function childBinaryNode(node: BinaryNode | undefined, tag: string): BinaryNode | undefined {
  if (!Array.isArray(node?.content)) {
    return undefined;
  }
  return (node.content as BinaryNode[]).find((child) => child?.tag === tag);
}

/** Decodes node text, which the binary decoder may hand over as bytes or a string. */
function binaryNodeText(node: BinaryNode | undefined): string | null {
  const content = node?.content;
  if (typeof content === 'string') {
    return content;
  }
  if (content instanceof Uint8Array) {
    return Buffer.from(content).toString('utf8');
  }
  return null;
}

/**
 * Builds the USync IQ for one username handle. This is the shape Baileys sends
 * from executeUSyncQuery, assembled from the public USyncQuery parts so the
 * wire format stays owned by the library. It is sent directly because the
 * parsed helper Baileys exposes drops the user node of a handle WhatsApp does
 * not resolve, and only that node separates "not registered" from "no answer".
 */
function buildUsernameUsyncIq(query: USyncQuery): BinaryNode {
  const userNodes: BinaryNode[] = query.users.map((user) => {
    const attrs: { [key: string]: string } = {};
    if (!user.phone && user.id) {
      attrs.jid = user.id;
    }
    return {
      tag: 'user',
      attrs,
      content: query.protocols
        .map((protocol) => protocol.getUserElement(user))
        .filter((element): element is BinaryNode => element !== null),
    };
  });
  return {
    tag: 'iq',
    attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'usync' },
    content: [
      {
        tag: 'usync',
        attrs: {
          context: query.context,
          mode: query.mode,
          sid: generateMessageIDV2(),
          last: 'true',
          index: '0',
        },
        content: [
          {
            tag: 'query',
            attrs: {},
            content: query.protocols.map((protocol) => protocol.getQueryElement()),
          },
          { tag: 'list', attrs: {}, content: userNodes },
        ],
      },
    ],
  };
}

/**
 * Parses the raw USync answer for a username handle. WhatsApp answers with one
 * user node: a resolved handle carries jid="<lid>@lid", contact type="in" and a
 * username node with its state; an unregistered handle carries no jid and
 * contact type="out". Anything else is no usable answer, not an absence.
 */
function parseUsernameUsyncAnswer(
  answer: BinaryNode | undefined,
  handle: string,
): UsernameLookupResult {
  if (answer?.attrs?.type !== 'result') {
    return {
      status: 'could_not_check',
      username: handle,
      reason: 'WhatsApp did not return a result for the username lookup.',
    };
  }
  const usync = childBinaryNode(answer, 'usync');
  const list = childBinaryNode(usync, 'list');
  const users = Array.isArray(list?.content)
    ? (list.content as BinaryNode[]).filter((node) => node?.tag === 'user')
    : [];
  if (users.length === 0) {
    return {
      status: 'could_not_check',
      username: handle,
      reason: 'WhatsApp returned an empty answer for the username lookup.',
    };
  }
  const user = users[0];
  const contact = childBinaryNode(user, 'contact');
  const contactType = contact?.attrs?.type ?? null;
  const jid = typeof user.attrs?.jid === 'string' && user.attrs.jid ? user.attrs.jid : null;
  if (contactType === 'in' && jid) {
    const usernameNode = childBinaryNode(user, 'username');
    return {
      status: 'resolved',
      username: contact?.attrs?.username || binaryNodeText(usernameNode) || handle,
      lid: normalizeJid(jid),
      usernameState: usernameNode?.attrs?.state ?? null,
    };
  }
  if (contactType === 'out') {
    return { status: 'not_resolvable', username: handle };
  }
  return {
    status: 'could_not_check',
    username: handle,
    reason: 'WhatsApp answered without an address for the username lookup.',
  };
}

/**
 * Bound for one profile picture lookup. The server answers a resolvable id in
 * about a second; for an id it will not answer it never responds at all, and
 * Baileys would wait for the full query timeout (30 s) and log
 * "timed out waiting for message".
 */
const PROFILE_PICTURE_LOOKUP_TIMEOUT_MS = 5_000;

/**
 * How long one unresolved profile picture lookup is remembered. The dashboard
 * asks for one picture per contact, so without a negative cache every page
 * load pays the lookup timeout again for the same unresolvable id.
 */
const PROFILE_PICTURE_MISS_TTL_SECONDS = 10 * 60;

/** True when a profile picture lookup cannot produce a picture. */
function isProfilePictureLookupMiss(error: any): boolean {
  if (!error) {
    return false;
  }
  // Baileys query() rejects with Boom "Timed Out" (statusCode 408) when the
  // server never answers. item-not-found and not-authorized are WhatsApp's
  // answers for "no picture" and "privacy hides it".
  const statusCode = error.output?.statusCode ?? error.statusCode;
  return (
    statusCode === 408 ||
    error.message === 'Timed Out' ||
    error.message === 'item-not-found' ||
    error.message === 'not-authorized'
  );
}

export class WhatsappSessionBunWebCore extends WhatsappSession {
  private START_ATTEMPT_DELAY_SECONDS = 2;
  private AUTO_RESTART_AFTER_SECONDS = 28 * 60;

  engine = BUNWAEngine.BUNWEB;
  authFactory = new BunwebAuthFactoryCore();
  storageFactory = new BunwebStorageFactoryCore();
  private startDelayedJob: SingleDelayedJobRunner;
  private shouldRestart: boolean;

  private autoRestartJob: SinglePeriodicJobRunner;
  private msgRetryCounterCache: TtlCache<number>;
  private placeholderResendCache: TtlCache<unknown>;
  /**
   * Negative cache for profile picture lookups the server will not answer.
   * Lives on the session so it survives across requests; the TTL keeps a
   * dashboard page fast without hiding a picture that appears later for long.
   */
  private profilePictureMisses?: TtlCache<boolean>;
  protected engineLogger: ILogger;

  private authBUNWEBStore: any;

  sock!: ReturnType<typeof makeWASocket>;
  store!: IBunwebStore;
  private qr: QR;

  private statusTracker = new StatusTracker();
  private historySync: HistorySyncTracker | null = null;
  private readonly historySync$ = new Subject<HistorySyncStatus>();

  public constructor(config: any) {
    super(config);
    this.shouldRestart = true;

    this.qr = new QR();
    this.events2.get(BUNWAEvents.SESSION_SYNC).switch(this.historySync$.asObservable());
    // external map to store retry counts of messages when decryption/encryption fails
    // keep this out of the socket itself, to prevent a message decryption/encryption loop across socket restarts
    this.msgRetryCounterCache = new TtlCache({
      stdTtl: 60 * 60, // 1 hour
      useClones: false,
    });
    this.placeholderResendCache = new TtlCache({
      stdTtl: 60 * 60, // 1 hour
      useClones: false,
    });

    this.engineLogger = this.loggerBuilder.child({
      name: 'BUNWEBEngine',
    }) as unknown as ILogger;

    // Restart job if session failed
    this.startDelayedJob = new SingleDelayedJobRunner(
      'start-engine',
      this.START_ATTEMPT_DELAY_SECONDS * SECOND,
      this.logger,
    );

    // Enable auto-restart
    const shiftSeconds = Math.floor(Math.random() * 30);
    const delay = this.AUTO_RESTART_AFTER_SECONDS + shiftSeconds;
    this.autoRestartJob = new SinglePeriodicJobRunner(
      'auto-restart',
      delay * SECOND,
      this.logger,
    );
    this.authBUNWEBStore = null;
  }

  protected set status(value: BUNWASessionStatus) {
    this.statusTracker.track(value);
    super.status = value;
  }

  public get status() {
    return super.status;
  }

  async start() {
    this.status = BUNWASessionStatus.STARTING;
    this.buildClient().catch((err) => {
      this.logger.error('Failed to start the client');
      this.logger.error(err, err.stack);
      this.status = BUNWASessionStatus.FAILED;
      this.restartClient();
    });
  }

  async unpair() {
    this.unpairing = true;
    this.shouldRestart = false;
    await this.sock?.logout();
  }

  getSocketConfig(agents: Agents | undefined, state: any): Partial<SocketConfig> {
    // Detect browser — default to macOS Safari
    let browser = Browsers.macOS('Safari');
    let deviceName =
      this.sessionConfig?.client?.deviceName ?? BUNWA_CLIENT_DEVICE_NAME;
    let browserName =
      this.sessionConfig?.client?.browserName ?? BUNWA_CLIENT_BROWSER_NAME;
    if (browserName && !deviceName) {
      browser = Browsers.appropriate(browserName);
    } else if (!browserName && deviceName) {
      browser = [deviceName, 'Chrome', '22.04.4'];
    } else if (browserName && deviceName) {
      switch (deviceName) {
        case 'Mac OS':
        case 'MacOS':
        case 'macos':
          browser = Browsers.macOS(browserName);
          break;
        case 'ubuntu':
        case 'Ubuntu':
          browser = Browsers.ubuntu(browserName);
          break;
        case 'windows':
        case 'Windows':
          browser = Browsers.windows(browserName);
          break;
        default:
          browser = [deviceName, browserName, '22.04.4'];
      }
    }

    const fullSyncEnabled = this.sessionConfig?.bunweb?.store?.fullSync ?? true;
    let markOnlineOnConnect = this.sessionConfig?.bunweb?.markOnline;
    if (markOnlineOnConnect == undefined) {
      markOnlineOnConnect = true;
    }
    // A human needs time to reach the "Enter code" screen and type. Baileys
    // keeps the first QR for 60s and later ones for 20s, then closes the
    // socket — which invalidates any pairing code that was already issued.
    // Give the whole flow a realistic window instead.
    const pairingTimeoutMs = Math.min(
      900_000,
      Math.max(60_000, Number(process.env.BUNWA_PAIRING_TIMEOUT_MS) || 300_000),
    );
    return {
      agent: agents?.socket,
      // Baileys media upload uses Node https.request in Node runtime.
      fetchAgent: agents?.fetch as Agent,
      auth: state,
      printQRInTerminal: false,
      qrTimeout: pairingTimeoutMs,
      browser: browser,
      logger: this.engineLogger,
      mobile: false,
      defaultQueryTimeoutMs: 30_000,
      keepAliveIntervalMs: 30_000,
      getMessage: (key) => this.getMessage(key),
      syncFullHistory: fullSyncEnabled,
      // Baileys' default skips FULL history batches even with syncFullHistory
      // on; accept every history type when full sync is enabled.
      ...(fullSyncEnabled ? { shouldSyncHistoryMessage: () => true } : {}),
      // Baileys' CacheStore is a generic duck type; our TtlCache satisfies
      // get/set/del/flushAll at runtime, the generic signature needs the bridge.
      msgRetryCounterCache: this.msgRetryCounterCache as unknown as CacheStore,
      placeholderResendCache: this.placeholderResendCache as unknown as CacheStore,
      markOnlineOnConnect: markOnlineOnConnect,
    };
  }

  async makeSocket(): Promise<any> {
    if (!this.authBUNWEBStore) {
      const store = await this.authFactory.buildAuth(
        this.sessionStore,
        this.name,
      );
      /** caching makes the store faster to send/recv messages */
      store.state.keys = makeCacheableSignalKeyStore(
        store.state.keys,
        this.engineLogger,
      );
      this.authBUNWEBStore = store;
    }
    const { state, saveCreds } = this.authBUNWEBStore;
    const agents = this.makeProxyAgents();
    const waVersion = await resolveWaWebVersion();
    const socketConfig: SocketConfig = {
      ...this.getSocketConfig(agents, state),
      ...(waVersion ? { version: waVersion } : {}),
    } as SocketConfig;
    if (waVersion) {
      this.logger.info(
        `Using WhatsApp Web version ${waVersion.join('.')}`,
      );
    } else {
      this.logger.warn(
        'Could not resolve the latest WhatsApp Web version; using the client default',
      );
    }
    const sock = makeWASocket(socketConfig);
    sock.ev.on('creds.update', saveCreds);
    return sock;
  }

  protected makeProxyAgents(): Agents | undefined {
    if (!this.proxyConfig) {
      return undefined;
    }
    return createAgentProxy(this.proxyConfig);
  }

  private async ensureStore() {
    if (this.store) {
      return;
    }

    this.logger.debug(`Making a new store...`);
    const storeEnabled = this.sessionConfig?.bunweb?.store?.enabled ?? true;
    if (!storeEnabled) {
      this.logger.debug('Using BunwebInMemoryStore');
      this.store = new BunwebInMemoryStore();
      return;
    }

    this.logger.debug('Using BunwebPersistentStore');
    const storage = this.storageFactory.createStorage(
      this.sessionStore,
      this.name,
    );
    this.historySync?.dispose();
    this.historySync = new HistorySyncTracker({
      // Persisted next to the auth files on a LocalStore (logout's *.json
      // cleanup then also resets it for the next link); in memory otherwise.
      file:
        this.sessionStore instanceof LocalStore
          ? join(this.sessionStore.getSessionDirectory(this.name), 'history-sync.json')
          : null,
      onChange: (status) => this.historySync$.next(status),
    });
    await this.historySync.load();
    this.store = new BunwebPersistentStore(
      this.loggerBuilder.child({ name: BunwebPersistentStore.name }),
      storage,
      this.jids,
      (batch) => this.historySync?.record(batch),
    );
    await this.store.init();
  }

  /**
   * Close the store and drop the reference. A closed store keeps its storage
   * handle, and for Postgres that handle is a knex instance whose pool is
   * destroyed by close(); reusing it later fails every query with
   * "Unable to acquire a connection" (surfaced as a 500). Clearing the
   * reference here makes the next buildClient() rebuild the store through
   * ensureStore() instead of reusing the closed one.
   */
  private async closeStore(): Promise<void> {
    const store = this.store;
    this.store = null as any;
    await store?.close();
  }

  connectStore() {
    this.logger.debug(`Connecting store...`);
    this.logger.debug(`Binding store to socket...`);
    this.store.bind(this.sock.ev, this.sock);
  }

  resubscribeToKnownPresences() {
    for (const jid in this.store.presences) {
      this.subscribePresence(jid);
    }
  }

  async buildClient() {
    const t0 = Date.now();
    this.statusTracker.reset();
    this.shouldRestart = true;
    // @ts-ignore
    this.sock?.ev?.removeAllListeners();

    await this.ensureStore();
    this.logger.info(`[${this.name}] Store ready in ${Date.now() - t0}ms`);

    this.sock = await this.makeSocket();
    this.logger.info(`[${this.name}] Socket created in ${Date.now() - t0}ms`);

    this.fixMessages();
    this.issueMessageUpdateOnEdits();
    this.issueMessageUpdateOnPoll();
    this.issuePresenceUpdateOnMessageUpsert();
    if (this.isDebugEnabled()) {
      this.listenEngineEventsInDebugMode();
    }
    // A concurrent stop() closes and drops the store while the socket is
    // still being built. Rebuild it when it was dropped, and skip the bind
    // entirely when the session is no longer wanted, so connectStore() never
    // sees a null store.
    if (!this.shouldRestart) {
      // stop() ran while makeSocket() was in flight; that socket was created
      // after end() and would otherwise stay open forever.
      this.logger.debug(
        'Session stopped while building the client — closing the new socket',
      );
      this.sock?.end(undefined);
      return;
    }
    await this.ensureStore();
    this.connectStore();
    this.listenConnectionEvents();
    this.subscribeEngineEvents2();
    this.listenContactsUpdatePictureProfile();
    this.logger.info(`[${this.name}] buildClient complete in ${Date.now() - t0}ms`);
  }

  private enableAutoRestart() {
    this.autoRestartJob.start(async () => {
      this.logger.info('Auto-restarting the client connection...');
      if (this.sock?.ws?.isConnecting) {
        this.logger.warn('Auto-restart skipped, the client is connecting...');
        return;
      }
      this.sock?.end(undefined);
    });
  }

  protected async getMessage(
    key: WAMessageKey,
  ): Promise<WAMessageContent | undefined> {
    if (!this.store || !key.id) {
      return proto.Message.create({});
    }
    const msg = await this.store.loadMessage(key.remoteJid ?? '', key.id);
    return msg?.message || undefined;
  }

  protected listenEngineEventsInDebugMode() {
    this.sock.ev.process((events) => {
      this.logger.debug({ events: events }, `BUNWEB events`);
    });
  }

  private restartClient() {
    if (!this.shouldRestart) {
      this.logger.debug(
        'Should not restart the client, ignoring restart request',
      );
      return;
    }

    this.startDelayedJob.schedule(async () => {
      if (!this.shouldRestart) {
        this.logger.warn(
          'Should not restart the client, ignoring restart request',
        );
        return;
      }
      await this.end();
      await this.start();
    });
  }

  protected listenConnectionEvents() {
    const startTime = Date.now();
    this.logger.debug(`Start listening ${BaileysEvents.CONNECTION_UPDATE}...`);
    this.sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr, isNewLogin } = update;
      if (connection === 'open') {
        this.logger.info(`[${this.name}] WhatsApp connection OPEN in ${Date.now() - startTime}ms`);
      }
      if (connection === 'open') {
        this.qr.save('');
        this.status = BUNWASessionStatus.WORKING;
        // A brand-new login may need one reconnect to pick up full session
        // state — but the session is WORKING first. Previously `isNewLogin`
        // short-circuited this branch, so a fresh pairing reported STARTING
        // (and skipped the QR clear) until the restart finished.
        if (isNewLogin) {
          this.restartClient();
        }
        return;
      }
      if (connection === 'close') {
        this.logger.info(`[${this.name}] Connection closed after ${Date.now() - startTime}ms`);
        this.qr.save('');
        const error = lastDisconnect?.error as any;
        const statusCode = error?.output?.statusCode;

        // Restart required from the server
        const restartRequired = statusCode === DisconnectReason.restartRequired;
        if (restartRequired) {
          this.restartClient();
          return;
        }

        // Stuck in STARTING status
        if (this.statusTracker.isStuckInStarting()) {
          this.logger.error(
            'Session stuck in STARTING status, force stopping the session.',
          );
          await this.failed();
          return;
        }

        // Do not reconnect if the QR code has not been scanned yet
        if (this.status == BUNWASessionStatus.SCAN_QR_CODE) {
          this.logger.warn(
            'QR code has not been scanned yet, force stopping the session.',
          );
          await this.failed();
          return;
        }

        // Reconnect if not logged out
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
        if (shouldReconnect) {
          if (lastDisconnect?.error) {
            this.logger.info(
              `Connection closed due to '${lastDisconnect.error}', reconnecting...`,
            );
          }
          this.restartClient();
          return;
        }

        // 401 / logged out — clear stale auth and fall back to QR code
        this.logger.warn(
          `Connection closed due to '${lastDisconnect?.error}' (status ${statusCode}). Clearing auth state and restarting for QR code scan.`,
        );
        await this.clearAuthAndRestart();
      }

      // Save QR
      if (qr) {
        this.logger.info(`[${this.name}] QR code received in ${Date.now() - startTime}ms`);
        this.qr.save(qr);
        this.printQR(this.qr);
        this.status = BUNWASessionStatus.SCAN_QR_CODE;
      }
    });
  }

  public async getEngineInfo(): Promise<any> {
    return {
      engine: BUNWAEngine.BUNWEB,
      capabilities: {
        text: true,
        media: true,
        voiceNotes: true,
        buttons: true,
        lists: true,
        polls: true,
        pollVotes: false,
        groups: true,
        channels: true,
        labels: true,
        status: true,
        presence: true,
        lid: true,
        calls: false,
        mediaStorage: true,
      },
    };
  }

  public getHistorySyncStatus(): HistorySyncStatus {
    const storeEnabled = this.sessionConfig?.bunweb?.store?.enabled ?? true;
    if (!storeEnabled) return emptyHistorySyncStatus('unsupported');
    return this.historySync?.status() ?? emptyHistorySyncStatus('idle');
  }

  async stop() {
    this.shouldRestart = false;
    this.historySync?.dispose();
    this.startDelayedJob.cancel();
    this.autoRestartJob.stop();

    const hasCreds = this.authBUNWEBStore?.state?.creds;
    if (hasCreds && this.status == BUNWASessionStatus.WORKING) {
      this.logger.info('Saving creds before stopping...');
      await this.authBUNWEBStore.saveCreds().catch((e: any) => {
        this.logger.error('Failed to save creds');
        this.logger.error(e, e.stack);
      });
      this.logger.info('Creds saved');
    }
    this.status = BUNWASessionStatus.STOPPED;
    this.stopEvents();

    this.mediaManager?.close();
    await this.end();
    await this.closeStore();
    this.authBUNWEBStore?.close().catch((err: any) => {
      this.logger.error('Failed to close BUNWEB auth store');
      this.logger.error(err, err.stack);
    });
  }

  protected async failed() {
    this.shouldRestart = false;
    this.startDelayedJob.cancel();
    this.autoRestartJob.stop();
    // The idle-completion timer would otherwise keep firing after the socket
    // is gone and emit `session.sync` for a dead engine.
    this.historySync?.dispose();

    // We'll restart the client if it's in the process of unpairing
    this.status = BUNWASessionStatus.FAILED;

    if (this.unpairing) {
      // Wait for unpairing to complete before ending the socket
      await sleep(1_000);
    }

    await this.end();
    await this.closeStore();
  }

  private async clearAuthAndRestart() {
    // If user intentionally unpaired, don't restart
    if (this.unpairing) {
      this.logger.info('Intentional logout, not restarting.');
      await this.failed();
      return;
    }

    this.logger.info('Clearing stale auth state...');
    this.shouldRestart = false;
    this.startDelayedJob.cancel();
    this.autoRestartJob.stop();
    this.historySync?.dispose();

    await this.end();
    await this.closeStore();

    // Delete auth files (creds.json, pre-keys, etc.) from the session directory
    try {
      if (this.sessionStore instanceof LocalStore) {
        const authFolder = this.sessionStore.getSessionDirectory(this.name);
        const files = await readdir(authFolder);
        for (const file of files) {
          if (file.endsWith('.json')) {
            await unlink(join(authFolder, file)).catch(() => {});
          }
        }
        this.logger.info(`Cleared ${files.length} auth files from ${authFolder}`);
      } else {
        this.logger.warn('Session store is not LocalStore, cannot clear auth files');
      }
    } catch (err: any) {
      this.logger.warn({ err }, 'Failed to clear auth files, continuing anyway');
    }

    // Reset auth store so makeSocket() builds fresh state
    this.authBUNWEBStore = null;

    // Restart — will generate new QR code since creds are gone
    this.status = BUNWASessionStatus.STARTING;
    this.shouldRestart = true;
    this.buildClient().catch((err) => {
      this.logger.error('Failed to restart client after auth clear');
      this.logger.error(err, err.stack);
      this.status = BUNWASessionStatus.FAILED;
    });
  }

  private fixMessages() {
    this.sock.ev.on('messages.upsert', ({ messages }) => {
      for (const message of messages) {
        // If no status - set it to WAMessageAck.DEVICE
        message.status = message.status ?? AckToStatus(WAMessageAck.DEVICE);

        // Fix fromMe in @lid addressed groups
        // https://github.com/devlikeapro/waha/issues/1350
        if (message.key.participant === this.getSessionMeInfo()?.lid) {
          message.key.fromMe = true;
        }
      }
    });
  }

  private issueMessageUpdateOnEdits() {
    // Remove it after it's been merged
    // https://github.com/WhiskeySockets/Baileys/pull/855/
    this.sock.ev.on('messages.upsert', ({ messages }) => {
      for (const message of messages) {
        if (IsEditedMessage(message.message)) {
          const content = normalizeMessageContent(message.message);
          const protocolMsg = content?.protocolMessage;
          if (!protocolMsg?.key) return;
          this.sock?.ev.emit('messages.update', [
            {
              key: {
                ...message.key,
                id: protocolMsg.key.id,
              },
              update: { message: protocolMsg.editedMessage },
            },
          ]);
        }
      }
    });
  }

  private issueMessageUpdateOnPoll() {
    // Fix for https://github.com/devlikeapro/waha/issues/960
    this.sock.ev.on('messages.upsert', async ({ messages }) => {
      const me = this.getSessionMeInfo();
      if (!me) {
        this.logger.warn(
          'Cannot issue poll updates, session "me" info not found',
        );
        return;
      }

      for (const message of messages) {
        const content = normalizeMessageContent(message.message);
        if (!content?.pollUpdateMessage) {
          continue;
        }
        const creationMsgKey = content.pollUpdateMessage.pollCreationMessageKey;
        // we need to fetch the poll creation message to get the poll enc key
        const pkey = { ...creationMsgKey };
        pkey.remoteJid = null; // try to find message creation by id only
        const pollMsg = await this.getMessage(pkey);
        if (!pollMsg) {
          this.logger.warn(
            { creationMsgKey },
            'poll creation message not found, cannot decrypt update',
          );
          continue;
        }

        // Because of new @lid system it's hard to detect exactly how
        // the vote has been encrypted, so we'll iterator over all possible
        // not null combinations
        const key = message.key;
        const myIds = [jidNormalizedUser(me.id), jidNormalizedUser(me.lid)];
        const participantIds = [
          jidNormalizedUser(key?.participantAlt),
          jidNormalizedUser(key?.remoteJidAlt),
          jidNormalizedUser(key?.participant ?? undefined),
          jidNormalizedUser(key?.remoteJid ?? undefined),
        ];
        // creationMsgKey is guaranteed non-null here: pkey (spread from it)
        // is how pollMsg above was found, so !pollMsg would have continued.
        let creators: string[] = creationMsgKey!.fromMe
          ? [...myIds, ...participantIds]
          : [...participantIds, ...myIds];
        let votes: string[] = key.fromMe
          ? [...myIds, ...participantIds]
          : [...participantIds, ...myIds];
        creators = [...new Set(creators.filter(Boolean))];
        votes = [...new Set(votes.filter(Boolean))];
        let found = false;
        for (const [pollCreatorJid, voterJid] of pairs(creators, votes)) {
          try {
            const pollEncKey = pollMsg.messageContextInfo?.messageSecret;
            const voteMsg = decryptPollVote(
              content.pollUpdateMessage.vote!,
              {
                pollCreatorJid: pollCreatorJid,
                pollMsgId: creationMsgKey!.id!,
                pollEncKey: pollEncKey!,
                voterJid: voterJid,
              },
            );
            this.sock.ev.emit('messages.update', [
              {
                key: creationMsgKey!,
                update: {
                  pollUpdates: [
                    {
                      pollUpdateMessageKey: message.key,
                      vote: voteMsg,
                      senderTimestampMs: (
                        content.pollUpdateMessage.senderTimestampMs as Long
                      ).toNumber(),
                    },
                  ],
                },
              },
            ]);
            found = true;
            break;
          } catch (err: any) {
            this.logger.trace(
              {
                err: err.message,
                key: key,
                creationsMsgKey: creationMsgKey,
                pollCreatorJid: pollCreatorJid,
                voterJid: voterJid,
              },
              'failed to decrypt poll vote using creator and voter',
            );
          }
        }
        if (!found) {
          this.logger.warn(
            {
              key: key,
              creationsMsgKey: creationMsgKey,
              creators: creators,
              voters: votes,
            },
            'failed to decrypt poll vote with any combination of creator/voter',
          );
        }
      }
    });
  }

  private issuePresenceUpdateOnMessageUpsert() {
    //
    // Fix for "typing" after sending a message
    // https://github.com/devlikeapro/waha/issues/379
    //
    this.sock.ev.on('messages.upsert', ({ messages }) => {
      const meId = this.sock?.authState?.creds?.me?.id;
      for (const message of messages) {
        if (!isRealMessage(message)) {
          continue;
        }
        if (message.key.fromMe) {
          continue;
        }
        const jid = message.key.remoteJid;
        if (!jid) {
          continue;
        }
        const participant = message.key.participant || jid;
        const jidPresences = this.store?.presences?.[jid];
        const participantPresence = jidPresences?.[participant];
        if (participantPresence?.lastKnownPresence === 'composing') {
          this.logger.debug(
            `Fixing presence for '${participant}' in '${jid} since it's typing`,
          );
          const presence: PresenceData = { lastKnownPresence: 'available' };
          this.sock?.ev?.emit('presence.update', {
            id: jid,
            presences: { [participant]: presence },
          });
        }
      }
    });
  }

  private async end() {
    this.cleanupPresenceTimeout();
    this.presence = BUNWAPresenceStatus.OFFLINE;
    this.autoRestartJob.stop();
    // @ts-ignore
    this.sock?.ev?.removeAllListeners();
    this.sock?.ws?.removeAllListeners();
    // wait until connection is not connecting to avoid error:
    // "WebSocket was closed before the connection was established"
    await waitUntil(async () => !this.sock?.ws?.isConnecting, 500, 3_000);
    this.sock?.end(undefined);
  }

  getSessionMeInfo(): MeInfo | null {
    const me = this.sock?.authState?.creds?.me;
    if (!me) {
      return null;
    }
    const meId = jidNormalizedUser(me.id);
    return {
      id: toCusFormat(meId),
      pushName: me.name,
      lid: jidNormalizedUser(me.lid),
    };
  }

  /**
   * START - Methods for API
   */

  /**
   * Auth methods
   */
  public getQR(): QR {
    return this.qr;
  }

  public async requestCode(
    phoneNumber: string,
    method: string,
    params?: any,
  ): Promise<PairingCodeResponse> {
    if (method) {
      const err = `BUNWEB engine doesn't support any 'method', remove it and try again`;
      throw new UnprocessableEntityException(err);
    }

    if (this.status == BUNWASessionStatus.STARTING) {
      this.logger.debug('Waiting for connection update...');
      await this.sock.waitForConnectionUpdate(async (update) => !!update.qr);
    }

    if (this.status != BUNWASessionStatus.SCAN_QR_CODE) {
      const err = `Can request code only in SCAN_QR_CODE status. The current status is ${this.status}`;
      throw new UnprocessableEntityException(err);
    }

    this.logger.info(`Requesting pairing code for '${phoneNumber}'...`);
    let code: string;
    try {
      code = await this.sock.requestPairingCode(phoneNumber);
    } catch (error: any) {
      // Baileys forwards the server's IQ error. `rate-overlimit` is WhatsApp
      // throttling pairing for this number/IP — retrying immediately only
      // extends the block, so answer 429 instead of a generic 500.
      const statusCode =
        error?.output?.statusCode ?? error?.data?.statusCode ?? error?.statusCode;
      const reason = String(
        error?.data?.text ?? error?.output?.payload?.text ?? error?.message ?? '',
      );
      if (statusCode === 429 || /rate[-_ ]?overlimit/i.test(reason)) {
        throw new PairingRateLimitedException(10 * 60_000);
      }
      throw error;
    }
    // show it as ABCD-ABCD
    const parts = splitAt(code, 4);
    const codeRepr = parts.join('-');
    this.logger.info(`Your code: ${codeRepr}`);
    return { code: codeRepr, codeRaw: code, phoneNumber };
  }

  async getScreenshot(): Promise<Buffer> {
    if (this.status === BUNWASessionStatus.STARTING) {
      throw new UnprocessableEntityException(
        `The session is starting, please try again after few seconds`,
      );
    } else if (this.status === BUNWASessionStatus.SCAN_QR_CODE) {
      return this.qr.get();
    } else if (this.status === BUNWASessionStatus.WORKING) {
      throw new UnprocessableEntityException(
        `Can not get screenshot for non chrome based engine.`,
      );
    } else {
      throw new UnprocessableEntityException(`Unknown status - ${this.status}`);
    }
  }

  /**
   * Profile methods
   */
  @Activity()
  public async setProfileName(name: string): Promise<boolean> {
    await this.sock.updateProfileName(name);
    return true;
  }

  @Activity()
  public async setProfileStatus(status: string): Promise<boolean> {
    await this.sock.updateProfileStatus(status);
    return true;
  }

  protected setProfilePicture(file: BinaryFile | RemoteFile): Promise<boolean> {
    throw new AvailableInPlusVersion();
  }

  protected deleteProfilePicture(): Promise<boolean> {
    throw new AvailableInPlusVersion();
  }

  /**
   * Other methods
   */
  @Activity()
  async checkNumberStatus(
    request: CheckNumberStatusQuery,
  ): Promise<WANumberExistResult> {
    if (isUsernameAddress(request.phone)) {
      return this.checkUsernameStatus(request.phone);
    }
    return this.checkPhoneStatus(request.phone);
  }

  /**
   * Check a phone number. onWhatsApp answers with one entry per number it knows
   * and omits the numbers it does not, so an empty array is the protocol's
   * negative answer; no answer at all is reported as could_not_check instead of
   * being flattened into "not registered".
   */
  private async checkPhoneStatus(value: string): Promise<WANumberExistResult> {
    let phone = value.split('@')[0];
    phone = phone.replace(/\+/g, '');
    const results = await this.sock.onWhatsApp(phone);
    if (!results) {
      return {
        exists: null,
        isBusiness: false,
        canReceiveMessage: false,
        number: phone,
        status: 'could_not_check',
        reason: 'WhatsApp did not answer the number lookup.',
      };
    }
    const result = results[0];
    if (!result || !result.exists) {
      return {
        exists: false,
        isBusiness: false,
        canReceiveMessage: false,
        number: phone,
        status: 'not_resolvable',
        reason: 'WhatsApp answered that this number is not registered.',
      };
    }
    return {
      exists: true,
      isBusiness: false,
      canReceiveMessage: true,
      number: toCusFormat(result.jid),
      status: 'resolved',
    };
  }

  /**
   * Check a WhatsApp username handle. A username resolves to the user's LID,
   * never to a phone number: WhatsApp's answer names the privacy id and whether
   * the handle is in use, and does not disclose the number behind it. The raw
   * USync answer is used here because it distinguishes a definite "not
   * registered" answer (contact type "out") from no answer at all, which must
   * not be reported as absence.
   */
  private async checkUsernameStatus(value: string): Promise<WANumberExistResult> {
    const handle = usernameHandle(value).toLowerCase();
    if (!isValidWhatsAppUsername(handle)) {
      throw new UnprocessableEntityException(
        `'${value}' is not a valid WhatsApp username. Usernames are 3 to 35 letters, digits, periods or underscores.`,
      );
    }
    const lookup = await this.lookupUsername(handle);
    if (lookup.status === 'resolved') {
      const address = toCusFormat(lookup.lid);
      return {
        exists: true,
        isBusiness: false,
        canReceiveMessage: true,
        number: address,
        status: 'resolved',
        username: lookup.username,
        usernameState: lookup.usernameState,
        lid: address,
        pushName: await this.storedPushName(lookup.lid),
      };
    }
    if (lookup.status === 'not_resolvable') {
      return {
        exists: false,
        isBusiness: false,
        canReceiveMessage: false,
        number: `@${handle}`,
        status: 'not_resolvable',
        username: handle,
        reason: 'WhatsApp answered that this username is not registered.',
      };
    }
    return {
      exists: null,
      isBusiness: false,
      canReceiveMessage: false,
      number: `@${handle}`,
      status: 'could_not_check',
      username: handle,
      reason: lookup.reason,
    };
  }

  /** The display name stored locally for a LID, when the session knows one. */
  private async storedPushName(lid: string): Promise<string | null> {
    try {
      const store = this.store as any;
      const contact = await store?.getContactById?.(lid);
      return contact?.notify || contact?.name || null;
    } catch {
      return null;
    }
  }

  async generateNewMessageId(): Promise<string> {
    return this.generateMessageID();
  }

  @Activity()
  async rejectCall(from: string, id: string): Promise<void> {
    const jid = toJID(this.ensureSuffix(from));
    await this.sock.rejectCall(id, jid);
  }

  // ===== Anti-ban sending policy =====

  /**
   * Normalize the chat id and run the sending-policy gate (caps, reachout
   * timelock, quiet hours) before a send. Returns the normalized chat id so
   * callers keep a single normalization point. Throws
   * TooManyRequestsException when the send must not go out.
   */
  private policyGate(requestChatId: string): string {
    // Sends on a stopped/disconnected session used to reach Baileys and throw
    // a TypeError deep in the socket (`Cannot read properties of undefined
    // (reading 'sendMessage')`), which surfaced as a 500. Answer like WEBJS's
    // ensureClientReady instead: 422 naming the state.
    if (!this.sock || this.sock.ws?.isClosed === true) {
      throw new UnprocessableEntityException(
        `The BUNWEB session is not connected (status ${this.status}). Start the session and wait for WORKING.`,
      );
    }
    const chatId = toJID(this.ensureSuffix(requestChatId));
    this.getSendingPolicy()?.assertSendAllowed(this.name, chatId);
    return chatId;
  }

  /** Username lookups already resolved in this session, keyed by lowercase handle. */
  private usernameLookups = new Map<string, ResolvedUsername>();

  /**
   * Ask WhatsApp what a username handle resolves to through the USync username
   * and contact protocols. The answer is one of three states: resolved
   * (WhatsApp named a LID), not_resolvable (WhatsApp answered that the handle is
   * not registered), or could_not_check (no connected socket, the query failed,
   * or the answer carried no usable identity). A failed or empty lookup is
   * never reported as absence. Resolved lookups are cached for this session.
   */
  private async lookupUsername(handle: string): Promise<UsernameLookupResult> {
    const cached = this.usernameLookups.get(handle);
    if (cached) {
      return cached;
    }
    const sock = this.sock as any;
    if (!sock?.query) {
      return {
        status: 'could_not_check',
        username: handle,
        reason: 'The session is not connected, so the username lookup could not be sent.',
      };
    }
    const query = new USyncQuery()
      .withContext('interactive')
      .withContactProtocol()
      .withUsernameProtocol();
    query.withUser(new USyncUser().withUsername(handle));
    let answer: BinaryNode | undefined;
    try {
      answer = await sock.query(buildUsernameUsyncIq(query));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn({ error, username: handle }, 'Username lookup failed');
      return {
        status: 'could_not_check',
        username: handle,
        reason: `The username lookup failed: ${message}.`,
      };
    }
    const lookup = parseUsernameUsyncAnswer(answer, handle);
    if (lookup.status === 'resolved') {
      this.usernameLookups.set(handle, lookup);
    }
    return lookup;
  }

  /**
   * Turn a send target into the address the protocol can use. A username is
   * resolved through the protocol lookup when possible; any other value is
   * returned unchanged. When the handle is malformed or WhatsApp cannot resolve
   * it, this throws a 422 that names the problem and tells the caller a numeric
   * JID is required, rather than letting a broken JID fail deeper down. A
   * lookup that could not be completed says so; it is not reported as "not
   * registered".
   */
  public async resolveSendTarget(chatId: string): Promise<string> {
    if (!isUsernameAddress(chatId)) {
      return chatId;
    }
    const handle = usernameHandle(chatId).toLowerCase();
    if (!isValidWhatsAppUsername(handle)) {
      throw new UnprocessableEntityException(
        `'${chatId}' is not a valid WhatsApp username. Usernames are 3 to 35 letters, digits, periods or underscores.`,
      );
    }
    const lookup = await this.lookupUsername(handle);
    if (lookup.status === 'resolved') {
      return lookup.lid;
    }
    const detail = lookup.status === 'not_resolvable'
      ? `WhatsApp answered that username '@${handle}' is not registered.`
      : `WhatsApp username '@${handle}' could not be checked: ${lookup.reason}`;
    throw new UnprocessableEntityException(
      `${detail} Send to a numeric JID instead, for example 15551234567@c.us.`,
    );
  }

  /** Resolve a send target, then run the sending-policy gate on the address. */
  private async resolveAndGate(requestChatId: string): Promise<string> {
    return this.policyGate(await this.resolveSendTarget(requestChatId));
  }

  /** Record a send against the policy counters (success, or a failed cold attempt). */
  private policyRecord(chatId: string, failed: boolean): void {
    this.getSendingPolicy()?.recordSend(this.name, chatId, failed);
  }

  /**
   * Run one send under the sending-policy counters: record success or a failed
   * attempt, then rethrow. Fourteen send methods repeated this try/catch
   * inline, which made it easy for a new send to forget the counter.
   */
  private async sendWithPolicy<T>(chatId: string, send: () => Promise<T>): Promise<T> {
    try {
      const result = await send();
      this.policyRecord(chatId, false);
      return result;
    } catch (error) {
      this.policyRecord(chatId, true);
      throw error;
    }
  }

  /**
   * Security guard for edit/revoke protocol messages: the protocol key must
   * target the chat the event arrived on. A crafted protocol message naming a
   * different chat would otherwise let a message in one chat emit an edit or
   * revoke for a message in another chat.
   */
  private isSameChatProtocolEvent(message: any): boolean {
    const protocolKey =
      message?.message?.protocolMessage?.key ??
      message?.message?.secretEncryptedMessage?.targetMessageKey;
    const protocolRemoteJid = protocolKey?.remoteJid;
    if (!protocolRemoteJid || !message?.key?.remoteJid) {
      // Nothing to compare against — keep the existing behaviour
      return true;
    }
    const same =
      jidNormalizedUser(protocolRemoteJid) === jidNormalizedUser(message.key.remoteJid);
    if (!same) {
      this.logger.debug(
        { chat: message.key.remoteJid, protocolChat: protocolRemoteJid },
        'Dropped a cross-chat edit/revoke protocol message',
      );
    }
    return same;
  }

  @Activity()
  async sendText(request: MessageTextRequest) {
    const chatId = await this.resolveAndGate(request.chatId);
    return this.sendWithPolicy(chatId, async () => {
      const message: any = {
        text: request.text,
        mentions: request.mentions?.map(toJID),
        linkPreview: await this.resolveLinkPreview(request.text, request),
      };
      const options: any = await this.getMessageOptions(request);
      const result = await this.sock.sendMessage(chatId, message, options);
      return result;
    });
  }

  /**
   * The full protocol key for a message, from either ID form a caller holds:
   *  - the serialized form `{fromMe}_{chat}_{id}[_{participant}]`, which
   *    already carries everything, or
   *  - the bare WhatsApp ID every send returns as `key.id` (3EB0D63EFF9D...).
   * The bare form used to reach the protocol with no chat and no direction:
   * reactions crashed on it, and pins, deletes and edits had no chat to go to.
   * It is completed from the stored message when there is one (which also
   * gives the right LID/PN address and group participant), otherwise from the
   * chat the caller named and whether this API sent the message.
   */
  protected async resolveMessageKey(
    chatId: string | undefined,
    messageId: string,
  ): Promise<WAMessageKey> {
    if (!messageId) {
      throw new UnprocessableEntityException('messageId is required');
    }
    const parsed = parseMessageIdSerialized(messageId);
    if (parsed.remoteJid) {
      return parsed;
    }
    const id: string = parsed.id;
    const chatJid = chatId
      ? toJID(this.ensureSuffix(await this.resolveSendTarget(chatId)))
      : undefined;
    const stored = await Promise.resolve(this.store?.loadMessage(chatJid ?? '', id)).catch(
      () => undefined,
    );
    if (stored?.key?.id) {
      return {
        remoteJid: stored.key.remoteJid ?? chatJid,
        fromMe: !!stored.key.fromMe,
        id: stored.key.id,
        participant: stored.key.participant ?? undefined,
      };
    }
    if (!chatJid) {
      throw new UnprocessableEntityException(
        `Message '${messageId}' was not found. Pass the chatId with it, or the full serialized message ID.`,
      );
    }
    return { remoteJid: chatJid, fromMe: this.wasSentByApi(id), id };
  }

  @Activity()
  public async deleteMessage(chatId: string, messageId: string) {
    const jid = toJID(this.ensureSuffix(chatId));
    const key = await this.resolveMessageKey(chatId, messageId);
    const options = {
      messageId: this.generateMessageID(),
    };
    return this.sock.sendMessage(key.remoteJid || jid, { delete: key }, options);
  }

  @Activity()
  public async editMessage(
    chatId: string,
    messageId: string,
    request: EditMessageRequest,
  ) {
    const key = await this.resolveMessageKey(chatId, messageId);
    const jid = key.remoteJid || toJID(this.ensureSuffix(chatId));
    const stored = await this.store
      ?.loadMessage(key.remoteJid ?? '', key.id ?? '')
      .catch(() => null);
    const content = extractMessageContent(stored?.message);
    let editedMessage = undefined;
    if (content?.imageMessage) {
      editedMessage = {
        imageMessage: {
          caption: request.text,
        },
      };
    } else if (content?.videoMessage) {
      editedMessage = {
        videoMessage: {
          caption: request.text,
        },
      };
    } else if (content?.documentMessage) {
      editedMessage = {
        documentMessage: {
          caption: request.text,
        },
      };
    } else if (content?.documentWithCaptionMessage?.message?.documentMessage) {
      editedMessage = {
        documentWithCaptionMessage: {
          message: {
            documentMessage: {
              caption: request.text,
            },
          },
        },
      };
    }
    let message: any = {
      text: request.text,
      mentions: request.mentions?.map(toJID),
      edit: key,
      editedMessage: editedMessage,
      linkPreview: await this.resolveLinkPreview(request.text, request),
    };
    const options = {
      messageId: this.generateMessageID(),
    };
    if (isJidNewsletter(jid)) {
      // Newsletter edits reuse the original message ID
      options.messageId = key.id ?? options.messageId;
    }
    return await this.sock.sendMessage(jid, message, options);
  }

  @Activity()
  async sendContactVCard(request: MessageContactVcardRequest) {
    const contacts = (request.contacts || []).map((el) => ({
      vcard: toVcardV3([el]),
    }));
    if (contacts.length === 0) {
      throw new UnprocessableEntityException('No contacts provided');
    }
    const chatId = await this.resolveAndGate(request.chatId);
    return this.sendWithPolicy(chatId, async () => {
      const options: any = await this.getMessageOptions(request);
      const msg = { contacts: { contacts: contacts } };
      const result = await this.sock.sendMessage(chatId, msg, options);
      return result;
    });
  }

  @Activity()
  async sendPoll(request: MessagePollRequest) {
    if (!request.poll) {
      throw new UnprocessableEntityException('Missing poll data');
    }
    const { name, values, selectableCount } = normalizePoll(request.poll);
    const requestPoll = request.poll;
    const poll = {
      name,
      values,
      selectableCount,
      messageSecret: requestPoll.messageSecret,
    };
    const message = { poll: poll };
    const remoteJid = await this.resolveAndGate(request.chatId);
    try {
      const options: any = await this.getMessageOptions(request);
      const result = await this.sock.sendMessage(remoteJid, message, options);
      this.policyRecord(remoteJid, false);
      return this.toWAMessage(result);
    } catch (error) {
      this.policyRecord(remoteJid, true);
      throw error;
    }
  }

  @Activity()
  async reply(request: MessageReplyRequest) {
    const chatId = await this.resolveAndGate(request.chatId);
    return this.sendWithPolicy(chatId, async () => {
      const options: any = await this.getMessageOptions(request);
      const message = {
        text: request.text,
        mentions: request.mentions?.map(toJID),
      };
      const result = await this.sock.sendMessage(chatId, message, options);
      return result;
    });
  }

  /**
   * Normalize a file input into the shape Baileys expects: either raw bytes
   * (Buffer) or a single string it can resolve as a URL / data URL / local
   * path. Accepts the same shapes for chat messages and statuses:
   *   - a { data, mimetype } object (data as base64 or a data URL)
   *   - a { url } object
   *   - a data URL ("data:image/png;base64,...")
   *   - a bare base64 string
   *   - an http(s) URL
   *   - a local file path
   * Anything else is a client error: throwing here keeps a bad input from
   * reaching Baileys, where a non-string value becomes a filesystem path and
   * surfaces as an opaque 500.
   */
  private fileToBuffer(file: any): Buffer | string | { url: string } {
    if (Buffer.isBuffer(file)) {
      return file;
    }
    if (typeof file === 'string') {
      const dataUrl = parseDataUrl(file);
      if (dataUrl) {
        return dataUrl.buffer;
      }
      if (isHttpUrl(file)) {
        return file;
      }
      // A bare base64 string. Baileys would otherwise treat it as a local
      // path and fail with ENOENT, so decode it into bytes here. Checked
      // before path-like strings: a base64 JPEG starts with "/9j/", which
      // would otherwise look like an absolute path.
      const compact = file.replace(/\s+/g, '');
      if (compact.length > 0 && isBase64(compact)) {
        return Buffer.from(compact, 'base64');
      }
      if (!file) {
        throw new UnprocessableEntityException(UNSUPPORTED_FILE_INPUT);
      }
      // A path, including a relative one with no separators ("photo.png").
      return file;
    }
    if (file && typeof file === 'object') {
      if (typeof file.data === 'string' && file.data) {
        // { mimetype, filename, data: "data:image/png;base64,..." }
        const dataUrl = parseDataUrl(file.data);
        if (dataUrl) {
          return dataUrl.buffer;
        }
        const base64 = file.data.includes(',') ? file.data.split(',')[1] : file.data;
        return Buffer.from(base64, 'base64');
      }
      if (Buffer.isBuffer(file.data) && file.data.length > 0) {
        return file.data;
      }
      if (typeof file.url === 'string' && file.url) {
        // { mimetype, filename, url } - pass through so Baileys keeps the
        // declared mimetype / filename, exactly as the chat sends do.
        return file;
      }
    }
    throw new UnprocessableEntityException(UNSUPPORTED_FILE_INPUT);
  }

  @Activity()
  async sendImage(request: MessageImageRequest) {
    const chatId = await this.resolveAndGate(request.chatId);
    return this.sendWithPolicy(chatId, async () => {
      const fileData = this.fileToBuffer(request.file);
      const message: any = {
        image: typeof fileData === 'string' ? { url: fileData } : fileData,
        caption: request.caption,
        mentions: request.mentions?.map(toJID),
      };
      const options: any = await this.getMessageOptions(request);
      const result = await this.sock.sendMessage(chatId, message, options);
      return result;
    });
  }

  @Activity()
  async sendFile(request: MessageFileRequest) {
    const chatId = await this.resolveAndGate(request.chatId);
    return this.sendWithPolicy(chatId, async () => {
      const fileData = this.fileToBuffer(request.file);
      const message: any = {
        document: typeof fileData === 'string' ? { url: fileData } : fileData,
        caption: request.caption,
        mentions: request.mentions?.map(toJID),
      };
      // fileToBuffer returns raw bytes for { data } inputs, which drops the
      // declared mimetype and filename; without them Baileys labels every
      // document application/pdf with the name "file". Carry them through
      // from the object input when the caller supplied them.
      if (request.file && typeof request.file === 'object') {
        const mimetype = request.file.mimetype ?? request.file.mimeType;
        if (typeof mimetype === 'string' && mimetype) {
          message.mimetype = mimetype;
        }
        const filename = request.file.filename ?? request.file.fileName;
        if (typeof filename === 'string' && filename) {
          message.fileName = filename;
        }
      }
      const options: any = await this.getMessageOptions(request);
      const result = await this.sock.sendMessage(chatId, message, options);
      return result;
    });
  }

  /**
   * Like fileToBuffer, but for paths that must be read into memory (voice
   * transcoding). A { url } object is reduced to its URL string.
   */
  private fileToAudioSource(file: any): string | Buffer {
    const fileData = this.fileToBuffer(file);
    if (typeof fileData === 'object' && !Buffer.isBuffer(fileData)) {
      return fileData.url;
    }
    return fileData;
  }

  @Activity()
  async sendVoice(request: MessageVoiceRequest) {
    const chatId = await this.resolveAndGate(request.chatId);
    return this.sendWithPolicy(chatId, async () => {
      const fileData = this.fileToBuffer(request.file);
      const convert = request.convert !== false; // default: transcode to OGG/Opus

      let message: any;
      if (convert) {
        // WhatsApp voice notes must be OGG/Opus. Materialize the bytes, skip if
        // already Opus, otherwise transcode via ffmpeg.
        const input = await materializeAudioBytes(this.fileToAudioSource(request.file));
        const opus = isOggOpus(input) ? input : await this.mediaConverter.voice(input);
        const seconds = await getAudioDurationSeconds(opus);
        message = { audio: opus, mimetype: 'audio/ogg; codecs=opus', ptt: true, seconds };
      } else {
        // Caller opted out of conversion — send as-is (must already be OGG/Opus).
        message = { audio: typeof fileData === 'string' ? { url: fileData } : fileData, ptt: true };
      }

      const options: any = await this.getMessageOptions(request);
      const result = await this.sock.sendMessage(chatId, message, options);
      return result;
    });
  }

  @Activity()
  async sendVideo(request: MessageVideoRequest) {
    const chatId = await this.resolveAndGate(request.chatId);
    return this.sendWithPolicy(chatId, async () => {
      const fileData = this.fileToBuffer(request.file);
      const message: any = {
        video: typeof fileData === 'string' ? { url: fileData } : fileData,
        caption: request.caption,
        mentions: request.mentions?.map(toJID),
      };
      const options: any = await this.getMessageOptions(request);
      if (request.asNote) {
        message.notes = true;
      }
      const result = await this.sock.sendMessage(chatId, message, options);
      return result;
    });
  }

  @Activity()
  async sendButtonsReply(request: MessageButtonReply) {
    const chatId = await this.resolveAndGate(request.chatId);
    const message = {
      buttonsResponseMessage: {
        selectedButtonId: request.selectedButtonID,
        selectedDisplayText: request.selectedDisplayText,
        type: 1,
        contextInfo: request.replyTo ? {
          stanzaId: request.replyTo,
          participant: chatId,
        } : undefined,
      },
    };
    const options: any = await this.getMessageOptions(request);
    return this.sendWithPolicy(chatId, async () => {
      const result = await this.sock.sendMessage(chatId, message as any, options);
      return result;
    });
  }

  /**
   * A poll vote must be encrypted with the poll's message secret
   * (pollUpdateMessage.vote = {encPayload, encIv}); Baileys only ships the
   * decrypt side. The previous implementation sent the option names in clear,
   * which WhatsApp does not count as a vote, while the API reported success.
   */
  async sendPollVote(request: MessagePollVoteRequest): Promise<any> {
    this.notImplemented('Voting in a poll is not supported by the BUNWEB engine yet.');
  }

  @Activity()
  async sendEvent(request: EventMessageRequest): Promise<WAMessage> {
    const event = request.event;
    const chatId = await this.resolveAndGate(request.chatId);
    const message = {
      event: {
        name: event.name,
        description: event.description,
        startDate: new Date(event.startTime * 1000),
        endDate: event.endTime ? new Date(event.endTime * 1000) : undefined,
        location: event.location?.name ? { name: event.location.name } : undefined,
        extraGuestsAllowed: event.extraGuestsAllowed,
      },
    };
    const options: any = await this.getMessageOptions(request as any);
    return this.sendWithPolicy(chatId, async () => {
      const result = await this.sock.sendMessage(chatId, message as any, options);
      return this.toWAMessage(result) as any;
    });
  }

  @Activity()
  async sendLinkCustomPreview(
    request: MessageLinkCustomPreviewRequest,
  ): Promise<any> {
    const preview: CustomPreviewInput = {
      ...((request as any).preview ?? {}),
    };
    // Legacy flat fields some callers still send instead of `preview`.
    preview.url ??= (request as any).url;
    preview.title ??= (request as any).title;
    let text: string = request.text || (request as any).body || '';
    if (preview.url && !text.includes(preview.url)) {
      // WhatsApp attaches the card to a URL that appears in the text.
      text = text ? `${text}\n${preview.url}` : preview.url;
    }
    if (!text) {
      throw new UnprocessableEntityException('A link preview needs text or preview.url.');
    }
    const chatId = await this.resolveAndGate(request.chatId);
    return this.sendWithPolicy(chatId, async () => {
      const linkPreview = await buildCustomLinkPreview(text, preview, {
        highQuality: request.linkPreviewHighQuality === true,
        upload: this.sock?.waUploadToServer,
        logger: this.logger,
      });
      const msg: any = { text, linkPreview: linkPreview ?? null };
      const options: any = await this.getMessageOptions(request);
      const result = await this.sock.sendMessage(chatId, msg, options);
      return result;
    });
  }

  /**
   * Record a message sent with relayMessage() the way sendMessage() records
   * everything else. Baileys emits messages.upsert ('append') for its own
   * sends, and that event is what stores the message in chat history and
   * fires message.any; relayMessage() skips it. Buttons and lists go out
   * through relayMessage() (they need extra binary nodes), so they were
   * delivered but never appeared in history, and reading them back by ID
   * returned null.
   */
  private emitOwnMessage(message: any): void {
    const id = message?.key?.id;
    if (!id) {
      return;
    }
    this.saveSentMessageId(id);
    process.nextTick(() => {
      try {
        this.sock?.ev?.emit('messages.upsert', { messages: [message], type: 'append' });
      } catch (error) {
        this.logger.warn({ error, id }, 'Could not record a sent interactive message');
      }
    });
  }

  protected async uploadMedia(
    file: RemoteFile | BinaryFile,
    type: any,
  ): Promise<any> {
    if (file && ('url' in file || 'data' in file)) {
      throw new AvailableInPlusVersion('Sending media (image, video, pdf)');
    }
    return;
  }

  @Activity()
  async sendButtons(request: SendButtonsRequest) {
    const chatId = await this.resolveAndGate(request.chatId);
    return this.sendWithPolicy(chatId, async () => {
      const headerImage = await this.uploadMedia(request.headerImage, 'image');
      const result = await sendButtonMessage(
        this.sock,
        chatId,
        request.buttons,
        request.header,
        headerImage,
        request.body,
        request.footer,
      );
      this.emitOwnMessage(result);
      return result;
    });
  }

  @Activity()
  async sendList(request: SendListRequest) {
    const chatId = await this.resolveAndGate(request.chatId);
    return this.sendWithPolicy(chatId, async () => {
      const sections = request.sections.map((s) => ({
        title: s.title || '',
        rows: (s.rows || []).map((r) => ({
          title: r.title || '',
          description: r.description || '',
          rowId: r.rowId || randomId(),
        })),
      }));
      const options: any = await this.getMessageOptions(request);
      // Sent as interactiveMessage directly (no viewOnceMessage wrapper — that
      // marks the message view-once, unrelated to rendering the list/buttons).
      const inner: any = {
        messageContextInfo: {
          deviceListMetadata: {},
          deviceListMetadataVersion: 2,
        },
        interactiveMessage: {
          body: { text: request.description || '' },
          header: request.title ? { title: request.title } : undefined,
          nativeFlowMessage: {
            buttons: [
              {
                name: 'single_select',
                buttonParamsJson: JSON.stringify({
                  title: request.button || 'Options',
                  sections: sections,
                }),
              },
            ],
            messageParamsJson: JSON.stringify({}),
          },
        },
      };
      const msg = proto.Message.create(wrapInteractiveMessage(inner) as any);
      const fullMessage = generateWAMessageFromContent(chatId, msg, {
        userJid: this.sock?.user?.id ?? '',
      });
      // WhatsApp requires the same biz/interactive/native_flow (+ bot for
      // private chats) binary nodes as sendButtons for the list to render.
      // fullMessage.message is guaranteed present: it was just built from
      // the freshly-constructed `msg` content above.
      await this.sock.relayMessage(chatId, fullMessage.message!, {
        messageId: fullMessage.key.id ?? undefined,
        additionalNodes: buildButtonBinaryNodes(chatId),
      });
      this.emitOwnMessage(fullMessage);
      return fullMessage;
    });
  }

  @Activity()
  async sendLocation(request: MessageLocationRequest) {
    const chatId = await this.resolveAndGate(request.chatId);
    return this.sendWithPolicy(chatId, async () => {
      const msg = {
        location: {
          name: request.title || null,
          degreesLatitude: request.latitude,
          degreesLongitude: request.longitude,
        },
      };
      const options: any = await this.getMessageOptions(request);
      const result = await this.sock.sendMessage(chatId, msg, options);
      return result;
    });
  }

  @Activity()
  async forwardMessage(request: MessageForwardRequest): Promise<WAMessage> {
    const key = parseMessageIdSerialized(request.messageId);
    const forwardMessage = await this.store.loadMessage(key.remoteJid, key.id);
    if (!forwardMessage) {
      throw new UnprocessableEntityException(
        `Message with id '${request.messageId}' not found`,
      );
    }
    const chatId = toJID(this.ensureSuffix(await this.resolveSendTarget(request.chatId)));
    const message = {
      forward: forwardMessage,
      force: true,
    };
    const options: any = await this.getMessageOptions(request);
    const result = await this.sock.sendMessage(chatId, message as any, options);
    return this.toWAMessage(result);
  }

  @Activity()
  async sendLinkPreview(request: MessageLinkPreviewRequest) {
    const chatId = await this.resolveAndGate(request.chatId);
    return this.sendWithPolicy(chatId, async () => {
      const text = request.title ? `${request.title}\n${request.url}` : request.url;
      // `linkPreview: true` used to go straight to Baileys, which reads it as
      // an (empty) preview object: no title, no thumbnail, no fetch. Build the
      // card here, and fall back to a minimal title + link card rather than a
      // bare link when the page cannot be read — the caller asked for a preview.
      const msg: any = {
        text: text,
        linkPreview: await this.resolveLinkPreview(text, request as any, {
          fallbackTitle: request.title,
          alwaysPreview: true,
        }),
      };
      const options: any = await this.getMessageOptions(request);
      const result = await this.sock.sendMessage(chatId, msg, options);
      return result;
    });
  }

  @Activity()
  async sendSeen(request: SendSeenRequest) {
    const chatId = toJID(this.ensureSuffix(await this.resolveSendTarget(request.chatId)));

    // Build message keys to mark as read
    let messageKeys: any[];
    if (request.messageIds?.length) {
      messageKeys = await Promise.all(
        request.messageIds.map(async (id) => ({
          key: await this.resolveMessageKey(request.chatId, id),
        })),
      );
    } else if (request.messageId) {
      messageKeys = [{ key: await this.resolveMessageKey(request.chatId, request.messageId) }];
    } else {
      // Fetch recent unread messages from store
      const messages = await this.store.getMessagesByJid(
        chatId,
        { fromMe: false },
        { limit: 30, offset: 0 },
        true,
      );
      messageKeys = messages.map((msg: any) => ({ key: msg.key }));
    }

    if (messageKeys.length === 0) {
      return;
    }

    // Send read
    await this.sock.readMessages(messageKeys);

    // Emit events for our reads
    const updates = messageKeys.map(({ key }) => ({
      key: key,
      update: { status: AckToStatus(WAMessageAck.READ) },
    }));
    this.sock?.ev.emit('messages.update', updates);
  }

  @Activity()
  async startTyping(request: ChatRequest): Promise<void> {
    const chatId = toJID(this.ensureSuffix(await this.resolveSendTarget(request.chatId)));
    await this.sock.sendPresenceUpdate('composing', chatId);
  }

  @Activity()
  async stopTyping(request: ChatRequest) {
    const chatId = toJID(this.ensureSuffix(await this.resolveSendTarget(request.chatId)));
    return this.sock.sendPresenceUpdate('paused', chatId);
  }

  public async getChatMessages(
    chatId: string,
    query: GetChatMessagesQuery,
    filter: GetChatMessagesFilter,
  ) {
    const downloadMedia = query.downloadMedia;
    const pagination = query as PaginationParams;
    const merge = query.merge ?? true;
    const messages = await this.store.getMessagesByJid(
      toJID(chatId),
      filter,
      pagination,
      merge,
    );

    const promises = [];
    for (const msg of messages) {
      promises.push(this.processIncomingMessage(msg, downloadMedia));
    }
    const result = await Promise.all(promises);
    return result.filter((m): m is WAMessage => Boolean(m));
  }

  @Activity()
  public readChatMessages(
    chatId: string,
    request: ReadChatMessagesQuery,
  ): Promise<ReadChatMessagesResponse> {
    return this.readChatMessagesWSImpl(chatId, request);
  }

  public async getChatMessage(
    chatId: string,
    messageId: string,
    query: GetChatMessageQuery,
  ): Promise<null | WAMessage> {
    const key = parseMessageIdSerialized(messageId, true);
    const merge = query.merge ?? true;
    const message = await this.store.getMessageById(
      toJID(chatId),
      key.id,
      merge,
    );
    if (!message) return null;
    return await this.processIncomingMessage(message, query.downloadMedia);
  }

  @Activity()
  public async pinMessage(
    chatId: string,
    messageId: string,
    duration: PinDuration,
  ): Promise<boolean> {
    const key = await this.resolveMessageKey(chatId, messageId);
    const jid = key.remoteJid || toJID(chatId);
    await this.sock.sendMessage(jid, {
      pin: key,
      type: proto.PinInChat.Type.PIN_FOR_ALL,
      time: duration,
    });
    return true;
  }

  @Activity()
  public async unpinMessage(
    chatId: string,
    messageId: string,
  ): Promise<boolean> {
    const key = await this.resolveMessageKey(chatId, messageId);
    const jid = key.remoteJid || toJID(chatId);
    await this.sock.sendMessage(jid, {
      pin: key,
      type: proto.PinInChat.Type.UNPIN_FOR_ALL,
    });
    return true;
  }

  @Activity()
  async setReaction(request: MessageReactionRequest) {
    // Accepts the bare ID every send returns as well as the serialized form;
    // the bare form used to crash here with no chat to react in.
    const key: any = await this.resolveMessageKey(request.chatId, request.messageId);
    if (isJidNewsletter(key.remoteJid)) {
      let serverId = Number(key.id);
      if (!serverId) {
        const msg = await this.store.getMessageById(key.remoteJid, key.id);
        if (msg) {
          // @ts-ignore
          serverId = Number(msg.key.server_id);
        }
      }
      if (!serverId) {
        throw new UnprocessableEntityException(
          `Unable to get server id for channel message '${key.id}'`,
        );
      }
      return this.sock.newsletterReactMessage(
        key.remoteJid,
        serverId.toString(),
        request.reaction,
      );
    } else {
      const reactionMessage = {
        react: {
          text: request.reaction,
          key: key,
        },
      };
      return this.sock.sendMessage(key.remoteJid, reactionMessage);
    }
  }

  @Activity()
  async setStar(request: MessageStarRequest) {
    const key = await this.resolveMessageKey(request.chatId, request.messageId);
    await this.sock.chatModify(
      {
        star: {
          messages: [{ id: key.id ?? '', fromMe: !!key.fromMe }],
          star: request.star,
        },
      },
      key.remoteJid || toJID(await this.resolveSendTarget(request.chatId)),
    );
  }

  /**
   * Chats methods
   */

  async getChats(pagination: PaginationParams) {
    const merge = (pagination as GetChatsParams).merge ?? true;
    const chats = await this.store.getChats(pagination, true, undefined, merge);
    // Remove unreadCount, it's not ready yet
    chats.forEach((chat) => delete chat.unreadCount);
    return chats;
  }

  public async getChatsOverview(
    pagination: PaginationParams,
    filter?: OverviewFilter,
  ): Promise<ChatSummary[]> {
    const merge = (pagination as GetChatsOverviewParams).merge ?? true;
    // Convert customer format IDs to JID format if filter is provided
    let jidFilter;
    if (filter?.ids && filter.ids.length > 0) {
      jidFilter = {
        ids: filter.ids.map((id: any) => toJID(id)),
      };
    }

    const chats = await this.store.getChats(
      pagination,
      false,
      jidFilter,
      merge,
    );
    // Batch lookup: contacts + newest message per jid in a single query each
    const jids = chats.map((chat) => chat.id).filter((id): id is string => Boolean(id));
    const [contactsMap, newestPerJid] = await Promise.all([
      this.store.getContactsByIds(jids),
      this.store.getNewestPerJid(jids),
    ]);

    const result = [];
    for (const chat of chats) {
      if (!chat.id) {
        continue;
      }
      const id = toCusFormat(chat.id);
      let name = chat.name;
      if (!name) {
        const jid = toJID(chat.id);
        const contact = contactsMap.get(jid);
        name = contact?.name || contact?.notify;
      }
      // Resolve LID to phone number using LID repository
      if (!name && id.endsWith('@lid')) {
        try {
          const pn = await this.store.findPNByLid(chat.id);
          if (pn) name = pn.split('@')[0]; // strip @c.us
        } catch { /* ignore */ }
      }
      // Skip profile-picture network fetch during overview for perf
      // Skip per-chat message query — use batched getNewestPerJid result
      const message = newestPerJid.get(chat.id) || null;
      result.push({
        id,
        name: name || null,
        picture: null,
        lastMessage: message,
        _chat: chat,
      });
    }
    return result;
  }

  @Activity()
  protected async chatsPutArchive(
    chatId: string,
    archive: boolean,
  ): Promise<any> {
    const jid = toJID(chatId);
    const messages = await this.store.getMessagesByJid(jid, {}, { limit: 1 });
    return await this.sock.chatModify(
      { archive: archive, lastMessages: messages },
      jid,
    );
  }

  @Activity()
  public chatsArchiveChat(chatId: string): Promise<any> {
    return this.chatsPutArchive(chatId, true);
  }

  @Activity()
  public chatsUnarchiveChat(chatId: string): Promise<any> {
    return this.chatsPutArchive(chatId, false);
  }

  @Activity()
  public async muteChat(chatId: string, durationSeconds?: number): Promise<any> {
    // Baileys takes the end of the mute in ms; WhatsApp uses -1 for "always".
    const until = durationSeconds && durationSeconds > 0 ? Date.now() + durationSeconds * 1000 : -1;
    return await this.sock.chatModify({ mute: until }, toJID(chatId));
  }

  @Activity()
  public async unmuteChat(chatId: string): Promise<any> {
    return await this.sock.chatModify({ mute: null }, toJID(chatId));
  }

  @Activity()
  public async chatsUnreadChat(chatId: string): Promise<any> {
    const jid = toJID(chatId);
    const messages = await this.store.getMessagesByJid(jid, {}, { limit: 1 });
    return await this.sock.chatModify(
      { markRead: false, lastMessages: messages },
      jid,
    );
  }

  @Activity()
  public async deleteChat(chatId: string): Promise<any> {
    const jid = toJID(chatId);
    const messages = await this.store.getMessagesByJid(jid, {}, { limit: 1 });
    return await this.sock.chatModify(
      { delete: true, lastMessages: messages },
      jid,
    );
  }

  @Activity()
  public async clearMessages(chatId: string): Promise<any> {
    const jid = toJID(chatId);
    const messages = await this.store.getMessagesByJid(jid, {}, { limit: 1 });
    return await this.sock.chatModify(
      { clear: true, lastMessages: messages },
      jid,
    );
  }

  /**
   * Labels methods
   */

  public async getLabels(): Promise<Label[]> {
    const labels = await this.store.getLabels();
    return labels.map(this.toLabel);
  }

  @Activity()
  public async createLabel(label: LabelDTO): Promise<Label> {
    const labels = await this.store.getLabels();
    let highestLabelId: number | undefined;
    for (const label of labels) {
      const id = parseInt(label.id);
      if (highestLabelId === undefined || id > highestLabelId) {
        highestLabelId = id;
      }
    }
    const labelId = highestLabelId ? highestLabelId + 1 : 1;
    const labelAction: LabelActionBody = {
      id: labelId.toString(),
      name: label.name,
      color: labelColorFromHex(label.color),
      deleted: false,
      predefinedId: undefined,
    };
    await this.sock.addLabel(undefined as any, labelAction);

    return {
      id: labelId.toString(),
      name: label.name,
      color: label.color,
      colorHex: hexFromLabelColor(labelColorFromHex(label.color)),
    };
  }

  @Activity()
  public async updateLabel(label: Label): Promise<Label> {
    const labelAction: LabelActionBody = {
      id: label.id,
      name: label.name,
      color: labelColorFromHex(label.color),
      deleted: false,
      predefinedId: undefined,
    };
    await this.sock.addLabel(undefined as any, labelAction);
    return label;
  }

  @Activity()
  public async deleteLabel(label: Label): Promise<void> {
    const labelAction: LabelActionBody = {
      id: label.id,
      name: label.name,
      color: labelColorFromHex(label.color),
      deleted: true,
      predefinedId: undefined,
    };
    await this.sock.addLabel(undefined as any, labelAction);
  }

  public async getChatsByLabelId(labelId: string) {
    const chats = await this.store.getChatsByLabelId(labelId);
    // Remove unreadCount, it's not ready yet
    chats.forEach((chat) => delete chat.unreadCount);
    return chats;
  }

  public async getChatLabels(chatId: string): Promise<Label[]> {
    const jid = toJID(chatId);
    const labels = await this.store.getChatLabels(jid);
    return labels.map(this.toLabel);
  }

  @Activity()
  public async putLabelsToChat(chatId: string, labels: LabelID[]) {
    const jid = toJID(chatId);
    const labelsIds = labels.map((label) => label.id);
    const currentLabels = await this.store.getChatLabels(jid);
    const currentLabelsIds = currentLabels.map((label) => label.id);
    const addLabelsIds = labelsIds.filter((id) => !currentLabelsIds.includes(id));
    const removeLabelsIds = currentLabelsIds.filter((id) => !labelsIds.includes(id));
    for (const labelId of addLabelsIds) {
      await this.sock.addChatLabel(jid, labelId);
    }
    for (const labelId of removeLabelsIds) {
      await this.sock.removeChatLabel(jid, labelId);
    }
  }

  protected toLabel(label: BUNWEBLabel): Label {
    const color = label.color;
    return {
      id: label.id,
      name: label.name,
      color: color,
      colorHex: typeof color === 'number' ? hexFromLabelColor(color) ?? `#${color.toString(16).padStart(6, '0')}` : color,
    };
  }

  private async toLabelChatAssociation(
    association: ChatLabelAssociation,
  ): Promise<LabelChatAssociation> {
    const labelData = await this.store.getLabelById(association.labelId);
    const label = labelData ? this.toLabel(labelData) : null;
    return {
      labelId: association.labelId,
      chatId: toCusFormat(association.chatId),
      label: label,
    };
  }

  /**
   * Contacts methods
   */

  @Activity()
  public async upsertContact(chatId: string, body: ContactUpdateBody) {
    const jid = toJID(chatId);
    let fullName = body.firstName;
    if (body.lastName) {
      fullName = `${body.firstName} ${body.lastName}`;
    }
    const action = {
      fullName: fullName,
      firstName: body.firstName,
      saveOnPrimaryAddressbook: true,
    };
    await this.sock.addOrEditContact(jid, action);
    const updates: Partial<Contact>[] = [
      {
        id: jid,
        name: fullName,
      },
    ];
    this.sock.ev.emit('contacts.update', updates);
  }

  async getContact(query: ContactQuery) {
    const jid = toJID(query.contactId);
    const contact = await this.store.getContactById(jid);
    if (!contact) {
      return null;
    }
    return this.toWAContact(contact);
  }

  async getContacts(pagination: PaginationParams) {
    const contacts = await this.store.getContacts(pagination);
    return contacts.map(this.toWAContact);
  }

  private getProfilePictureMisses(): TtlCache<boolean> {
    if (!this.profilePictureMisses) {
      this.profilePictureMisses = new TtlCache({
        stdTtl: PROFILE_PICTURE_MISS_TTL_SECONDS,
        useClones: false,
      });
    }
    return this.profilePictureMisses;
  }

  @Activity()
  public async fetchContactProfilePicture(id: string): Promise<string | null> {
    const contact = this.ensureSuffix(id);
    // A broadcast id (status@broadcast) has no profile picture and the server
    // never answers the query, so do not send it at all.
    if (isJidBroadcast(contact)) {
      return null;
    }
    // A recent lookup for this id could not be resolved: answer from the
    // negative cache instead of waiting for the timeout again.
    if (this.getProfilePictureMisses().has(contact)) {
      return null;
    }
    try {
      const url = await this.sock.profilePictureUrl(
        contact,
        'image',
        PROFILE_PICTURE_LOOKUP_TIMEOUT_MS,
      );
      return url ?? null;
    } catch (err: any) {
      if (isProfilePictureLookupMiss(err)) {
        this.getProfilePictureMisses().set(contact, true);
        return null;
      }
      throw err;
    }
  }

  public async blockContact(request: ContactRequest) {
    const jid = toJID(this.ensureSuffix(request.contactId));
    await this.sock.updateBlockStatus(jid, 'block');
    return { contact: request.contactId, status: 'blocked' };
  }

  public async unblockContact(request: ContactRequest) {
    const jid = toJID(this.ensureSuffix(request.contactId));
    await this.sock.updateBlockStatus(jid, 'unblock');
    return { contact: request.contactId, status: 'unblocked' };
  }

  @Activity()
  public async getContactAbout(query: ContactQuery): Promise<{ about: string }> {
    const jid = toJID(this.ensureSuffix(query.contactId));
    try {
      const status: any = await this.sock.fetchStatus(jid);
      return { about: status?.status || '' };
    } catch (err: any) {
      if (err.message === 'item-not-found' || err.message === 'not-authorized') {
        return { about: '' };
      }
      throw err;
    }
  }

  /**
   * Lid to Phone Number methods
   */
  public async getAllLids(
    pagination: PaginationParams,
  ): Promise<Array<LidToPhoneNumber>> {
    const lids = await this.store.getAllLids(pagination);
    return lids.map((value) => {
      return {
        lid: value.lid,
        pn: toCusFormat(value.pn),
      };
    });
  }

  public async getLidsCount(): Promise<number> {
    return this.store.getLidsCount();
  }

  public async findPNByLid(lid: string): Promise<LidToPhoneNumber> {
    const pn = await this.store.findPNByLid(lid);
    return {
      lid: lid,
      pn: pn ? toCusFormat(pn) : null,
    };
  }

  public async findLIDByPhoneNumber(
    phoneNumber: string,
  ): Promise<LidToPhoneNumber> {
    const pn = toJID(phoneNumber);
    const lid = await this.store.findLidByPN(pn);
    return {
      lid: lid || null,
      pn: toCusFormat(pn),
    };
  }

  /**
   * Group methods
   */
  @Activity()
  public createGroup(request: CreateGroupRequest) {
    const participants = (request.participants || []).map(toParticipantJid);
    return this.sock.groupCreate(request.name, participants);
  }

  @Activity()
  public joinGroup(code: string) {
    return this.sock.groupAcceptInvite(code);
  }

  @Activity()
  public joinInfoGroup(code: string) {
    return this.sock.groupGetInviteInfo(code);
  }

  public async getGroups(pagination: PaginationParams) {
    const groups = await this.store.getGroups(pagination);
    // return {id: group} mapping for backward compatability. The store returns
    // an array, but stubs and legacy stores may return a dict — accept both.
    const list: any[] = Array.isArray(groups) ? groups : Object.values(groups ?? {});
    return Object.fromEntries(list.map((group) => [group.id, group]));
  }

  protected removeGroupsFieldParticipant(group: any) {
    delete group.participants;
  }

  @Activity()
  public async refreshGroups(): Promise<boolean> {
    this.store.resetGroupsCache();
    await this.store.getGroups({});
    return true;
  }

  /**
   * Raw Baileys group metadata. Internal callers that need the engine's own
   * field names (restrict, announce, participants[].admin) use this; the REST
   * contract is served by getGroup below, which maps it to GroupInfo.
   */
  private async getGroupMetadata(id: any) {
    // Try direct lookup first (O(1) instead of loading all groups)
    const group = await this.store.getGroupById?.(id);
    if (group) {
      return group;
    }

    // Fallback to full list for in-memory store
    const groups = await this.getGroups({});
    const groupFromList = groups[id];
    if (!groupFromList) {
      // NotFoundException is mapped to a 404 by the global error handler, so a
      // missing group id names itself instead of surfacing as a 500.
      throw new NotFoundException(`Group with id '${id}' not found`);
    }
    return groupFromList;
  }

  /**
   * The group as the REST contract describes it: description, invite link and
   * participants with pn and role, not the engine's raw metadata.
   */
  public async getGroup(id: any): Promise<GroupInfo> {
    const info = ToGroupInfo(await this.getGroupMetadata(id));
    await this.resolveParticipantPhoneNumbers(info);
    return info;
  }

  /**
   * Fill in participant phone numbers from the LID mapping when WhatsApp left
   * them out of the group metadata. Modern groups address participants by LID,
   * so without this the API answers opaque LIDs and no phone number.
   */
  private async resolveParticipantPhoneNumbers(group: {
    participants?: GroupParticipant[];
  }): Promise<void> {
    const participants = group?.participants;
    if (!participants?.length) {
      return;
    }
    for (const participant of participants) {
      if (participant.pn || !participant.id || !isLidUser(participant.id)) {
        continue;
      }
      try {
        const pn = await this.store.findPNByLid(participant.id);
        if (pn) {
          participant.pn = toCusFormat(pn);
        }
      } catch {
        // A store without LID mappings leaves pn empty.
      }
    }
  }

  public async getGroupParticipants(id: string): Promise<GroupParticipant[]> {
    const group = (await this.getGroupMetadata(id)) as GroupMetadata;
    if (!group?.participants?.length) {
      return [];
    }
    const participants = group.participants.map(ToGroupParticipant);
    await this.resolveParticipantPhoneNumbers({ participants });
    return participants;
  }

  @Activity()
  public async deleteGroup(id: string) {
    const jid = toJID(this.ensureSuffix(id));
    await this.sock.groupLeave(jid);
    await this.store.deleteGroupById?.(jid);
    return { id: jid, deleted: true };
  }

  @Activity()
  protected async setGroupPicture(id: string, file: any): Promise<boolean> {
    const jid = toJID(this.ensureSuffix(id));
    // Baileys updateProfilePicture works for groups too
    await this.sock.updateProfilePicture(jid, file);
    return true;
  }

  @Activity()
  protected async deleteGroupPicture(id: string): Promise<boolean> {
    const jid = toJID(this.ensureSuffix(id));
    await this.sock.removeProfilePicture(jid);
    return true;
  }

  public async getInfoAdminsOnly(id: any): Promise<SettingsSecurityChangeInfo> {
    const group = await this.getGroupMetadata(id);
    return { adminsOnly: group.restrict ?? false };
  }

  @Activity()
  public async setInfoAdminsOnly(id: any, value: any) {
    const setting = value ? 'locked' : 'unlocked';
    return await this.sock.groupSettingUpdate(id, setting);
  }

  public async getMessagesAdminsOnly(id: any): Promise<SettingsSecurityChangeInfo> {
    const group = await this.getGroupMetadata(id);
    return { adminsOnly: group.announce ?? false };
  }

  @Activity()
  public async setMessagesAdminsOnly(id: any, value: any) {
    const setting = value ? 'announcement' : 'not_announcement';
    return await this.sock.groupSettingUpdate(id, setting);
  }

  @Activity()
  public async leaveGroup(id: any) {
    return this.sock.groupLeave(id);
  }

  @Activity()
  public async setDescription(id: any, description: any) {
    return this.sock.groupUpdateDescription(id, description);
  }

  @Activity()
  public async setSubject(id: any, subject: any) {
    return this.sock.groupUpdateSubject(id, subject);
  }

  @Activity()
  public async getInviteCode(id: any): Promise<string | undefined> {
    return this.sock.groupInviteCode(id);
  }

  @Activity()
  public async revokeInviteCode(id: any): Promise<string | undefined> {
    await this.sock.groupRevokeInvite(id);
    return this.sock.groupInviteCode(id);
  }

  public async getParticipants(id: any) {
    const groups = await this.sock.groupFetchAllParticipating();
    const group = groups[id];
    if (!group) {
      throw new NotFoundException(`Group with id '${id}' not found`);
    }
    return group.participants;
  }

  @Activity()
  public async addParticipants(id: any, request: ParticipantsRequest) {
    const participants = (request.participants || []).map(toParticipantJid);
    return this.sock.groupParticipantsUpdate(id, participants, 'add');
  }

  @Activity()
  public async removeParticipants(id: any, request: ParticipantsRequest) {
    const participants = (request.participants || []).map(toParticipantJid);
    return this.sock.groupParticipantsUpdate(id, participants, 'remove');
  }

  @Activity()
  public async promoteParticipantsToAdmin(id: any, request: ParticipantsRequest) {
    const participants = (request.participants || []).map(toParticipantJid);
    return this.sock.groupParticipantsUpdate(id, participants, 'promote');
  }

  @Activity()
  public async demoteParticipantsToUser(id: any, request: ParticipantsRequest) {
    const participants = (request.participants || []).map(toParticipantJid);
    return this.sock.groupParticipantsUpdate(id, participants, 'demote');
  }

  public async setPresence(presence: BUNWAPresenceStatus, chatId?: string) {
    switch (presence) {
      case BUNWAPresenceStatus.TYPING:
      case BUNWAPresenceStatus.RECORDING:
      case BUNWAPresenceStatus.PAUSED:
        await this.maintainPresenceOnline();
    }
    const enginePresence = ToEnginePresenceStatus[presence];
    if (!enginePresence) {
      throw this.notImplemented(
        `BUNWEB engine doesn't support '${presence}' presence.`,
      );
    }
    if (chatId) {
      chatId = toJID(this.ensureSuffix(chatId));
    }
    await this.sock.sendPresenceUpdate(enginePresence, chatId);
    this.presence = presence;
  }

  public async getPresences(): Promise<BUNWAChatPresences[]> {
    const result: BUNWAChatPresences[] = [];
    for (const remoteJid in this.store.presences) {
      const storedPresences = this.store.presences[remoteJid];
      result.push(this.toWahaPresences(remoteJid, storedPresences));
    }
    return result;
  }

  public async getPresence(chatId: string): Promise<BUNWAChatPresences> {
    const jid = toJID(chatId);
    await this.subscribePresence(jid);
    if (!(jid in this.store.presences)) {
      this.store.presences[jid] = {};
      await sleep(1000);
    }
    const result = this.store.presences[jid];
    return this.toWahaPresences(jid, result);
  }

  @Activity()
  public subscribePresence(id: string): Promise<void> {
    const jid = toJID(id);
    return this.sock.presenceSubscribe(jid);
  }

  /**
   * Status methods
   */
  @Activity()
  public async sendStatusMessage(
    message: any,
    options: any,
    jids: string[],
    batchSize?: number,
  ) {
    if (!batchSize || batchSize == 0) {
      batchSize = 5_000;
    }
        const chunks: string[][] = [];
    for (let offset = 0; offset < jids.length; offset += batchSize) {
      chunks.push(jids.slice(offset, offset + batchSize));
    }
    if (chunks.length == 0) {
      throw new UnprocessableEntityException('No participants to send status');
    }

    const logger = this.logger.child({
      'message.id': options.messageId,
      chunks: chunks.length,
      size: batchSize,
    });
    logger.info(`Sending status message to ${jids.length} participants`);
    let result = null;
    for (const [index, participants] of chunks.entries()) {
      const batchOptions = { ...options };
      batchOptions.statusJidList = participants;
      const r = await this.sendStatusMessageOneChunk(
        message,
        batchOptions,
        logger,
        index,
      );
      result = result || r;
    }
    logger.info(
      `Sending status message to ${jids.length} participants - success`,
    );
    return result;
  }

  private async sendStatusMessageOneChunk(
    message: any,
    options: any,
    logger: any,
    index: number,
  ) {
    // https://github.com/IndigoUnited/node-promise-retry
    const retryOptions = {
      retries: 5,
      minTimeout: 1000,
      maxTimeout: 6000,
    };
    try {
      const resp = await promiseRetry((retry: any, number: any) => {
        return this.sock
          .sendMessage(BROADCAST_ID, message, options)
          .catch(retry);
      }, retryOptions);
      logger.info(`Sending status message (${index + 1} chunk) - success`);
      return resp;
    } catch (err: any) {
      logger.error(`Sending status message (${index + 1} chunk - failed`);
      logger.error(err, err.stack);
      throw err;
    }
  }

  @Activity()
  public async sendTextStatus(status: TextStatus) {
    const message = {
      text: status.text,
      linkPreview: await this.resolveLinkPreview(status.text, status),
    };
    const jids = await this.prepareJidsForStatus(status.contacts);
    if (!status.id) {
      this.upsertMeInJIDs(jids);
    }
    const messageId = this.prepareMessageIdForStatus(status);
    const options: any = {
      backgroundColor: status.backgroundColor,
      font: status.font,
      linkPreviewHighQuality: status.linkPreviewHighQuality,
      messageId: messageId,
    };
    return await this.sendStatusMessage(
      message,
      options,
      jids,
      status.contacts?.length,
    );
  }

  @Activity()
  public async sendImageStatus(status: ImageStatus) {
    const fileData = this.fileToBuffer(status.file);
    const message: any = {
      image: typeof fileData === 'string' ? { url: fileData } : fileData,
      caption: status.caption,
    };
    const jids = await this.prepareJidsForStatus(status.contacts);
    if (!status.id) {
      this.upsertMeInJIDs(jids);
    }
    const messageId = this.prepareMessageIdForStatus(status);
    const options: any = {
      messageId: messageId,
    };
    return await this.sendStatusMessage(
      message,
      options,
      jids,
      status.contacts?.length,
    );
  }

  @Activity()
  public async sendVoiceStatus(status: VoiceStatus) {
    const fileData = this.fileToBuffer(status.file);
    const convert = status.convert !== false; // default: transcode to OGG/Opus

    let message: any;
    if (convert) {
      // WhatsApp voice notes must be OGG/Opus — same requirement for status
      // voice clips as for chat voice notes.
      const input = await materializeAudioBytes(this.fileToAudioSource(status.file));
      const opus = isOggOpus(input) ? input : await this.mediaConverter.voice(input);
      // Explicitly computed rather than left for Baileys to auto-detect: its
      // own detection is a best-effort, catch-and-warn step, and while a chat
      // voice note still plays fine without a duration, WhatsApp's Status
      // viewer needs one to render an audio status's progress bar at all —
      // missing it can mean the send reports success but nothing appears.
      const seconds = await getAudioDurationSeconds(opus);
      message = { audio: opus, mimetype: 'audio/ogg; codecs=opus', ptt: true, seconds };
    } else {
      // Caller opted out of conversion — send as-is (must already be OGG/Opus).
      message = { audio: typeof fileData === 'string' ? { url: fileData } : fileData, ptt: true };
    }

    const jids = await this.prepareJidsForStatus(status.contacts);
    if (!status.id) {
      this.upsertMeInJIDs(jids);
    }
    const messageId = this.prepareMessageIdForStatus(status);
    const options: any = {
      messageId: messageId,
    };
    return await this.sendStatusMessage(
      message,
      options,
      jids,
      status.contacts?.length,
    );
  }

  @Activity()
  public async sendVideoStatus(status: VideoStatus) {
    const fileData = this.fileToBuffer(status.file);
    const message: any = {
      video: typeof fileData === 'string' ? { url: fileData } : fileData,
      caption: status.caption,
    };
    const jids = await this.prepareJidsForStatus(status.contacts);
    if (!status.id) {
      this.upsertMeInJIDs(jids);
    }
    const messageId = this.prepareMessageIdForStatus(status);
    const options: any = {
      messageId: messageId,
    };
    return await this.sendStatusMessage(
      message,
      options,
      jids,
      status.contacts?.length,
    );
  }

  protected prepareMessageIdForStatus(status: StatusRequest) {
    if (status.id) {
      this.saveSentMessageId(status.id);
      return status.id;
    }
    return this.generateMessageID();
  }

  protected async prepareJidsForStatus(contacts: string[] | undefined) {
    let jids: string[];
    if (contacts && contacts.length > 0) {
      jids = contacts.map(toJID);
    } else {
      jids = await this.fetchMyContactsJids();
    }
    return jids;
  }

  protected async fetchMyContactsJids() {
    const contacts = await this.store.getContacts({});
    const jids = contacts.map((contact) => contact.id);
    return jids.filter((jid) => jid.endsWith('@s.whatsapp.net'));
  }

  @Activity()
  public async deleteStatus(request: DeleteStatusRequest) {
    const messageId = request.id;
    const key = parseMessageIdSerialized(messageId, true);
    key.fromMe = true;
    key.remoteJid = BROADCAST_ID;
    const jids = await this.prepareJidsForStatus(request.contacts);
    this.upsertMeInJIDs(jids);
    const newMessageId = this.generateMessageID();
    const options = {
      statusJidList: jids,
      messageId: newMessageId,
    };
    return await this.sendStatusMessage(
      { delete: key },
      options,
      jids,
      request.contacts?.length,
    );
  }

  protected upsertMeInJIDs(jids: string[]) {
    if (!this.sock?.authState?.creds?.me) {
      return;
    }
    const myJID = jidNormalizedUser(this.sock.authState.creds.me.id);
    if (!jids.includes(myJID)) {
      // insert my jid first
      jids.unshift(myJID);
    }
  }

  /**
   * Channels methods
   */
  @Activity()
  public async searchChannelsByView(
    query: ChannelSearchByView,
  ): Promise<ChannelListResult> {
    const response = await searchNewsletterDirectoryByView(this.sock, query);
    const channels = response.newsletters
      .map((newsletter) => this.toChannel(newsletter))
      .filter((channel): channel is Channel => channel !== null);
    return { page: response.page, channels };
  }

  @Activity()
  public async searchChannelsByText(
    query: ChannelSearchByText,
  ): Promise<ChannelListResult> {
    const response = await searchNewsletterDirectoryByText(this.sock, query);
    const channels = response.newsletters
      .map((newsletter) => this.toChannel(newsletter))
      .filter((channel): channel is Channel => channel !== null);
    return { page: response.page, channels };
  }

  public async previewChannelMessages(
    inviteCode: string,
    query: PreviewChannelMessages,
  ): Promise<ChannelMessage[]> {
    // Baileys' sock.newsletterFetchMessages() returns an undocumented raw binary
    // node. Reference implementations (whatsmeow's parseNewsletterMessages) show the
    // response is Argo-encoded, WhatsApp's compact GraphQL-response codec — not a
    // plain binary-node/JSON payload like the other newsletter queries. No Argo
    // decoder exists in Baileys or this repo's dependency tree, so there is no safe
    // way to parse this without porting that codec; guessing the layout would return
    // silently-wrong data.
    throw new AvailableInPlusVersion();
  }

  protected toChannel(newsletter: BUNWEBNewsletterMetadata | null): Channel | null {
    if (!newsletter) {
      return null;
    }
    const role =
      newsletter.viewer_metadata?.role ||
      (newsletter.viewer_metadata?.view_role as ChannelRole) ||
      ChannelRole.GUEST;
    const preview = newsletter.preview
      ? getPublicUrlFromDirectPath(newsletter.preview)
      : null;
    const picture = newsletter.picture
      ? getPublicUrlFromDirectPath(newsletter.picture)
      : null;
    return {
      id: newsletter.id,
      name: newsletter.name,
      description: newsletter.description,
      invite: getChannelInviteLink(newsletter.invite),
      preview: preview || picture || undefined,
      picture: picture || preview || undefined,
      verified: newsletter.verification === 'VERIFIED',
      role: role,
      subscribersCount: newsletter.subscribers,
    };
  }

  public async channelsList(query: ListChannelsQuery): Promise<Channel[]> {
    // Baileys 7.0.0-rc14 has no newsletterSubscribed, so the shared w:mex
    // helper sends the subscribed query; a session that follows nothing
    // answers an empty list rather than a not-implemented error.
    const newsletters = await fetchSubscribedNewsletters(this.sock);
    return newsletters
      .map((newsletter) => this.toChannel(toNewsletterMetadata(newsletter)))
      .filter((channel): channel is Channel => channel !== null);
  }

  @Activity()
  public async channelsCreateChannel(request: CreateChannelRequest) {
    // Goes through the shared helper instead of sock.newsletterCreate, whose
    // response parser crashes on a channel created without a picture.
    const newsletter = await createNewsletter(
      this.sock,
      request.name,
      request.description,
    );
    return this.toChannel(toNewsletterMetadata(newsletter));
  }

  public async channelsGetChannel(id: string) {
    let newsletter: any;
    try {
      newsletter = await this.sock.newsletterMetadata('jid', id);
    } catch (error) {
      // WhatsApp answers a metadata query for an id it cannot resolve with a
      // GraphQL Bad Request (400), and refuses an id the account does not
      // follow with "Not Allowed" (405). Both mean the channel is not viewable
      // from this account, so answer a 404 naming the id; anything else
      // (network, auth, rate limit) keeps its own status.
      const statusCode =
        typeof error === 'object' && error !== null && (error as any).isBoom === true
          ? (error as any).output?.statusCode
          : undefined;
      const lookupRejected = statusCode === 400 || statusCode === 405;
      if (lookupRejected) {
        throw new NotFoundException(`Channel with id '${id}' not found`);
      }
      throw error;
    }
    // Baileys returns null when the newsletter exists in the query result but
    // has no id, and toNewsletterMetadata cannot read a null payload. Report
    // the missing channel as a 404 instead of a null dereference 500.
    const metadata = newsletter ? toNewsletterMetadata(newsletter) : null;
    const channel = metadata ? this.toChannel(metadata) : null;
    if (!channel) {
      throw new NotFoundException(`Channel with id '${id}' not found`);
    }
    return channel;
  }

  @Activity()
  public async channelsGetChannelByInviteCode(inviteCode: string) {
    const newsletter = await this.sock.newsletterMetadata('invite', inviteCode);
    return this.toChannel(toNewsletterMetadata(newsletter));
  }

  @Activity()
  public async channelsDeleteChannel(id: string) {
    return await this.sock.newsletterDelete(id);
  }

  @Activity()
  public async channelsFollowChannel(id: string): Promise<any> {
    return await this.sock.newsletterFollow(id);
  }

  @Activity()
  public async channelsUnfollowChannel(id: string): Promise<any> {
    return await this.sock.newsletterUnfollow(id);
  }

  @Activity()
  public async channelsMuteChannel(id: string): Promise<any> {
    return await this.sock.newsletterMute(id);
  }

  @Activity()
  public async channelsUnmuteChannel(id: string): Promise<any> {
    return await this.sock.newsletterUnmute(id);
  }

  subscribeEngineEvents2() {
    //
    // All
    //
    const all$ = new Observable<any>((subscriber) => {
      return this.sock.ev.process((events: any) => {
        // iterate over keys
        for (const event in events) {
          const data = events[event];
          subscriber.next({ event: event, data: data });
        }
      });
    });
    this.events2.get(BUNWAEvents.ENGINE_EVENT).switch(all$);

    //
    // Messages
    //
    const messagesUpsert$: Observable<any> = (
      fromEvent(this.sock.ev, 'messages.upsert') as Observable<
        BaileysEventMap['messages.upsert']
      >
    ).pipe(
      map((event) => event.messages),
      mergeAll(),
      filter((msg) => this.jids.include(msg.key.remoteJid)),
      share(),
    );
    let [messagesFromMe$, messagesFromOthers$] = partition(
      messagesUpsert$,
      isMine,
    );
    messagesFromMe$ = messagesFromMe$.pipe(
      mergeMap((msg) => this.processIncomingMessage(msg, true)),
      filter(Boolean),
      DistinctMessages(),
      share(), // share it so we don't process twice in message.any
    );
    messagesFromOthers$ = messagesFromOthers$.pipe(
      mergeMap((msg) => this.processIncomingMessage(msg, true)),
      filter(Boolean),
      DistinctMessages(),
      share(), // share it so we don't process twice in message.any
    );
    const messagesFromAll$ = merge(messagesFromMe$, messagesFromOthers$);
    this.events2.get(BUNWAEvents.MESSAGE).switch(messagesFromOthers$);
    this.events2.get(BUNWAEvents.MESSAGE_ANY).switch(messagesFromAll$);

    const messagesRevoked$ = messagesUpsert$.pipe(
      // @ts-ignore
      filter(
        (message) =>
          message.message?.protocolMessage?.type ===
          proto.Message.ProtocolMessage.Type.REVOKE,
      ),
      // Security: drop revokes whose protocol key targets a different chat
      filter((message) => this.isSameChatProtocolEvent(message)),
      mergeMap(async (message): Promise<WAMessageRevokedBody> => {
        const afterMessage = this.toWAMessage(message);
        // Extract the revoked message ID from protocolMessage.key
        // Guaranteed non-null: the filter() above only lets through
        // messages where message.message?.protocolMessage is present.
        const revokedMessageId = message.message!.protocolMessage?.key?.id;
        return {
          after: afterMessage,
          before: null,
          revokedMessageId: revokedMessageId,
          _data: message,
        };
      }),
    );
    this.events2.get(BUNWAEvents.MESSAGE_REVOKED).switch(messagesRevoked$);

    // Handle edited messages
    const messagesEdited$ = messagesUpsert$.pipe(
      filter(
        (message) =>
          IsEditedMessage(message.message) ||
          IsSecretEncryptedMessageEdit(message.message),
      ),
      // Security: drop edits whose protocol key targets a different chat
      filter((message) => this.isSameChatProtocolEvent(message)),
      mergeMap(async (message): Promise<WAMessageEditedBody> => {
        const waMessage = this.toWAMessage(message);
        let body = '';
        let editedMessageId: string | undefined;
        if (IsEditedMessage(message.message)) {
          const content = normalizeMessageContent(message.message);
          body = extractBody(content?.protocolMessage?.editedMessage) || '';
          editedMessageId = content?.protocolMessage?.key?.id ?? undefined;
        } else if (IsSecretEncryptedMessageEdit(message.message)) {
          // Guaranteed non-null: IsSecretEncryptedMessageEdit() only returns
          // true when message.secretEncryptedMessage is truthy.
          const sem = message.message!.secretEncryptedMessage!;
          editedMessageId = sem.targetMessageKey?.id;
          body =
            (await this.tryDecryptBUNWEBSecretMessageEdit(message, sem)) || '';
        }
        return {
          ...waMessage,
          body: body,
          editedMessageId: editedMessageId,
          _data: message,
        };
      }),
    );
    this.events2.get(BUNWAEvents.MESSAGE_EDITED).switch(messagesEdited$);

    //
    // Message Reactions
    //
    const messageReactions$ = messagesUpsert$.pipe(
      map(this.processMessageReaction.bind(this)),
      filter(Boolean),
    );
    this.events2.get(BUNWAEvents.MESSAGE_REACTION).switch(messageReactions$);

    //
    // Message Ack
    //
    const messageUpdates$: Observable<WAMessageUpdate> = fromEvent(
      this.sock.ev,
      'messages.update',
    ).pipe(
      // @ts-ignore
      mergeAll(),
      filter((update) => this.jids.include(update.key.remoteJid)),
      share(),
    );
    const messageAckDirect$ = messageUpdates$.pipe(
      filter(isMine), // ack comes only for MY messages
      filter(isAckUpdateMessageEvent),
      map(this.convertMessageUpdateToMessageAck.bind(this)),
    );
    const messageReceiptUpdate$: Observable<MessageUserReceiptUpdate> =
      fromEvent(this.sock.ev, 'message-receipt.update').pipe(
        // @ts-ignore
        mergeAll(),
        filter((update) => this.jids.include(update.key.remoteJid)),
        share(),
      );

    const messageAckGroups$ = messageReceiptUpdate$.pipe(
      filter(isMine), // ack comes only for MY messages
      map(this.convertMessageReceiptUpdateToMessageAck.bind(this)),
    );
    const messageAckDirectFinal$ = messageAckDirect$.pipe(DistinctAck());
    const messageAckGroupsFinal$ = messageAckGroups$.pipe(DistinctAck());

    this.events2.get(BUNWAEvents.MESSAGE_ACK).switch(messageAckDirectFinal$);
    this.events2
      .get(BUNWAEvents.MESSAGE_ACK_GROUP)
      .switch(messageAckGroupsFinal$);

    //
    // Other
    //
    this.events2
      .get(BUNWAEvents.STATE_CHANGE)
      .switch(fromEvent(this.sock.ev, 'connection.update').pipe(share()));

    const groupsUpsert$: Observable<GroupMetadata> = fromEvent(
      this.sock.ev,
      'groups.upsert',
    ).pipe(
      // @ts-ignore
      mergeAll(),
      share(),
    );
    const groupsUpdate$: Observable<Partial<GroupMetadata>> = fromEvent(
      this.sock.ev,
      'groups.update',
    ).pipe(
      // @ts-ignore
      mergeAll(),
      share(),
    );
    const groupsParticipantsUpdate$: Observable<any> = fromEvent(
      this.sock.ev,
      'group-participants.update',
    ).pipe(share());

    this.events2.get(BUNWAEvents.GROUP_JOIN).switch(groupsUpsert$);

    const groupV2Join$ = groupsUpsert$.pipe(
      map((group) => ToGroupV2JoinEvent(group)),
    );
    this.events2.get(BUNWAEvents.GROUP_V2_JOIN).switch(groupV2Join$);

    const groupV2Update$ = merge(groupsUpdate$).pipe(map(ToGroupV2UpdateEvent));
    this.events2.get(BUNWAEvents.GROUP_V2_UPDATE).switch(groupV2Update$);

    const groupV2Participants$ = groupsParticipantsUpdate$.pipe(
      map(ToGroupV2Participants),
    );
    this.events2
      .get(BUNWAEvents.GROUP_V2_PARTICIPANTS)
      .switch(groupV2Participants$);

    const groupV2Leave$ = groupsParticipantsUpdate$.pipe(
      map((group) =>
        ToGroupV2LeaveEvent(this.sock?.authState?.creds?.me, group),
      ),
      filter(Boolean),
    );
    this.events2.get(BUNWAEvents.GROUP_V2_LEAVE).switch(groupV2Leave$);

    this.events2.get(BUNWAEvents.PRESENCE_UPDATE).switch(
      fromEvent(this.sock.ev, 'presence.update').pipe(
        filter((presence: any) => this.jids.include(presence.id)),
        map((data: any) => this.toWahaPresences(data.id, data.presences)),
        share(),
      ),
    );

    //
    // Poll votes
    //
    this.events2
      .get(BUNWAEvents.POLL_VOTE)
      .switch(
        messageUpdates$.pipe(
          mergeMap(this.handleMessagesUpdatePollVote.bind(this)),
          filter(Boolean),
        ),
      );
    this.events2
      .get(BUNWAEvents.POLL_VOTE_FAILED)
      .switch(
        messagesUpsert$.pipe(
          mergeMap(this.handleMessageUpsertPollVoteFailed.bind(this)),
          filter(Boolean),
        ),
      );

    //
    // Calls
    //
    // @ts-ignore
    const calls$: Observable<WACallEvent[]> = fromEvent(this.sock.ev, 'call');
    const call$ = calls$.pipe(
      mergeMap(identity),
      filter((call: WACallEvent) =>
        this.jids.include(call.groupJid || call.chatId),
      ),
      share(),
    );

    const acceptedCallIds = new Set<string>();
    this.events2.get(BUNWAEvents.CALL_RECEIVED).switch(
      call$.pipe(
        filter((call: WACallEvent) => call.status === 'offer'),
        map(this.toCallData.bind(this)),
      ),
    );
    this.events2.get(BUNWAEvents.CALL_ACCEPTED).switch(
      call$.pipe(
        filter((call: WACallEvent) => call.status === 'accept'),
        tap((call: WACallEvent) => acceptedCallIds.add(call.id)),
        map(this.toCallData.bind(this)),
      ),
    );
    this.events2.get(BUNWAEvents.CALL_REJECTED).switch(
      call$.pipe(
        filter(
          (call: WACallEvent) =>
            call.status === 'reject' || call.status === 'terminate',
        ),
        // Skip rejections when the call was accepted earlier (local or other device)
        exclude((call: WACallEvent) => {
          const shouldSkip = acceptedCallIds.has(call.id);
          if (call.status === 'terminate') {
            acceptedCallIds.delete(call.id);
          }
          return shouldSkip;
        }),
        // We get two "reject" events, one with null isGroup property, ignore it
        exclude((call: WACallEvent) => call.isGroup == null),
        groupBy((call: WACallEvent) => call.id || 'unknown'),
        mergeMap((group$) =>
          group$.pipe(
            debounceTime(1_000),
            tap((call: WACallEvent) => acceptedCallIds.delete(call.id)),
          ),
        ),
        map(this.toCallData.bind(this)),
      ),
    );

    //
    // Labels
    //
    const labelsEdit$: Observable<BUNWEBLabel> = (
      fromEvent(this.sock.ev, 'labels.edit') as Observable<BUNWEBLabel>
    ).pipe(share());
    this.events2.get(BUNWAEvents.LABEL_UPSERT).switch(
      labelsEdit$.pipe(
        exclude((data: BUNWEBLabel) => data.deleted),
        map(this.toLabel.bind(this)),
      ),
    );
    this.events2.get(BUNWAEvents.LABEL_DELETED).switch(
      labelsEdit$.pipe(
        filter((data: BUNWEBLabel) => data.deleted),
        map(this.toLabel.bind(this)),
      ),
    );
    const labelsAssociation$ = fromEvent(
      this.sock.ev,
      'labels.association',
    ).pipe(share());
    const labelsAssociationAdd$: Observable<ChatLabelAssociation> =
      labelsAssociation$.pipe(
        filter(({ type }: any) => type === 'add'),
        map((data) => data.association),
        filter(
          (association: any) => association.type === LabelAssociationType.Chat,
        ),
      );

    const labelsAssociationRemove$: Observable<ChatLabelAssociation> =
      labelsAssociation$.pipe(
        filter(({ type }: any) => type === 'remove'),
        map((data) => data.association),
        filter(
          (association: any) => association.type === LabelAssociationType.Chat,
        ),
      );
    this.events2
      .get(BUNWAEvents.LABEL_CHAT_ADDED)
      .switch(
        labelsAssociationAdd$.pipe(
          mergeMap(this.toLabelChatAssociation.bind(this)),
        ),
      );
    this.events2
      .get(BUNWAEvents.LABEL_CHAT_DELETED)
      .switch(
        labelsAssociationRemove$.pipe(
          mergeMap(this.toLabelChatAssociation.bind(this)),
        ),
      );
  }

  protected listenContactsUpdatePictureProfile() {
    this.sock.ev.on('contacts.update', async (updates) => {
      for (const update of updates) {
        if (update.imgUrl !== 'changed' || !update.id) {
          continue;
        }

        this.logger.debug({ jid: update.id }, 'Profile picture updated');
        const url = await this.refreshProfilePicture(update.id);
        if (isPnUser(update.id) || isLidUser(update.id)) {
          // update 123@c.us and 123 profiles as well
          const cus = toCusFormat(update.id);
          this.profilePictures.set(cus, url ?? null);
          const phone = update.id.split('@')[0];
          this.profilePictures.set(phone, url ?? null);
        }
      }
    });
  }

  /**
   * END - Methods for API
   */

  private processMessageReaction(message: any): WAMessageReaction | null {
    if (!message) return null;
    if (!message.message) return null;
    if (!message.message.reactionMessage) return null;

    const id = buildMessageId(message.key);
    const fromToParticipant = getFromToParticipant(message.key);
    const reactionMessage = message.message.reactionMessage;
    const messageId = buildMessageId(reactionMessage?.key);
    const source = this.getMessageSource(message.key.id);
    const reaction: WAMessageReaction = {
      id: id,
      timestamp: ensureNumber(message.messageTimestamp),
      from: toCusFormat(fromToParticipant.from),
      fromMe: message.key.fromMe,
      source: source,
      to: toCusFormat(fromToParticipant.to),
      participant: toCusFormat(fromToParticipant.participant),
      reaction: {
        text: reactionMessage.text,
        messageId: messageId,
      },
    };
    return reaction;
  }

  shouldProcessIncomingMessage(message: any): boolean {
    // if there is no text or media message
    if (!message) return false;
    // View-once (self-destructing) messages arrive with key.isViewOnce=true but
    // no message content (burned by sender). Allow them through so a webhook
    // is still fired with key/timestamp metadata.
    if (!message.message && !message.key?.isViewOnce) return false;
    // Ignore reactions, we have dedicated handler for that
    if (message.message?.reactionMessage) return false;
    // Ignore poll votes, we have dedicated handler for that
    if (message.message?.pollUpdateMessage) return false;
    // Ignore calls, we have dedicated handler for that
    if (message.message?.call?.callKey) return false;
    // Ignore revoke, we have a dedicated event for that
    if (
      message.message?.protocolMessage?.type ===
      proto.Message.ProtocolMessage.Type.REVOKE
    )
      return false;
    // Ignore edit, we have a dedicated event for that
    if (IsEditedMessage(message.message)) return false;
    // Ignore secret-encrypted message edits (mobile app format), dedicated handler routes them
    if (IsSecretEncryptedMessageEdit(message.message)) return false;

    // Ignore history sync notifications
    if (IsHistorySyncNotification(message.message)) return false;

    if (
      message.message?.protocolMessage?.type ===
      proto.Message.ProtocolMessage.Type.EPHEMERAL_SYNC_RESPONSE
    )
      return false;
    if (
      message.message?.protocolMessage?.type ===
      proto.Message.ProtocolMessage.Type
        .PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE
    )
      return false;

    const normalizedContent = normalizeMessageContent(message.message);
    const contentType = getContentType(normalizedContent);
    // Ignore device sent message
    if (contentType == 'deviceSentMessage') {
      return false;
    }
    const hasSomeContent = !!contentType;
    if (!hasSomeContent) {
      // Ignore key distribution messages
      if (message?.message?.senderKeyDistributionMessage) return false;
    }
    return true;
  }

  protected async tryDecryptBUNWEBSecretMessageEdit(
    editMessage: proto.IWebMessageInfo,
    sem: proto.Message.ISecretEncryptedMessage,
  ): Promise<string> {
    const targetKey = sem.targetMessageKey;
    const origMsgId = targetKey?.id;
    if (!origMsgId) {
      return '';
    }
    const jidsToTry = [targetKey.remoteJid, editMessage.key?.remoteJid].filter(
      (jid): jid is string => Boolean(jid),
    );
    let stored: proto.IWebMessageInfo | undefined;
    for (const jid of jidsToTry) {
      stored = await this.store?.loadMessage(jid, origMsgId);
      if (stored) {
        break;
      }
    }
    if (!stored) {
      this.logger.debug(
        { origMsgId: origMsgId },
        'BUNWEB message edit decrypt: original message not found in store',
      );
      return '';
    }
    const secretBytes =
      normalizeMessageContent(stored.message)?.messageContextInfo
        ?.messageSecret ?? stored.message?.messageContextInfo?.messageSecret;
    if (!secretBytes || secretBytes.length !== 32) {
      this.logger.debug(
        { origMsgId: origMsgId },
        'BUNWEB message edit decrypt: missing messageSecret on original',
      );
      return '';
    }
    const origSecret = Buffer.from(secretBytes);
    const encPayload = sem.encPayload ? Buffer.from(sem.encPayload) : null;
    const encIv = sem.encIv ? Buffer.from(sem.encIv) : null;
    if (!encPayload || !encIv) {
      return '';
    }
    const editInfo = {
      Chat: editMessage.key?.remoteJid ?? undefined,
      Sender:
        editMessage.key?.participant ||
        (editMessage.key?.fromMe ? undefined : editMessage.key?.remoteJid) ||
        undefined,
    };
    const modificationSenderJid = jidToNonAD(editInfo.Sender || '');
    const primaryOrig = getOrigSenderJidForMsgSecret(editInfo, {
      fromMe: targetKey.fromMe ?? undefined,
      remoteJID: targetKey.remoteJid ?? undefined,
      participant: targetKey.participant ?? undefined,
    });
    const candidates: string[] = [primaryOrig];
    const remoteNonAD = targetKey.remoteJid
      ? jidToNonAD(targetKey.remoteJid)
      : '';
    if (remoteNonAD && !candidates.includes(remoteNonAD)) {
      candidates.push(remoteNonAD);
    }
    const participantNonAD = targetKey.participant
      ? jidToNonAD(targetKey.participant)
      : '';
    if (participantNonAD && !candidates.includes(participantNonAD)) {
      candidates.push(participantNonAD);
    }
    let lastErr: unknown;
    for (const origSenderJid of candidates) {
      try {
        const decoded = decryptSecretEncryptedMessageEditProto({
          encPayload: encPayload,
          encIv: encIv,
          origMsgId: origMsgId,
          origSenderJid: origSenderJid,
          modificationSenderJid: modificationSenderJid,
          origMsgSecret: origSecret,
        });
        const text = extractBody(decoded) || '';
        if (text) {
          return text;
        }
      } catch (err: any) {
        lastErr = err;
      }
    }
    this.logger.debug(
      { err: lastErr, origMsgId: origMsgId, candidates: candidates },
      'BUNWEB message edit decrypt: AES-GCM or protobuf decode failed',
    );
    return '';
  }

  protected async processIncomingMessage(
    message: any,
    downloadMedia: boolean | undefined,
  ): Promise<WAMessage | null> {
    // Filter
    if (!this.shouldProcessIncomingMessage(message)) {
      return null;
    }
    // Convert
    const wamessage = this.toWAMessageSafe(message);
    if (!wamessage) {
      return null;
    }
    // Media
    if (downloadMedia && wamessage.hasMedia) {
      wamessage.media = await this.downloadMediaSafe(message);
      // `toWAMessage` reads the URL off the raw proto, which never carries a
      // stored `media` object, so mediaUrl stayed undefined even when the file
      // was saved. Consumers that only read mediaUrl (the Chatwoot bridge)
      // then dropped the attachment. Set it from the download result.
      wamessage.mediaUrl = wamessage.media?.url;
    }

    if (downloadMedia && wamessage.replyTo?.hasMedia) {
      const mediaContent = extractMediaContent(wamessage.replyTo._data);
      const m = {
        message: wamessage.replyTo._data,
        key: {
          id:
            wamessage.replyTo.id ||
            mediaContent.fileSha256 ||
            mediaContent.fileEncSha256 ||
            mediaContent.mediaKeyTimestamp,
          remoteJid: message.key.remoteJid,
        },
      };
      wamessage.replyTo.media = await this.downloadMediaSafe(m);
    }
    return wamessage;
  }

  protected toWAMessageSafe(message: any): WAMessage | null {
    try {
      return this.toWAMessage(message);
    } catch (error) {
      this.logger.error('Failed to process incoming message');
      this.logger.error(error);
      return null;
    }
  }

  protected toWAMessage(message: any): WAMessage {
    const fromToParticipant = getFromToParticipant(message.key);
    const id = buildMessageId(message.key);
    const body = extractBody(message.message);
    const replyTo = this.extractReplyTo(message.message);
    const ack = message.ack || StatusToAck(message.status);
    const mediaContent = extractMediaContent(message.message);
    const source = this.getMessageSource(message.key.id);
    const waproto = message.message;
    return {
      id: id,
      timestamp: ensureNumber(message.messageTimestamp),
      from: toCusFormat(fromToParticipant.from),
      fromMe: message.key.fromMe,
      source: source,
      body: body || null,
      to: toCusFormat(fromToParticipant.to),
      participant: toCusFormat(fromToParticipant.participant),
      // Message kind and commerce payloads, so REST and webhook consumers can
      // branch on an order or product without decoding _data.
      type: extractMessageType(message.message),
      order: extractOrder(message.message),
      product: extractProduct(message.message),
      // Media
      hasMedia: Boolean(mediaContent),
      media: null,
      mediaUrl: message.media?.url,
      // @ts-ignore
      ack: ack,
      // @ts-ignore
      ackName: WAMessageAck[ack] || ACK_UNKNOWN,
      location: extractWALocation(waproto),
      vCards: extractVCards(waproto),
      replyTo: replyTo,
      reactions: message.reactions || [],
      interactive: extractInteractiveReply(message.message),
      // WhatsApp username addressing: the protocol attaches the handle to a
      // message key as `remoteJidUsername` (1:1) or `participantUsername`
      // (group participant). Surface it instead of dropping it.
      username: message.key.remoteJidUsername ?? message.key.participantUsername ?? null,
      _data: message,
    };
  }

  protected extractReplyTo(message: any): ReplyToMessage | null {
    if (!message) return null;
    const msgType = getContentType(message);
    if (!msgType) return null;
    const contextInfo = message[msgType]?.contextInfo;
    if (!contextInfo) {
      return null;
    }
    const quotedMessage = contextInfo.quotedMessage;
    if (!quotedMessage) {
      return null;
    }
    const body = extractBody(quotedMessage);
    const mediaContent = extractMediaContent(quotedMessage);
    return {
      id: contextInfo.stanzaId,
      participant: toCusFormat(contextInfo.participant),
      body: body,
      // Media
      hasMedia: Boolean(mediaContent),
      media: null,
      // Data
      _data: quotedMessage,
    };
  }

  protected toWAContact(contact: Contact) {
    contact.id = toCusFormat(contact.id);
    // @ts-ignore
    contact.pushname = contact.notify;
    // @ts-ignore
    delete contact.notify;
    return contact;
  }

  protected convertMessageUpdateToMessageAck(event: any): WAMessageAckBody {
    const message = event;
    const fromToParticipant = getFromToParticipant(message.key);
    const id = buildMessageId(message.key);
    const ack = StatusToAck(message.update.status);
    const body: WAMessageAckBody = {
      id: id,
      from: toCusFormat(fromToParticipant.from),
      to: toCusFormat(fromToParticipant.to),
      participant: toCusFormat(fromToParticipant.participant),
      fromMe: message.key.fromMe,
      ack: ack,
      ackName: WAMessageAck[ack] || ACK_UNKNOWN,
    };
    return body;
  }

  protected convertMessageReceiptUpdateToMessageAck(event: any): WAMessageAckBody {
    const fromToParticipant = getFromToParticipant(event.key);

    const receipt = event.receipt;
    let ack: WAMessageAck = WAMessageAck.DEVICE;
    if (receipt.receiptTimestamp) {
      ack = WAMessageAck.SERVER;
    } else if (receipt.playedTimestamp) {
      ack = WAMessageAck.PLAYED;
    } else if (receipt.readTimestamp) {
      ack = WAMessageAck.READ;
    }

    const key = { ...event.key };
    if (key.fromMe) {
      key.participant = this.getSessionMeInfo()?.id;
    } else {
      key.participant = event.receipt.userJid;
    }
    const id = buildMessageId(key);

    const body: WAMessageAckBody = {
      id: id,
      from: toCusFormat(fromToParticipant.from),
      to: toCusFormat(fromToParticipant.to),
      participant: toCusFormat(fromToParticipant.participant),
      fromMe: event.key.fromMe,
      ack: ack,
      ackName: WAMessageAck[ack] || ACK_UNKNOWN,
      _data: event,
    };
    return body;
  }

  protected async handleMessagesUpdatePollVote(event: any) {
    const { key, update } = event;
    const pollUpdates = update?.pollUpdates;
    if (!pollUpdates) {
      return;
    }

    const pollCreationMessageKey = key;
    const pkey = { ...key };
    pkey.remoteJid = null; // try to find message creation by id only
    const pollCreationMessage = await this.getMessage(pkey);
    if (!pollCreationMessage) {
      this.logger.warn(
        { pollCreationMessageKey },
        'poll creation message not found, cannot aggregate votes',
      );
      return;
    }
    // Handle updates one by one, so we can get Vote Message for the specific vote
    for (const pollUpdate of pollUpdates) {
      const votes = getAggregateVotesInPollMessage({
        message: pollCreationMessage,
        pollUpdates: [pollUpdate],
      });

      // Get selected options for the author
      const selectedOptions = [];
      for (const voteAggregation of votes) {
        for (const voter of voteAggregation.voters) {
          if (voter === getKeyAuthor(pollUpdate.pollUpdateMessageKey)) {
            selectedOptions.push(voteAggregation.name);
          }
        }
      }

      // Build payload and call the handler
      const voteDestination = getDestination(pollUpdate.pollUpdateMessageKey);
      const pollVote: PollVote = {
        ...voteDestination,
        selectedOptions: selectedOptions,
        timestamp: ensureNumber(pollUpdate.senderTimestampMs),
      };
      const payload: PollVotePayload = {
        vote: pollVote,
        poll: getDestination(pollCreationMessageKey),
      };
      return payload;
    }
  }

  protected async handleMessageUpsertPollVoteFailed(message: any) {
    const pollUpdateMessage = message.message?.pollUpdateMessage;
    if (!pollUpdateMessage) {
      return;
    }
    const pollCreationMessageKey = pollUpdateMessage.pollCreationMessageKey;
    const pkey = { ...pollCreationMessageKey };
    pkey.remoteJid = null; // try to find message creation by id only
    const pollCreationMessage = await this.getMessage(pkey);
    if (pollCreationMessage) {
      // We found message, so later the engine will issue a message.update message
      return;
    }

    // We didn't find the creation message, so send failed one
    const pollUpdateMessageKey = message.key;
    const voteDestination = getDestination(pollUpdateMessageKey);
    const pollVote: PollVote = {
      ...voteDestination,
      selectedOptions: [],
      // change to below line when the PR merged, so we have the same timestamps
      // https://github.com/WhiskeySockets/Baileys/pull/348
      // Or without toNumber() - it depends on the PR above
      // timestamp: pollUpdateMessage.senderTimestampMs.toNumber()
      timestamp: ensureNumber(message.messageTimestamp),
    };
    const payload: PollVotePayload = {
      vote: pollVote,
      poll: getDestination(pollCreationMessageKey),
    };
    return payload;
  }

  private toCallData(call: WACallEvent): CallData {
    // call.date can be either string 2024-07-18T09:45:55.000Z or Date
    const date = new Date(call.date);
    // convert to timestamp in seconds
    const timestamp: number = date.getTime() / 1000;
    return {
      id: call.id,
      from: toCusFormat(call.from),
      timestamp: timestamp,
      isVideo: call.isVideo ?? false,
      isGroup: call.isGroup ?? false,
      _data: call,
    };
  }

  private toWahaPresences(
    remoteJid: string,
    storedPresences: { [participant: string]: PresenceData },
  ): BUNWAChatPresences {
    const presences: BUNWAPresenceData[] = [];
    for (const participant in storedPresences) {
      const data: PresenceData = storedPresences[participant];
      const lastKnownPresence =
        (PresenceStatuses as Record<string, BUNWAPresenceStatus>)[data.lastKnownPresence] ??
        data.lastKnownPresence;
      const presence: BUNWAPresenceData = {
        participant: toCusFormat(participant),
        // @ts-ignore
        lastKnownPresence: lastKnownPresence,
        lastSeen: data.lastSeen || null,
      };
      presences.push(presence);
    }
    const chatId = toCusFormat(remoteJid);
    return { id: chatId, presences: presences };
  }

  protected async downloadMediaSafe(message: any): Promise<WAMedia | null> {
    try {
      return await this.downloadMedia(message);
    } catch (e: any) {
      this.logger.error('Failed when tried to download media for a message');
      this.logger.error(e, e.stack);
    }
    return null;
  }

  protected async downloadMedia(message: any): Promise<WAMedia | null> {
    let processor: IMediaEngineProcessor<any> = new BUNWEBEngineMediaProcessor(
      this,
      this.loggerBuilder,
    );
    processor = new LottieMediaProcessorWrapper(processor, this.logger);
    return this.mediaManager.processMedia(processor, message, this.name);
  }

  protected async getMessageOptions(request: {
    id?: string;
    chatId: string;
    reply_to?: string;
  }) {
    const jid = toJID(request.chatId);

    let quoted;
    if (request.reply_to) {
      const key = parseMessageIdSerialized(request.reply_to, true);
      quoted = await this.store.loadMessage(jid, key.id);
    }
    const chat = await this.store.getChat(jid);
    const messageId = request.id ? request.id : this.generateMessageID();
    this.saveSentMessageId(messageId);
    return {
      quoted: quoted,
      ephemeralExpiration: chat?.ephemeralExpiration ?? undefined,
      messageId: messageId,
    };
  }

  /**
   * The `linkPreview` value handed to Baileys with a text message.
   *  - false: the caller turned previews off.
   *  - a preview object: built here (see core/utils/link-preview.ts), because
   *    Baileys' own builder needs the `link-preview-js` package, which is not
   *    installed, so it silently produced nothing.
   *  - null: no URL or nothing to show. null (not undefined) also stops Baileys
   *    retrying through that missing package and logging a warning per send.
   */
  protected async resolveLinkPreview(
    text: string | undefined,
    request: { linkPreview?: boolean; linkPreviewHighQuality?: boolean },
    extra: BuildLinkPreviewOptions = {},
  ): Promise<false | LinkPreviewInfo | null> {
    if (request.linkPreview === false) {
      return false;
    }
    if (!text) {
      return null;
    }
    return buildLinkPreview(text, {
      highQuality: request.linkPreviewHighQuality === true,
      upload: this.sock?.waUploadToServer,
      logger: this.logger,
      ...extra,
    });
  }

  protected generateMessageID() {
    const id = generateMessageIDV2(this.sock.user?.id);
    this.saveSentMessageId(id);
    return id;
  }
}

function hasPath(url: string) {
  if (!url) {
    return false;
  }
  try {
    const urlObj = new URL(url);
    return urlObj.pathname !== '/';
  } catch (error) {
    return false;
  }
}

export class BUNWEBEngineMediaProcessor implements IMediaEngineProcessor<any> {
  private readonly logger: ILogger;

  constructor(
    public session: WhatsappSessionBunWebCore,
    loggerBuilder: LoggerBuilder,
  ) {
    this.logger = loggerBuilder.child({
      name: BUNWEBEngineMediaProcessor.name,
    }) as unknown as ILogger;
  }

  hasMedia(message: any): boolean {
    return Boolean(extractMediaContent(message.message));
  }

  getMessageId(message: any): string {
    return message.key.id;
  }

  getChatId(message: any): string {
    return toCusFormat(message.key.remoteJid);
  }

  getMimetype(message: any): string {
    const content = extractMediaContent(message.message);
    return content.mimetype;
  }

  async getMediaBuffer(message: any): Promise<Buffer | null> {
    const content = extractMediaContent(message.message);
    const url = content.url;
    // Fix Stickers
    // https://github.com/devlikeapro/waha/issues/504
    // Set it to null so the engine handles it right
    if (!hasPath(url)) {
      content.url = null;
    }
    // Fix Newsletter
    // directPath has the unencrypted path
    if (isJidNewsletter(message.key.remoteJid) && content.directPath) {
      content.url = null;
    }

    // Use 'stream' mode instead of 'buffer' to fix 0-byte audio files
    // 'buffer' mode silently returns empty buffer for audio/voice messages
    // See: https://github.com/devlikeapro/waha/issues/1996
    const stream = await downloadMediaMessage(
      message,
      'stream',
      {},
      {
        logger: this.logger,
        reuploadRequest: this.session.sock.updateMediaMessage,
      },
    ).finally(() => {
      // Set url back in case we removed it
      content.url = url;
    });
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  getFilename(message: any): string | null {
    const content = extractMessageContent(message.message);
    return content?.documentMessage?.fileName || null;
  }
}

export const ALL_JID = 'all@s.whatsapp.net';

/**
 * Build WAHA message id from engine one
 * {id: "AAA", remoteJid: "11111111111@s.whatsapp.net", "fromMe": false}
 * false_11111111111@c.us_AA
 */
export function buildMessageId({
  id,
  remoteJid,
  fromMe,
  participant,
}: WAMessageKey) {
  const chatId = toCusFormat(remoteJid);
  const parts = [fromMe || false, chatId, id];
  if (participant) {
    parts.push(toCusFormat(participant));
  }
  return parts.join('_');
}

/**
 * Resolve one entry of a participants payload into a Baileys user JID. The API
 * contract is a list of chat ids (15551234567 or 15551234567@c.us); objects
 * carrying an `id` are accepted too. A malformed entry is a bad request rather
 * than a silent undefined participant, which Baileys would put into the group
 * IQ and which WhatsApp answers with a malformed metadata response.
 */
function toParticipantJid(participant: unknown): string {
  const id = participantId(participant);
  if (!id) {
    throw new BadRequestException(
      'Each group participant must be a chat id like 15551234567@c.us, or an object with an id field.',
    );
  }
  return toJID(id);
}

function isMine(message: any) {
  return message?.key?.fromMe;
}

function isNotMine(message: any) {
  return !message?.key?.fromMe;
}

function isAckUpdateMessageEvent(event: any) {
  return event?.update.status != null;
}

export function getFromToParticipant(key: any) {
  const isGroupMessage = Boolean(key.participant);
  let participant: string | undefined;
  let to: string | undefined;
  if (isGroupMessage) {
    participant = key.participant;
    to = key.remoteJid;
  }
  const from = key.remoteJid;
  return {
    from: from,
    to: to,
    participant: participant,
  };
}

function getTo(key: any, meId = undefined) {
  // For group - always to group JID
  const isGroupMessage = Boolean(key.participant);
  if (isGroupMessage) {
    return key.remoteJid;
  }
  if (key.fromMe) {
    return key.remoteJid;
  }
  return meId || 'me';
}

function getFrom(key: any, meId: any) {
  // For group - always from participant
  const isGroupMessage = Boolean(key.participant);
  if (isGroupMessage) {
    return key.participant;
  }
  if (key.fromMe) {
    return meId || 'me';
  }
  return key.remoteJid;
}

export function getDestination(key: any, meId = undefined): MessageDestination {
  return {
    id: buildMessageId(key),
    to: toCusFormat(getTo(key, meId)),
    from: toCusFormat(getFrom(key, meId)),
    fromMe: key.fromMe,
  };
}

/**
 * Extract the structured selection from an interactive reply (button tap,
 * list row pick or native-flow response). Complements extractBody(), which
 * keeps supplying the display text for the plain body field.
 */
export function extractInteractiveReply(
  message: any,
): WAMessageInteractiveReply | null {
  if (!message) {
    return null;
  }
  const content = extractMessageContent(message);
  if (!content) {
    return null;
  }

  // Verified live: a tap on a native-flow quick_reply arrives as
  // templateButtonReplyMessage {selectedId, selectedDisplayText,
  // contextInfo.stanzaId}.
  const templateReply = content.templateButtonReplyMessage;
  if (templateReply) {
    return {
      type: 'button',
      selectedId: templateReply.selectedId ?? null,
      selectedText: templateReply.selectedDisplayText ?? null,
      repliedToMessageId: templateReply.contextInfo?.stanzaId ?? null,
    };
  }

  const buttonsResponse = content.buttonsResponseMessage;
  if (buttonsResponse) {
    return {
      type: 'button',
      selectedId: buttonsResponse.selectedButtonId ?? null,
      selectedText: buttonsResponse.selectedDisplayText ?? null,
      repliedToMessageId: buttonsResponse.contextInfo?.stanzaId ?? null,
    };
  }

  const listResponse = content.listResponseMessage;
  if (listResponse) {
    return {
      type: 'list',
      selectedId: listResponse.singleSelectReply?.selectedRowId ?? null,
      selectedText: listResponse.title ?? null,
      repliedToMessageId: listResponse.contextInfo?.stanzaId ?? null,
    };
  }

  // Taps on native-flow buttons and single_select rows answer with
  // interactiveResponseMessage; the selection id hides inside the JSON
  // paramsJson payload.
  const flowResponse = content.interactiveResponseMessage;
  if (flowResponse) {
    let selectedId: string | null = null;
    let selectedText: string | null = null;
    const params = flowResponse.nativeFlowResponseMessage?.paramsJson;
    if (typeof params === 'string') {
      try {
        const parsed = JSON.parse(params);
        selectedId = parsed?.id ?? parsed?.selectedId ?? null;
        selectedText = parsed?.display_text ?? parsed?.title ?? null;
      } catch {
        // Malformed paramsJson — fall back to the body text below.
      }
    }
    if (selectedId === null && selectedText === null) {
      selectedText = flowResponse.body?.text ?? null;
    }
    return {
      type: 'flow',
      selectedId,
      selectedText,
      repliedToMessageId: flowResponse.contextInfo?.stanzaId ?? null,
    };
  }

  return null;
}

export function extractBody(message: any): string | null {
  if (!message) {
    return null;
  }
  const content = extractMessageContent(message);
  if (!content) {
    return null;
  }
  let body = content.conversation || null;
  if (!body) {
    // Some of the messages have no conversation, but instead have text in extendedTextMessage
    // https://github.com/devlikeapro/waha/issues/90
    body = content.extendedTextMessage?.text ?? null;
  }
  if (!body) {
    // Populate from caption
    const mediaContent = extractMediaContent(content);
    // @ts-ignore - AudioMessage doesn't have caption field
    body = mediaContent?.caption;
  }
  if (!body && content.protocolMessage?.editedMessage) {
    body = extractBody(content.protocolMessage.editedMessage);
  }
  if (!body && content.associatedChildMessage?.message) {
    body = extractBody(content.associatedChildMessage.message);
  }
  // Response for buttons
  if (!body) {
    body = content.templateButtonReplyMessage?.selectedDisplayText ?? null;
  }
  if (!body) {
    body = content.buttonsResponseMessage?.selectedDisplayText ?? null;
  }

  // List message
  if (!body) {
    const type = getContentType(content);
    if (type == 'listMessage') {
      const list = content.listMessage;
      const parts = [list?.title, list?.description, list?.footerText];
      body = parts.filter(Boolean).join('\n');
    } else if (type === 'listResponseMessage') {
      const response = content.listResponseMessage;
      const parts = [response?.title, response?.description];
      body = parts.filter(Boolean).join('\n');
    }
  }

  // Replies to interactive messages (buttons and single_select lists sent as
  // native flow). WhatsApp answers with interactiveResponseMessage, carrying
  // either body.text or a paramsJson payload naming the tapped button or row.
  if (!body) {
    const interactive = (content as any).interactiveResponseMessage;
    if (interactive) {
      let selected: string | undefined;
      const params = interactive?.nativeFlowResponseMessage?.paramsJson;
      if (typeof params === 'string') {
        try {
          const parsed = JSON.parse(params);
          selected = parsed?.id ?? parsed?.selectedId ?? parsed?.title ?? parsed?.display_text;
        } catch {
          selected = undefined;
        }
      }
      body = selected ?? interactive?.body?.text ?? params ?? null;
    }
  }

  // Interactive messages themselves (the buttons and lists this API sends):
  // the visible text is the header title, body and footer.
  if (!body) {
    const interactive = (content as any).interactiveMessage;
    if (interactive) {
      const parts = [interactive.header?.title, interactive.body?.text, interactive.footer?.text];
      body = parts.filter(Boolean).join('\n') || null;
    }
  }

  return body;
}

/** Proto values can be number, Long or string; normalise to a number. */
function toOptionalNumber(value: any): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Canonical WhatsApp message kind for webhook filters and API consumers.
 * Values match MESSAGE_TYPES in src/common/security/webhook-filters.ts. The
 * commerce kinds (order, product) are named here so a workflow can branch on
 * them without decoding the raw `_data` proto.
 */
export function extractMessageType(message: any): string {
  const content = extractMessageContent(message);
  if (!content) {
    return 'unknown';
  }
  const type = getContentType(content);
  switch (type) {
    case 'conversation':
    case 'extendedTextMessage':
      return 'text';
    case 'imageMessage':
      return 'image';
    case 'videoMessage':
      return 'video';
    case 'audioMessage':
      return content.audioMessage?.ptt ? 'voice' : 'audio';
    case 'documentMessage':
    case 'documentWithCaptionMessage':
      return 'document';
    case 'stickerMessage':
      return 'sticker';
    case 'locationMessage':
    case 'liveLocationMessage':
      return 'location';
    case 'contactMessage':
    case 'contactsArrayMessage':
      return 'contact';
    case 'buttonsResponseMessage':
    case 'templateButtonReplyMessage':
    case 'interactiveResponseMessage':
      return 'buttons_response';
    case 'listResponseMessage':
      return 'list_response';
    case 'pollCreationMessage':
    case 'pollCreationMessageV2':
    case 'pollCreationMessageV3':
      return 'poll';
    case 'pollUpdateMessage':
      return 'poll_vote';
    case 'reactionMessage':
      return 'reaction';
    case 'orderMessage':
      return 'order';
    case 'productMessage':
      return 'product';
    default:
      return 'unknown';
  }
}

/** Parses an inbound orderMessage into the shape exposed on WAMessage.order. */
export function extractOrder(message: any): WAMessageOrder | null {
  const content = extractMessageContent(message);
  const order = content?.orderMessage;
  if (!order) {
    return null;
  }
  const status =
    order.status != null
      ? proto.Message.OrderMessage.OrderStatus[order.status] ?? String(order.status)
      : null;
  const surface =
    order.surface != null
      ? proto.Message.OrderMessage.OrderSurface[order.surface] ?? String(order.surface)
      : null;
  const total = toOptionalNumber(order.totalAmount1000);
  return {
    orderId: order.orderId ?? null,
    itemCount: toOptionalNumber(order.itemCount),
    status: status,
    surface: surface,
    message: order.message ?? null,
    orderTitle: order.orderTitle ?? null,
    sellerJid: order.sellerJid ? toCusFormat(order.sellerJid) : null,
    token: order.token ?? null,
    // totalAmount1000 stores the decimal amount multiplied by 1000.
    totalAmount: total !== null ? total / 1000 : null,
    currencyCode: order.totalCurrencyCode ?? null,
    messageVersion: toOptionalNumber(order.messageVersion),
    catalogType: order.catalogType ?? null,
  };
}

/** Parses an inbound productMessage into the shape exposed on WAMessage.product. */
export function extractProduct(message: any): WAMessageProduct | null {
  const content = extractMessageContent(message);
  const product = content?.productMessage;
  if (!product) {
    return null;
  }
  const snapshot = product.product;
  const price = toOptionalNumber(snapshot?.priceAmount1000);
  const salePrice = toOptionalNumber(snapshot?.salePriceAmount1000);
  return {
    productId: snapshot?.productId ?? null,
    title: snapshot?.title ?? null,
    description: snapshot?.description ?? null,
    currencyCode: snapshot?.currencyCode ?? null,
    // *Amount1000 stores the decimal amount multiplied by 1000.
    price: price !== null ? price / 1000 : null,
    salePrice: salePrice !== null ? salePrice / 1000 : null,
    retailerId: snapshot?.retailerId ?? null,
    url: snapshot?.url ?? null,
    businessOwnerJid: product.businessOwnerJid
      ? toCusFormat(product.businessOwnerJid)
      : null,
    body: product.body ?? null,
    footer: product.footer ?? null,
  };
}
