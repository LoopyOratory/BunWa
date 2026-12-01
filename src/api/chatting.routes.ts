import { Hono } from 'hono';
import { BulkMessageService } from '../core/bulk-message.service';
import { container } from 'tsyringe';
import { apiKeyAuthMiddleware } from '../middleware/api-key-auth';
import { policiesMiddleware, CanSession, Action, FromParam, FromQuery } from '../middleware/policies';
import { workingSessionResolver, workingSessionQueryResolver } from '../middleware/session-resolver';
import { SessionManager } from '../core/manager.core';
import { getSessionFromBody } from '../middleware/get-session-from-body';
import { sendFailureMetadata } from '../core/audit/failure-reason';
import { AuditService, AuditAction } from '../core/audit/audit.service';
import { isClientFacingError } from '../core/exceptions';
import { getChatMessagesViaEngine } from './chats.routes';
import { redactWireSecrets } from '../core/utils/redact';
import { resolveUploadRefs } from '../core/uploads/resolve-upload-refs';
import { validatePoll, validateButtons, validateList } from '../common/validation/chat-limits';

// Get session name from body for policy enforcement. `validatedBody` is set
// by policiesMiddleware for scoped principals (before route body middleware
// runs); `body` covers the admin path where the policy passes without it.
const FromBodySession = (c: any) => {
  const body = c.get('validatedBody') ?? c.get('body');
  return body?.session;
};

// GET bodies are rare: prefer the query string, fall back to a parsed body
const FromBodyOrQuerySession = (c: any) => {
  return c.req.query('session') || FromBodySession(c);
};

/**
 * Runs a send-message action and records it to the audit log, without
 * changing the calling route's error handling — the underlying error is
 * always rethrown so existing try/catch-or-propagate behavior in each
 * handler is unaffected.
 */
async function sendAndAudit<T>(sessionName: string | undefined, action: string, fn: () => Promise<T>): Promise<T> {
  try {
    const result = await fn();
    container.resolve(AuditService).logInfo(AuditAction.MESSAGE_SENT, {
      sessionName,
      metadata: { action },
    });
    // The engine returns the raw protocol message: media keys, file hashes,
    // thumbnails. Callers keep the structure (key.id, message.*, status) but
    // never need the secrets.
    return redactWireSecrets(result);
  } catch (error: any) {
    container.resolve(AuditService).logWarn(AuditAction.MESSAGE_FAILED, {
      sessionName,
      errorMessage: error?.message || String(error),
      metadata: { action, ...sendFailureMetadata(error) },
    });
    throw error;
  }
}

export function createChattingRouter(): Hono<{ Variables: { session: any; body: any } }> {
  const router = new Hono<{ Variables: { session: any; body: any } }>();

  router.use('*', apiKeyAuthMiddleware());

  router.post('/sendText',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "text"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      const result = await sendAndAudit(body.session, 'sendText', () => (session as any).sendText({
        session: body.session,
        chatId: body.chatId,
        text: body.text,
        reply_to: body.reply_to,
        mentions: body.mentions,
        linkPreview: body.linkPreview,
        linkPreviewHighQuality: body.linkPreviewHighQuality,
      }));
      return c.json(result);
    }
  );

  router.post('/sendImage',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "file"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      try {
        await resolveUploadRefs(body.session, body);
        const result = await sendAndAudit(body.session, 'sendImage', () => (session as any).sendImage({
          session: body.session,
          chatId: body.chatId,
          file: body.file,
          caption: body.caption,
        }));
        return c.json(result);
      } catch (e: any) {
        // Let mapped domain exceptions (e.g. the 429 sending policy) reach
        // the global error handler instead of flattening into a 500.
        if (isClientFacingError(e)) throw e;
        return c.json({ statusCode: 500, message: 'Internal server error' }, 500);
      }
    }
  );

  router.post('/sendFile',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "file"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      try {
        await resolveUploadRefs(body.session, body);
        const result = await sendAndAudit(body.session, 'sendFile', () => (session as any).sendFile({
          session: body.session,
          chatId: body.chatId,
          file: body.file,
          caption: body.caption,
        }));
        return c.json(result);
      } catch (e: any) {
        // Let mapped domain exceptions (e.g. the 429 sending policy) reach
        // the global error handler instead of flattening into a 500.
        if (isClientFacingError(e)) throw e;
        return c.json({ statusCode: 500, message: 'Internal server error' }, 500);
      }
    }
  );

  router.post('/sendVoice',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "file"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      try {
        await resolveUploadRefs(body.session, body);
        const result = await sendAndAudit(body.session, 'sendVoice', () => (session as any).sendVoice({
          session: body.session,
          chatId: body.chatId,
          file: body.file,
        }));
        return c.json(result);
      } catch (e: any) {
        // Let mapped domain exceptions (e.g. the 429 sending policy) reach
        // the global error handler instead of flattening into a 500.
        if (isClientFacingError(e)) throw e;
        return c.json({ statusCode: 500, message: 'Internal server error' }, 500);
      }
    }
  );

  router.post('/sendVideo',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "file"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      try {
        await resolveUploadRefs(body.session, body);
        const result = await sendAndAudit(body.session, 'sendVideo', () => (session as any).sendVideo?.({
          session: body.session,
          chatId: body.chatId,
          file: body.file,
          caption: body.caption,
        }));
        return c.json(result);
      } catch (e: any) {
        // Let mapped domain exceptions (e.g. the 429 sending policy) reach
        // the global error handler instead of flattening into a 500.
        if (isClientFacingError(e)) throw e;
        return c.json({ statusCode: 500, message: 'Internal server error' }, 500);
      }
    }
  );

  router.post('/sendLocation',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "latitude", "longitude"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      const result = await sendAndAudit(body.session, 'sendLocation', () => (session as any).sendLocation({
        session: body.session,
        chatId: body.chatId,
        latitude: body.latitude,
        longitude: body.longitude,
        title: body.title,
      }));
      return c.json(result);
    }
  );

  router.post('/sendPoll',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "poll"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      const invalid = validatePoll(body.poll);
      if (invalid) return c.json({ statusCode: 400, message: invalid }, 400);
      const result = await sendAndAudit(body.session, 'sendPoll', () => (session as any).sendPoll({
        session: body.session,
        chatId: body.chatId,
        poll: body.poll,
      }));
      return c.json(result);
    }
  );

  router.post('/sendPollVote',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "pollMessageId", "votes"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      const result = await sendAndAudit(body.session, 'sendPollVote', () => (session as any).sendPollVote({
        session: body.session,
        chatId: body.chatId,
        pollMessageId: body.pollMessageId,
        votes: body.votes,
      }));
      return c.json(result);
    }
  );

  router.post('/sendContactVcard',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "contacts"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      const result = await sendAndAudit(body.session, 'sendContactVcard', () => (session as any).sendContactVCard({
        session: body.session,
        chatId: body.chatId,
        contacts: body.contacts,
      }));
      return c.json(result);
    }
  );

  router.post('/sendLinkPreview',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "url"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      const result = await sendAndAudit(body.session, 'sendLinkPreview', () => (session as any).sendLinkPreview({
        session: body.session,
        chatId: body.chatId,
        url: body.url,
        title: body.title,
      }));
      return c.json(result);
    }
  );

  router.post('/send/link-custom-preview',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "text", "preview"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      try {
        const result = await sendAndAudit(body.session, 'sendLinkCustomPreview', () => (session as any).sendLinkCustomPreview?.({
          session: body.session,
          chatId: body.chatId,
          // WAHA shape: text + preview { url, title, description, image }.
          text: body.text,
          preview: body.preview,
          linkPreviewHighQuality: body.linkPreviewHighQuality,
          reply_to: body.reply_to,
          // Older flat shape, still accepted.
          url: body.url,
          title: body.title,
          body: body.bodyText,
        }));
        return c.json(result);
      } catch (e: any) {
        // Let mapped domain exceptions (e.g. the 429 sending policy) reach
        // the global error handler instead of flattening into a 500.
        if (isClientFacingError(e)) throw e;
        return c.json({ statusCode: 500, message: 'Internal server error' }, 500);
      }
    }
  );

  router.post('/sendButtons',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "buttons"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      const invalid = validateButtons(body.buttons);
      if (invalid) return c.json({ statusCode: 400, message: invalid }, 400);
      try {
        const result = await sendAndAudit(body.session, 'sendButtons', () => (session as any).sendButtons({
          session: body.session,
          chatId: body.chatId,
          buttons: body.buttons,
          header: body.header,
          // The engine renders this as the interactive message's media header,
          // which is how a product photo travels in the same bubble as the
          // buttons. It was accepted by the DTO but dropped here.
          headerImage: body.headerImage,
          body: body.body,
          footer: body.footer,
        }));
        return c.json(result);
      } catch (e: any) {
        // Let mapped domain exceptions (e.g. the 429 sending policy) reach
        // the global error handler instead of flattening into a 500.
        if (isClientFacingError(e)) throw e;
        return c.json({ statusCode: 500, message: 'Internal server error' }, 500);
      }
    }
  );

  router.post('/sendList',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "sections"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      const invalid = validateList(body.sections);
      if (invalid) return c.json({ statusCode: 400, message: invalid }, 400);
      try {
        const result = await sendAndAudit(body.session, 'sendList', () => (session as any).sendList?.(body));
        return c.json(result);
      } catch (e: any) {
        // Let mapped domain exceptions (e.g. the 429 sending policy) reach
        // the global error handler instead of flattening into a 500.
        if (isClientFacingError(e)) throw e;
        return c.json({ statusCode: 500, message: 'Internal server error' }, 500);
      }
    }
  );

  router.post('/send/buttons/reply',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "selectedButtonID"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      if (!body.chatId || !body.selectedButtonID) {
        return c.json({ statusCode: 400, message: 'chatId and selectedButtonID are required' }, 400);
      }
      const result = await sendAndAudit(body.session, 'sendButtonsReply', () => (session as any).sendButtonsReply({
        session: body.session,
        chatId: body.chatId,
        replyTo: body.replyTo,
        selectedButtonID: body.selectedButtonID,
        selectedDisplayText: body.selectedDisplayText ?? '',
      }));
      return c.json(result);
    }
  );

  router.post('/forwardMessage',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "messageId"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      const result = await sendAndAudit(body.session, 'forwardMessage', () => (session as any).forwardMessage({
        session: body.session,
        chatId: body.chatId,
        messageId: body.messageId,
      }));
      return c.json(result);
    }
  );

  router.post('/sendSeen',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "messageId"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      await (session as any).sendSeen({
        session: body.session,
        chatId: body.chatId,
      });
      return c.json({ result: true });
    }
  );

  router.post('/startTyping',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      await (session as any).startTyping({
        session: body.session,
        chatId: body.chatId,
      });
      return c.json({ result: true });
    }
  );

  router.post('/stopTyping',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      await (session as any).stopTyping({
        session: body.session,
        chatId: body.chatId,
      });
      return c.json({ result: true });
    }
  );

  router.put('/reaction',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "messageId"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      try {
        await sendAndAudit(body.session, 'reaction', () => (session as any).setReaction({
          session: body.session,
          chatId: body.chatId,
          messageId: body.messageId,
          reaction: body.reaction,
        }));
        return c.json({ result: true });
      } catch (e: any) {
        // Let mapped domain exceptions (e.g. the 429 sending policy) reach
        // the global error handler instead of flattening into a 500.
        if (isClientFacingError(e)) throw e;
        return c.json({ statusCode: 500, message: 'Internal server error' }, 500);
      }
    }
  );

  router.put('/star',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "messageId"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      try {
        await sendAndAudit(body.session, 'star', () => (session as any).setStar({
          session: body.session,
          chatId: body.chatId,
          messageId: body.messageId,
          star: body.star,
        }));
        return c.json({ result: true });
      } catch (e: any) {
        // Let mapped domain exceptions (e.g. the 429 sending policy) reach
        // the global error handler instead of flattening into a 500.
        if (isClientFacingError(e)) throw e;
        return c.json({ statusCode: 500, message: 'Internal server error' }, 500);
      }
    }
  );

  router.post('/reply',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId", "messageId", "text"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      const result = await sendAndAudit(body.session, 'reply', () => (session as any).reply({
        session: body.session,
        chatId: body.chatId,
        text: body.text,
        reply_to: body.messageId,
      }));
      return c.json(result);
    }
  );

  router.get('/checkNumberStatus',
    policiesMiddleware(CanSession(Action.Read, FromBodySession)),
    workingSessionQueryResolver(),
    async (c) => {
      const session = c.get('session');
      const phone = c.req.query('phone');
      if (!phone) {
        return c.json({ statusCode: 400, message: 'session and phone query params required' }, 400);
      }
      const result = await (session as any).checkNumberStatus({ phone });
      return c.json(result);
    }
  );

  // WAHA-style flat message history. Session may come from the query string
  // or a JSON body; chatId is required. Delegates to the same engine call as
  // GET /api/{session}/chats/{chatId}/messages.
  router.get('/messages',
    policiesMiddleware(CanSession(Action.Read, FromBodyOrQuerySession)),
    async (c) => {
      let sessionName = c.req.query('session');
      if (!sessionName) {
        const body = await c.req.json().catch(() => ({}));
        sessionName = body?.session;
      }
      if (!sessionName) {
        return c.json({ statusCode: 400, message: 'Session name required in query or body' }, 400);
      }
      const chatId = c.req.query('chatId');
      if (!chatId) {
        return c.json({ statusCode: 400, message: 'chatId query param required' }, 400);
      }
      const manager = container.resolve(SessionManager);
      let session: any;
      try {
        session = manager.getSession(sessionName);
      } catch (e) {
        return c.json({ statusCode: 404, message: `Session ${sessionName} not found` }, 404);
      }
      const limit = parseInt(c.req.query('limit') || '50');
      const offset = parseInt(c.req.query('offset') || '0');
      const downloadMedia = c.req.query('downloadMedia') === 'true';
      const messages = await getChatMessagesViaEngine(session, chatId, {
        limit,
        offset,
        downloadMedia,
      });
      return c.json(redactWireSecrets(messages));
    }
  );

  router.get('/:session/new-message-id',
    policiesMiddleware(CanSession(Action.Read, FromBodySession)),
    workingSessionResolver(),
    async (c) => {
      const session = c.get('session');
      const id = await (session as any).generateNewMessageId();
      return c.json({ id });
    }
  );

  // ===== OpenWA parity: sticker send (image/webp via sendFile) =====
  router.post('/sendSticker',
    policiesMiddleware(CanSession(Action.Send, FromBodySession)),
    getSessionFromBody(["chatId"]),
    async (c) => {
      const session = c.get('session');
      const body = c.get('body');
      const chatId = body.chatId || body.to;
      if (!chatId || !body.file || !body.file.data) {
        return c.json({ error: 'chatId and file.data (base64 webp/png) required' }, 400);
      }
      try {
        const buffer = Buffer.from(body.file.data, 'base64');
        // Stickers ride the media pipeline as image/webp
        const result = await (session as any).sendFile({
          chatId,
          file: { mimetype: 'image/webp', data: buffer },
          caption: undefined,
          sendMediaAsSticker: true,
        });
        return c.json({ success: true, id: result?.key?.id ?? result?._id ?? null });
      } catch (e: any) {
        if (isClientFacingError(e)) throw e;
        return c.json({ error: String(e?.message || e) }, 500);
      }
    }
  );

  return router;
}

// ===== OpenWA parity: bulk messaging =====

export function createBulkRouter(): Hono<{ Variables: { session: any; body: any } }> {
  const router = new Hono<{ Variables: { session: any; body: any } }>();
  router.use('*', apiKeyAuthMiddleware());
  const batches = new Map<string, BulkMessageService>();

  function getBulk(session: any): BulkMessageService {
    // Sessions expose their name as `name`; the old `sessionId` lookup always
    // fell back to 'default', so every session shared one batch map and every
    // batch reported sessionId 'default'.
    const key = (session as any).name ?? 'default';
    if (!batches.has(key)) {
      // Look the session up at send time, not once: after a restart the
      // object from the first request is a stopped instance, and a batch
      // that outlives it must reach the new one.
      const live = async (): Promise<any> => container.resolve(SessionManager).getWorkingSession(key);
      batches.set(key, new BulkMessageService(
        // The engine sends through its request-shaped methods (sendText,
        // sendImage, ...). The old delegates called sendTextMessage /
        // sendImageMessage / ... which no session class defines, so every
        // recipient failed with "is not a function" while the batch reported
        // 201 created.
        async (chatId: string, text: string) => (await live()).sendText({ session: key, chatId, text }),
        async (chatId: string, buffer: Buffer, caption?: string) =>
          (await live()).sendImage({ session: key, chatId, file: buffer, caption }),
        async (chatId: string, buffer: Buffer, caption?: string) =>
          (await live()).sendVideo({ session: key, chatId, file: buffer, caption }),
        async (chatId: string, buffer: Buffer) =>
          (await live()).sendVoice({ session: key, chatId, file: buffer }),
        async (chatId: string, buffer: Buffer, filename?: string, mimetype?: string) =>
          (await live()).sendFile({
            session: key,
            chatId,
            file: { mimetype: mimetype || 'application/octet-stream', filename, data: buffer },
          }),
      ));
    }
    return batches.get(key)!;
  }

  router.post('/:session/messages/send-bulk',
    policiesMiddleware(CanSession(Action.Send, FromParam('session'))),
    workingSessionResolver(),
    async (c) => {
      const session = c.get('session');
      const body = await c.req.json();
      if (!Array.isArray(body.recipients)) return c.json({ error: 'recipients[] required' }, 400);
      const bulk = getBulk(session);
      const batch = bulk.createBatch(
        (session as any).name ?? 'default',
        body.recipients,
        body.content ?? {},
        { delayMs: body.delayMs, randomizeDelay: body.randomizeDelay, stopOnError: body.stopOnError, template: body.template },
      );
      void bulk.processBatch(batch.id);
      return c.json({ success: true, batchId: batch.id, total: batch.recipients.length }, 201);
    }
  );

  router.get('/:session/messages/batch/:batchId',
    policiesMiddleware(CanSession(Action.Read, FromParam('session'))),
    workingSessionResolver(),
    async (c) => {
      const session = c.get('session');
      const bulk = getBulk(session);
      const batch = bulk.getBatch(c.req.param('batchId'));
      if (!batch) return c.json({ error: 'batch not found' }, 404);
      return c.json(batch);
    }
  );

  router.post('/:session/messages/batch/:batchId/cancel',
    policiesMiddleware(CanSession(Action.Send, FromParam('session'))),
    workingSessionResolver(),
    async (c) => {
      const session = c.get('session');
      const bulk = getBulk(session);
      const ok = bulk.cancelBatch(c.req.param('batchId'));
      return c.json({ success: ok }, ok ? 200 : 404);
    }
  );

  return router;
}
