/**
 * Webhook Delivery — overhauled with SSRF protection, HMAC signing, filters, idempotency.
 * Ported features from OpenWA + improved retry logic.
 */

import { injectable, inject, container } from 'tsyringe';
import { WhatsappConfigService } from '../config.service';
import { resolveAndPinFetch, isSsrfProtectionEnabled, resolveSafeFetchTarget, SsrfBlockedError } from '../common/security/ssrf-guard';
import { generateWebhookSignature, generateIdempotencyKey } from '../common/security/webhook-signing';
import { evaluateFilters, type WebhookFilters, type LidResolver } from '../common/security/webhook-filters';
import { AuditService, AuditAction } from './audit/audit.service';
import pino from 'pino';
import { randomBytes } from 'crypto';

export interface DeliveryResult {
  ok: boolean;
  statusCode?: number;
  error?: string;
}

interface WebhookPayload {
  event: string;
  session: string;
  timestamp: number;
  data: any;
}

interface WebhookConfig {
  url: string;
  method?: string;
  secret?: string;
  retries?: number;
  retryDelayMs?: number;
  /** How the wait grows between attempts. Default: exponential. */
  retryPolicy?: string;
  customHeaders?: Record<string, string>;
  filters?: WebhookFilters;
}

/**
 * Wait before retry number `attempt + 1`: constant keeps the base delay,
 * linear grows it by one base step per attempt, exponential doubles it.
 * A little jitter keeps many failing webhooks from retrying in lockstep.
 */
export function retryDelay(policy: string | undefined, attempt: number, baseMs: number): number {
  const jitter = Math.random() * 100;
  switch (policy) {
    case 'constant':
      return baseMs + jitter;
    case 'linear':
      return baseMs * (attempt + 1) + jitter;
    default:
      return Math.pow(2, attempt) * baseMs + jitter;
  }
}

/**
 * The webhook target as recorded in the audit log: origin and path only.
 * Credentials, query strings and fragments are dropped, since they often
 * carry tokens.
 */
export function webhookUrlLabel(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return 'invalid URL';
  }
}

function withoutContentType(headers: Record<string, string>): Record<string, string> {
  const { 'Content-Type': _contentType, ...rest } = headers;
  return rest;
}

@injectable()
export class WebhookDelivery {
  private logger: pino.Logger;

  constructor(
    @inject(WhatsappConfigService) private config: WhatsappConfigService,
  ) {
    this.logger = pino({ name: 'WebhookDelivery' });
  }

  /**
   * Send an event to the configured webhook URL.
   * Features: SSRF protection, HMAC signing, idempotency keys, filters, custom headers, retry.
   */
  async deliver(
    payload: WebhookPayload,
    webhookConfig?: WebhookConfig,
    resolveLid?: LidResolver,
  ): Promise<DeliveryResult> {
    const url = webhookConfig?.url || this.config.getWebhookUrl();
    if (!url) return { ok: false, error: 'No webhook URL configured' };

    // Apply webhook filters — skip if filters don't match
    if (webhookConfig?.filters) {
      if (!evaluateFilters(webhookConfig.filters, payload.event, payload.data, resolveLid)) {
        this.logger.debug(`Webhook filtered out: ${payload.event} for ${payload.session}`);
        return { ok: true };
      }
    }

    const maxRetries = webhookConfig?.retries ?? 3;
    const retryDelayMs = webhookConfig?.retryDelayMs ?? 100;
    const deliveryId = randomBytes(16).toString('hex');
    const idempotencyKey = generateIdempotencyKey(payload.event, payload.session, payload.data);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const bodyStr = JSON.stringify(payload);

        // SSRF protection
        if (isSsrfProtectionEnabled()) {
          await resolveSafeFetchTarget(url);
        }

        // Build headers
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-BUNWA-Event': payload.event,
          'X-BUNWA-Session': payload.session,
          'X-BUNWA-Timestamp': String(payload.timestamp),
          'X-BUNWA-Delivery-Id': deliveryId,
          'X-BUNWA-Idempotency-Key': idempotencyKey,
          'X-BUNWA-Retry-Count': String(attempt),
        };

        // HMAC signing
        if (webhookConfig?.secret) {
          headers['X-BUNWA-Signature'] = generateWebhookSignature(bodyStr, webhookConfig.secret);
        }

        // Custom headers (system headers take precedence)
        if (webhookConfig?.customHeaders) {
          for (const [key, value] of Object.entries(webhookConfig.customHeaders)) {
            if (!key.startsWith('X-BUNWA-') && key !== 'Content-Type') {
              headers[key] = value;
            }
          }
        }

        const httpMethod = (webhookConfig?.method || 'POST').toUpperCase();
        const isGet = httpMethod === 'GET';
        const fetchUrl = isGet ? `${url}?payload=${encodeURIComponent(bodyStr)}` : url;

        const res: any = await resolveAndPinFetch(fetchUrl, {
          method: httpMethod,
          // A GET has no body, but still carries the signature and custom headers.
          headers: isGet ? withoutContentType(headers) : headers,
          body: isGet ? undefined : bodyStr,
          signal: AbortSignal.timeout(10_000),
        });

        if (res.ok) {
          this.logger.debug(`Webhook delivered: ${payload.event} for ${payload.session} (${deliveryId})`);
          container.resolve(AuditService).logInfo(AuditAction.WEBHOOK_TRIGGERED, {
            sessionName: payload.session,
            statusCode: res.status,
            metadata: { event: payload.event, url: webhookUrlLabel(url), deliveryId },
          });
          return { ok: true, statusCode: res.status };
        }

        if (res.status >= 500 && attempt < maxRetries) {
          const delay = retryDelay(webhookConfig?.retryPolicy, attempt, retryDelayMs);
          await Bun.sleep(delay);
          continue;
        }

        this.logger.error(`Webhook delivery failed: ${payload.event} for ${payload.session} — HTTP ${res.status}`);
        container.resolve(AuditService).logWarn(AuditAction.WEBHOOK_FAILED, {
          sessionName: payload.session,
          statusCode: res.status,
          errorMessage: `HTTP ${res.status}`,
          metadata: { event: payload.event, url: webhookUrlLabel(url), deliveryId },
        });
        return { ok: false, statusCode: res.status, error: `HTTP ${res.status}` };
      } catch (error: any) {
        if (error instanceof SsrfBlockedError) {
          this.logger.error(`Webhook SSRF blocked: ${error.message}`);
          container.resolve(AuditService).logWarn(AuditAction.WEBHOOK_FAILED, {
            sessionName: payload.session,
            errorMessage: error.message,
            metadata: { event: payload.event, url: webhookUrlLabel(url), deliveryId, reason: 'ssrf_blocked' },
          });
          return { ok: false, error: error.message };
        }
        if (attempt < maxRetries) {
          const delay = retryDelay(webhookConfig?.retryPolicy, attempt, retryDelayMs);
          await Bun.sleep(delay);
          continue;
        }
        this.logger.error(`Webhook delivery failed: ${payload.event} for ${payload.session} — ${error.message}`);
        container.resolve(AuditService).logWarn(AuditAction.WEBHOOK_FAILED, {
          sessionName: payload.session,
          errorMessage: error.message,
          metadata: { event: payload.event, url: webhookUrlLabel(url), deliveryId },
        });
        return { ok: false, error: error.message };
      }
    }
    return { ok: false, error: 'Max retries exhausted' };
  }
}
