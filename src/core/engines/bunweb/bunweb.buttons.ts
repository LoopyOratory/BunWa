import { Button, ButtonType } from '../../../structures/chatting.buttons.dto';
import { proto, generateWAMessageFromContent, isJidGroup, type BinaryNode } from '@whiskeysockets/baileys';

function toName(type: ButtonType) {
  switch (type) {
    case ButtonType.REPLY:
      return 'quick_reply';
    case ButtonType.URL:
      return 'cta_url';
    case ButtonType.CALL:
      return 'cta_call';
    case ButtonType.COPY:
      return 'cta_copy';
    case ButtonType.CATALOG:
      return 'cta_catalog';
    case ButtonType.LOCATION:
      return 'send_location';
    case ButtonType.FLOW:
      return 'flow';
  }
}

export function randomId() {
  // generate 16 random digits
  return Math.random().toString().slice(2, 18);
}

export function buttonToJson(button: Button) {
  const name = toName(button.type);
  const buttonParams: any = {
    display_text: button.text,
    id: button.id || randomId(),
    disabled: false,
  };
  switch (button.type) {
    case ButtonType.REPLY:
      break;
    case ButtonType.CALL:
      buttonParams.phone_number = button.phoneNumber;
      break;
    case ButtonType.COPY:
      buttonParams.copy_code = button.copyCode;
      break;
    case ButtonType.URL:
      buttonParams.url = button.url;
      buttonParams.merchant_url = button.url;
      break;
    case ButtonType.CATALOG:
      if (button.catalogId) {
        buttonParams.catalog_id = button.catalogId;
      }
      break;
    case ButtonType.LOCATION:
      // send_location takes no parameters.
      break;
    case ButtonType.FLOW:
      buttonParams.flow_message_version = '3';
      buttonParams.flow_token = button.flowToken || 'unused';
      buttonParams.flow_id = button.flowId;
      buttonParams.flow_cta = button.flowCta || button.text;
      buttonParams.flow_action = button.flowAction || 'navigate';
      break;
  }
  return {
    name: name,
    buttonParamsJson: JSON.stringify(buttonParams),
  };
}

/**
 * WhatsApp's server requires specific binary protocol nodes alongside the
 * interactiveMessage protobuf payload for a client to actually render
 * tappable buttons — Baileys' relayMessage() does not add these
 * automatically (it only recognizes the reply/"native_flow_response" side).
 * Without them the message can be silently dropped or delivered blank.
 * Node shape verified against WhatsApp's own recognized 'biz' binary tag
 * (present in Baileys' WABinary/constants.js) and community
 * implementations of the same interactiveMessage/nativeFlowMessage format.
 */
export function buildButtonBinaryNodes(chatId: string): BinaryNode[] {
  const nodes: BinaryNode[] = [
    {
      tag: 'biz',
      attrs: {},
      content: [
        {
          tag: 'interactive',
          attrs: { type: 'native_flow', v: '1' },
          content: [
            {
              tag: 'native_flow',
              attrs: { v: '9', name: 'mixed' },
            },
          ],
        },
      ],
    },
  ];
  // Private (1:1) chats additionally require a bot node for interactive
  // messages to render; groups do not need it.
  if (!isJidGroup(chatId)) {
    nodes.push({ tag: 'bot', attrs: { biz_bot: '1' } });
  }
  return nodes;
}

/**
 * WhatsApp clients only treat an interactive payload as tappable when it
 * arrives inside a view-once envelope; this is how WhatsApp's own business
 * clients send interactive messages. Without an envelope the message renders
 * but the buttons do nothing when tapped (verified live).
 *
 * BUNWA_INTERACTIVE_WRAPPER switches the envelope without a rebuild so the
 * variants can be compared against a real client:
 *   v2ext (default) | v2 | v1 | none
 */
export function wrapInteractiveMessage(inner: any): any {
  switch ((process.env.BUNWA_INTERACTIVE_WRAPPER || 'v2ext').toLowerCase()) {
    case 'none':
      return inner;
    case 'v1':
      return { viewOnceMessage: { message: inner } };
    case 'v2':
      return { viewOnceMessageV2: { message: inner } };
    default:
      return { viewOnceMessageV2Extension: { message: inner } };
  }
}

/**
 * Classic templates. `interactiveMessage` + nativeFlow stopped rendering on
 * many clients in late 2026: relayMessage succeeds (often with an ack) but the
 * bubble never appears. `buttonsMessage` and `listMessage` are the original
 * WhatsApp templates and still render everywhere, with no wrapper or
 * biz/bot binary nodes.
 */
function classicButtonsContent(
  buttons: Button[],
  header?: string,
  body?: string,
  footer?: string,
): any {
  const text = [header, body].filter((part) => part && part.trim()).join('\n\n');
  return {
    buttonsMessage: {
      contentText: text,
      headerType: 1, // EMPTY — contentText is the card body
      buttons: buttons.map((button) => ({
        buttonId: button.id || randomId(),
        buttonText: { displayText: button.text },
        type: 1, // RESPONSE
      })),
      ...(footer ? { footerText: footer } : {}),
    },
  };
}

export async function sendClassicList(
  sock: any,
  chatId: string,
  request: { title?: string; description?: string; button?: string; footer?: string; sections: any[] },
) {
  const content = {
    listMessage: {
      title: request.title || 'Options',
      description: request.description || '',
      buttonText: request.button || 'Options',
      listType: 1, // SINGLE_SELECT
      sections: request.sections.map((section) => ({
        title: section.title || '',
        rows: (section.rows || []).map((row: any) => ({
          title: row.title || '',
          description: row.description || '',
          rowId: row.rowId || randomId(),
        })),
      })),
      ...(request.footer ? { footerText: request.footer } : {}),
    },
  };
  const msg = proto.Message.create(content as any);
  const fullMessage = generateWAMessageFromContent(chatId, msg, {
    userJid: sock?.user?.id,
  });
  await sock.relayMessage(chatId, fullMessage.message, {
    messageId: fullMessage.key.id,
  });
  return fullMessage;
}

export async function sendButtonMessage(
  sock: any,
  chatId: string,
  buttons: Button[],
  header?: string,
  headerImage?: any,
  body?: string,
  footer?: string,
) {
  // Quick replies: use the classic template, which still renders. Mixed CTA
  // buttons keep the interactive path (and its historical rendering caveats).
  if (buttons.length > 0 && buttons.length <= 3 && buttons.every((b) => b.type === ButtonType.REPLY)) {
    const msg = proto.Message.create(
      classicButtonsContent(buttons, header, body, footer) as any,
    );
    const fullMessage = generateWAMessageFromContent(chatId, msg, {
      userJid: sock?.user?.id,
    });
    await sock.relayMessage(chatId, fullMessage.message, {
      messageId: fullMessage.key.id,
    });
    return fullMessage;
  }

  const inner: any = {
    messageContextInfo: {
      deviceListMetadata: {},
      deviceListMetadataVersion: 2,
    },
    interactiveMessage: {
      body: undefined,
      header: undefined,
      footer: undefined,
      nativeFlowMessage: {
        buttons: buttons.map(buttonToJson),
        messageParamsJson: JSON.stringify({
          from: 'api',
          templateId: randomId(),
        }),
      },
    },
  };

  if (header || headerImage) {
    inner.interactiveMessage.header = {
      title: header,
      hasMediaAttachment: !!headerImage,
      imageMessage: headerImage,
    };
  }
  if (body) {
    inner.interactiveMessage.body = {
      text: body,
    };
  }
  if (footer) {
    inner.interactiveMessage.footer = {
      text: footer,
    };
  }

  const msg = proto.Message.create(wrapInteractiveMessage(inner) as any);
  const fullMessage = generateWAMessageFromContent(chatId, msg, {
    userJid: sock?.user?.id,
  });
  // BUNWA_BUTTON_NODES=none is a diagnostic switch: some WhatsApp versions
  // reject the biz/bot binary nodes outright (the message never acks). It lets
  // us separate 'nodes are wrong' from 'interactive messages are refused'.
  const extraNodes =
    process.env.BUNWA_BUTTON_NODES === 'none' ? [] : buildButtonBinaryNodes(chatId);
  await sock.relayMessage(chatId, fullMessage.message, {
    messageId: fullMessage.key.id,
    ...(extraNodes.length ? { additionalNodes: extraNodes } : {}),
  });
  return fullMessage;
}
