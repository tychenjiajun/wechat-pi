import { createDecipheriv } from 'node:crypto';
import {
  ApiError,
  buildTextMessage,
  getConfig,
  getUpdates,
  sendMessage,
  sendTyping,
} from './api.js';
import { getMaxTextChunk } from './config.js';
import {
  MessageItemType,
  MessageType,
  MessageState,
  type Credentials,
  type IncomingMessage,
  type IncomingMessageType,
  type MessageItem,
  type WeixinMessage,
  type ImageDecryptParams,
  TextMessageItem,
} from './types.js';

export class SessionExpiredError extends Error {
  constructor() {
    super('SESSION_EXPIRED');
    this.name = 'SessionExpiredError';
  }
}

function isSessionExpired(error: unknown): boolean {
  return error instanceof ApiError && error.code === -14;
}

export class WeixinClient {
  private readonly token: string;
  private typingTicket: string | undefined;
  private replyTargetUserId: string | undefined;
  private contextToken: string | undefined;
  private baseUrl: string;
  private cursor = '';

  constructor(private readonly credentials: Credentials) {
    this.baseUrl = credentials.baseUrl;
    this.token = credentials.token;
  }

  get accountId(): string {
    return this.credentials.accountId;
  }

  get botUserId(): string {
    return this.credentials.userId;
  }

  /**
   * Merge consecutive image-only messages with following text messages from the same user.
   * This avoids calling prompt() with empty text when only an image is sent.
   */
  private mergeImageWithText(messages: WeixinMessage[]): WeixinMessage[] {
    type PendingImageData = {
      image: ImageDecryptParams;
      create_time_ms: number;
    };

    const result: WeixinMessage[] = [];
    let pendingImage: PendingImageData | null = null;

    for (const message of messages) {
      const hasImage = message.item_list.some(
        (item) =>
          item.type === MessageItemType.IMAGE &&
          'image_item' in item &&
          item.image_item?.media?.encrypt_query_param,
      );
      const hasText = message.item_list.some(
        (item) =>
          item.type === MessageItemType.TEXT &&
          'text_item' in item &&
          item.text_item?.text?.trim(),
      );

      if (hasImage && !hasText && pendingImage === null) {
        // Store pending image message
        const { encryptQueryParam, aesKey } = extractImageFromMessage(
          message.item_list,
        );
        if (encryptQueryParam && aesKey) {
          pendingImage = {
            image: { encryptQueryParam, aesKey },
            create_time_ms: message.create_time_ms,
          };
        }
        continue;
      }

      if (pendingImage !== null) {
        // Merge pending image with current message
        const mergedItems = [
          ...message.item_list,
          {
            type: MessageItemType.IMAGE as const,
            image_item: {
              media: {
                encrypt_query_param: pendingImage.image.encryptQueryParam,
                aes_key: pendingImage.image.aesKey,
              },
            },
          },
        ];
        const mergedMessage = {
          ...message,
          item_list: mergedItems,
          create_time_ms: Math.min(
            pendingImage.create_time_ms,
            message.create_time_ms,
          ),
        };
        result.push(mergedMessage);
        pendingImage = null;
        continue;
      }

      result.push(message);
    }

    // Handle leftover pending image (no following text)
    if (pendingImage !== null) {
      // Create a minimal text message to accompany the image
      const placeholderMessage: WeixinMessage = {
        message_id: 'pending-image-placeholder',
        from_user_id: '',
        to_user_id: '',
        client_id: '',
        create_time_ms: pendingImage.create_time_ms,
        message_type: MessageType.USER,
        message_state: MessageState.NEW,
        context_token: '',
        item_list: [
          {
            type: MessageItemType.IMAGE as const,
            image_item: {
              media: {
                encrypt_query_param: pendingImage.image.encryptQueryParam,
                aes_key: pendingImage.image.aesKey,
              },
            },
          },
          {
            type: MessageItemType.TEXT as const,
            text_item: { text: '[图片]' },
          },
        ],
      };
      result.push(placeholderMessage);
    }

    return result;
  }

  async getUpdates(signal?: AbortSignal): Promise<IncomingMessage[]> {
    const response = await (async () => {
      try {
        return await getUpdates(this.baseUrl, this.token, this.cursor, signal);
      } catch (error) {
        if (isSessionExpired(error)) {
          throw new SessionExpiredError();
        }
        throw error;
      }
    })();

    this.cursor = response.get_updates_buf || this.cursor;

    const lastMessage = response.msgs.at(-1);
    lastMessage && this.rememberContext(lastMessage);

    console.log(JSON.stringify(response.msgs));

    const userMessages = (response.msgs ?? []).filter((message) => {
      return message.message_type === MessageType.USER;
    });

    // Merge image messages with following text messages from the same user
    const mergedMessages = this.mergeImageWithText(userMessages);

    return mergedMessages.map((message) => {
      const type = detectType(message.item_list);
      const { encryptQueryParam, aesKey } = extractImageFromMessage(
        message.item_list,
      );
      return {
        messageId: String(message.message_id),
        userId: message.from_user_id,
        text: extractText(message.item_list, type),
        type,
        raw: message,
        contextToken: message.context_token,
        timestamp: new Date(message.create_time_ms),
        image:
          encryptQueryParam && aesKey
            ? { encryptQueryParam, aesKey }
            : undefined,
      };
    });
  }

  async sendText(
    text: string,
    targetUserId?: string,
    contextToken?: string,
  ): Promise<void> {
    const userId = targetUserId ?? this.replyTargetUserId;
    if (!userId) {
      throw new Error(
        'No cached reply target; did you call rememberContext with an incoming message?',
      );
    }

    const token = contextToken ?? this.contextToken;
    if (!token) {
      throw new Error(`No cached context token for user ${userId}`);
    }

    const message = text.trim();
    if (!message) {
      throw new Error('Message text cannot be empty');
    }

    const maxChunkSize = getMaxTextChunk();
    for (const chunk of chunkText(message, maxChunkSize).slice(-3)) {
      await sendMessage(
        this.baseUrl,
        this.token,
        buildTextMessage(userId, token, chunk),
      );
    }
  }

  async sendTyping(
    targetUserId?: string,
    contextToken?: string,
  ): Promise<void> {
    const userId = targetUserId ?? this.replyTargetUserId;
    if (!userId) return;
    const token = contextToken ?? this.contextToken;
    if (!token) return;
    const ticket = await this.getTypingTicket(userId, token);
    if (!ticket) return;
    await sendTyping(this.baseUrl, this.token, userId, ticket, 1);
  }

  async stopTyping(
    targetUserId?: string,
    contextToken?: string,
  ): Promise<void> {
    const userId = targetUserId ?? this.replyTargetUserId;
    if (!userId) return;
    const token = contextToken ?? this.contextToken;
    if (!token) return;
    const ticket = await this.getTypingTicket(userId, token);
    if (!ticket) return;
    await sendTyping(this.baseUrl, this.token, userId, ticket, 2);
  }

  /**
   * Fetch an image from WeChat CDN. Returns { data: base64, mimeType }.
   * The CDN returns AES-128-ECB encrypted content; decrypt using the provided
   * aes_key (which is base64-encoded-hex-string of the raw key).
   */
  async downloadImage(
    encryptQueryParam: string,
    aesKey: string,
    timeoutMs = 15_000,
  ): Promise<{ data: string; mimeType: string }> {
    // aes_key stored in message = base64(h(key_bytes))
    const aesKeyHex = Buffer.from(aesKey, 'base64').toString('utf8');
    const aesKeyBytes = Buffer.from(aesKeyHex, 'hex');

    const query = new URLSearchParams({
      encrypted_query_param: encryptQueryParam,
    });
    const url = `https://novac2c.cdn.weixin.qq.com/c2c/download?${query}`;

    const resp = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!resp.ok) {
      throw new ApiError(`Image download failed with HTTP ${resp.status}`, {
        status: resp.status,
      });
    }

    const contentType = resp.headers.get('content-type') || 'image/jpeg';
    const encryptedData = Buffer.from(await resp.arrayBuffer());
    const decrypted = aesEcbDecrypt(encryptedData, aesKeyBytes);
    return {
      data: decrypted.toString('base64'),
      mimeType:
        detectImageMimeType(decrypted) ??
        contentType.split(';')[0]?.trim() ??
        'image/jpeg',
    };
  }

  rememberContext(message: WeixinMessage): void {
    const targetUserId =
      message.message_type === MessageType.USER
        ? message.from_user_id
        : message.to_user_id;
    if (message.context_token) {
      this.contextToken = message.context_token;
    }
    if (targetUserId) {
      this.replyTargetUserId = targetUserId;
    }
  }

  private async getTypingTicket(
    targetUserId?: string,
    contextToken?: string,
  ): Promise<string | null> {
    const userId = targetUserId ?? this.replyTargetUserId;
    if (!userId) return null;

    const cached = this.typingTicket;
    if (cached) {
      return cached;
    }

    const token = contextToken ?? this.contextToken;
    if (!token) {
      return null;
    }

    const config = await getConfig(this.baseUrl, this.token, userId, token);
    if (!config.typing_ticket) {
      return null;
    }

    this.typingTicket = config.typing_ticket;
    return config.typing_ticket;
  }
}

export function detectType(items: MessageItem[]): IncomingMessageType {
  for (const item of items) {
    switch (item.type) {
      case MessageItemType.TEXT:
        return 'text';
      case MessageItemType.IMAGE:
        return 'image';
      case MessageItemType.VOICE:
        return 'voice';
      case MessageItemType.FILE:
        return 'file';
      case MessageItemType.VIDEO:
        return 'video';
    }
  }

  return 'text';
}

export function extractText(
  items: MessageItem[],
  type: IncomingMessageType,
): string {
  // First, try to extract all text items
  const texts = items
    .filter(
      (item): item is TextMessageItem =>
        item.type === MessageItemType.TEXT && typeof item.text_item?.text === 'string',
    )
    .map((item) => item.text_item?.text.trim())
    .filter(Boolean);

  if (texts.length > 0) {
    return texts.join('\n');
  }

  // Fallback to type-based placeholders
  for (const item of items) {
    if (item.type === MessageItemType.VOICE && item.voice_item?.text) {
      return `[语音] ${item.voice_item.text}`;
    }
    if (item.type === MessageItemType.IMAGE) {
      return '[图片]';
    }
    if (item.type === MessageItemType.FILE) {
      return `[文件] ${item.file_item?.file_name || '未命名文件'}`;
    }
    if (item.type === MessageItemType.VIDEO) {
      return '[视频]';
    }
  }
  return '[空消息]';
}

export function chunkText(text: string, maxLength: number): string[] {
  const count = Math.ceil(text.length / maxLength);
  return Array.from({ length: count }, (_, i) =>
    text.slice(i * maxLength, (i + 1) * maxLength).trim(),
  ).filter(Boolean);
}

/**
 * Extract encrypted CDN download params from an image message item.
 */
export function extractImageFromMessage(items: MessageItem[]): {
  encryptQueryParam?: string;
  aesKey?: string;
} {
  for (const item of items) {
    if (
      item.type === MessageItemType.IMAGE &&
      item.image_item?.media?.encrypt_query_param &&
      item.image_item?.media?.aes_key
    ) {
      return {
        encryptQueryParam: item.image_item.media.encrypt_query_param,
        aesKey: item.image_item.media.aes_key,
      };
    }
  }
  return {};
}

function aesEcbDecrypt(ciphertext: Buffer, key: Buffer): Buffer {
  const decipher = createDecipheriv('aes-128-ecb', key, '');
  decipher.setAutoPadding(true);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function detectImageMimeType(data: Buffer): string | undefined {
  if (data.length < 4) return undefined;
  if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg';
  if (
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47
  )
    return 'image/png';
  if (data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46)
    return 'image/gif';
  if (
    data[0] === 0x52 &&
    data[1] === 0x49 &&
    data[2] === 0x46 &&
    data[3] === 0x46
  )
    return 'image/webp';
  return undefined;
}
