export interface Credentials {
  token: string;
  baseUrl: string;
  accountId: string;
  userId: string;
  savedAt?: string;
}

export interface BaseInfo {
  channel_version: string;
}

export enum MessageType {
  USER = 1,
  BOT = 2,
}

export enum MessageState {
  NEW = 0,
  GENERATING = 1,
  FINISH = 2,
}

export enum MessageItemType {
  TEXT = 1,
  IMAGE = 2,
  VOICE = 3,
  FILE = 4,
  VIDEO = 5,
}

export interface TextItem {
  text: string;
}

export interface MediaItem {
  encrypt_query_param?: string;
  aes_key?: string;
  encrypt_type?: number;
  download_key?: string;
  thumb_media?: {
    encrypt_query_param?: string;
    aes_key?: string;
    encrypt_type?: number;
  };
}

export interface ImageItem {
  url?: string;
  media?: MediaItem;
}

export interface VoiceItem {
  text?: string;
}

export interface FileItem {
  file_name?: string;
  media?: MediaItem;
  len?: string;
}

export interface VideoItem {
  url?: string;
  media?: MediaItem;
  thumb_media?: MediaItem;
}

export interface TextMessageItem {
  type: MessageItemType.TEXT;
  text_item?: TextItem;
}

export interface ImageMessageItem {
  type: MessageItemType.IMAGE;
  image_item?: ImageItem;
}

export interface VoiceMessageItem {
  type: MessageItemType.VOICE;
  voice_item?: VoiceItem;
}

export interface FileMessageItem {
  type: MessageItemType.FILE;
  file_item?: FileItem;
}

export interface VideoMessageItem {
  type: MessageItemType.VIDEO;
  video_item?: VideoItem;
}

export type MessageItem =
  | TextMessageItem
  | ImageMessageItem
  | VoiceMessageItem
  | FileMessageItem
  | VideoMessageItem;

export interface WeixinMessage {
  message_id: string | number;
  seq?: number;
  from_user_id: string;
  to_user_id: string;
  client_id: string;
  create_time_ms: number;
  update_time_ms?: number;
  delete_time_ms?: number;
  session_id?: string;
  group_id?: string;
  message_type: MessageType;
  message_state: MessageState;
  context_token: string;
  item_list: MessageItem[];
}

export interface GetUpdatesReq {
  get_updates_buf: string;
  base_info: BaseInfo;
}

export interface GetUpdatesResp {
  ret: number;
  msgs: WeixinMessage[];
  get_updates_buf: string;
  longpolling_timeout_ms?: number;
  errcode?: number;
  errmsg?: string;
}

export interface SendMessageReq {
  msg: {
    from_user_id: string;
    to_user_id: string;
    client_id: string;
    message_type: MessageType;
    message_state: MessageState;
    context_token: string;
    item_list: MessageItem[];
  };
  base_info: BaseInfo;
}

export interface SendTypingReq {
  ilink_user_id: string;
  typing_ticket: string;
  status: 1 | 2;
  base_info: BaseInfo;
}

export interface GetConfigResp {
  typing_ticket?: string;
  ret?: number;
  errcode?: number;
  errmsg?: string;
}

export type IncomingMessageType = "text" | "image" | "voice" | "file" | "video";

export interface ImageDecryptParams {
  encryptQueryParam: string;
  aesKey: string;
}

export interface IncomingMessage {
  messageId: string;
  userId: string;
  text: string;
  type: IncomingMessageType;
  raw: WeixinMessage;
  contextToken: string;
  timestamp: Date;
  image?: ImageDecryptParams;
}

export interface QueuedWechatRequest {
  id: string;
  userId: string;
  messageId: string;
  receivedAt: Date;
  text: string;
  preview: string;
  image?: ImageDecryptParams;
  contextToken: string;
}
