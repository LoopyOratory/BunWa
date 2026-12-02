export class BunwebConfig {
  store?: {
    enabled?: boolean;
    fullSync?: boolean;
  };
  markOnline?: boolean;
}

export class GowsConfig {
  storage?: {
    messages?: boolean;
    groups?: boolean;
    chats?: boolean;
    labels?: boolean;
  };
}

export class WebjsPairingConfig {
  phoneNumber!: string;
  showNotification?: boolean;
  intervalMs?: number;
}

export class WebjsConfig {
  tagsEventsOn?: boolean;
  authTimeout?: number;
  /**
   * Start the session in phone-number pairing mode instead of QR mode.
   * whatsapp-web.js must begin in this mode: requesting a code after the QR
   * flow has started leaves the socket rotating QR refs and WhatsApp rejects
   * the code ("Couldn't link device").
   */
  pairWithPhoneNumber?: WebjsPairingConfig;
}

export class ClientSessionConfig {
  deviceName?: string;
  browserName?: string;
}

export class ProxyConfig {
  server!: string;
  username?: string;
  password?: string;
}

export class IgnoreConfig {
  status?: boolean;
  groups?: boolean;
  channels?: boolean;
  broadcast?: boolean;
}

import type { WebhookFilters } from '../common/security/webhook-filters';

export class WebhookConfig {
  id?: string;
  enabled?: boolean;
  method?: string;
  url!: string;
  events!: string[];
  hmac?: {
    key?: string;
  };
  retries?: {
    attempts?: number;
    delaySeconds?: number;
    policy?: string;
  };
  customHeaders?: Array<{
    name: string;
    value: string;
  }>;
  filters?: WebhookFilters;
}

export class McpConfig {
  enabled?: boolean;
  allowedTools?: string[];
  deniedTools?: string[];
  destructiveOps?: boolean;
  /** Agent-only: WhatsApp session bound to this agent's scoped tools. */
  session?: string;
  apiKeyHash?: string;  // SHA-256 of per-session MCP key (sk_mcp_...)
  /** AES-GCM sealed copy for the admin "view key" action. */
  apiKeyCiphertext?: string;
  apiKeyPrefix?: string;
  apiKeyCreatedAt?: string;
}

/**
 * A per-session REST API key. The plaintext (`sk_ses_...`) is returned once at
 * creation and never stored; only its SHA-256 `keyHash` lives here. `actions`
 * is the allowlist of `Action` values the key may use on its own session.
 */
export class RestApiKeyRecord {
  id!: string;
  session!: string;
  name!: string;
  keyHash!: string;
  /** AES-GCM sealed copy for the admin "view key" action. */
  keyCiphertext?: string;
  prefix!: string;
  actions!: string[];
  createdAt!: string;
  lastUsedAt?: string;
  revokedAt?: string;
}

export class SessionConfig {
  webhooks?: WebhookConfig[];
  metadata?: Record<string, any>;
  engine?: string;
  /** Auto-start this session when the server boots. */
  autoStart?: boolean;
  proxy?: ProxyConfig;
  debug?: {
    mode?: boolean;
  };
  ignore?: IgnoreConfig;
  client?: ClientSessionConfig;
  bunweb?: BunwebConfig;
  gows?: GowsConfig;
  webjs?: WebjsConfig;
  mcp?: McpConfig;
  /** Per-session REST API keys (hashes only, plaintext never stored). */
  restApiKeys?: RestApiKeyRecord[];
}

export class MeInfo {
  id!: string;
  lid?: string;
  jid?: string;
  pushName?: string;
  /** WhatsApp Business accounts don't expose calling on WhatsApp Web. */
  isBusiness?: boolean;
  isEnterprise?: boolean;
}

export class SessionDTO {
  name!: string;
  status!: string;
  config?: SessionConfig;
}

export class SessionInfo extends SessionDTO {
  me?: MeInfo;
  assignedWorker?: string;
  presence?: any;
  timestamps!: {
    activity?: number;
  };
}

export class SessionDetailedInfo extends SessionInfo {
  engine?: string;
}
