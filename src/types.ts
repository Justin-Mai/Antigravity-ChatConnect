export type Platform = "weixin" | "qq" | "telegram";

export type UiLocale = "zh-CN" | "zh-TW" | "en";

export interface AppSettings {
  locale: UiLocale;
}

export type MessageDirection = "inbound" | "outbound";

export type MediaKind = "image" | "video" | "file" | "voice";

export interface ContextTokenEntry {
  token: string;
  updatedAt: number;
}

export interface WeixinAccount {
  accountId: string;
  botToken: string;
  baseUrl: string;
  cdnBaseUrl: string;
  userId?: string;
  syncBuf?: string;
  contextTokens: Record<string, ContextTokenEntry>;
  connectedAt: number;
}

export interface QqAccount {
  appId: string;
  appSecret: string;
  defaultUserOpenid?: string;
  defaultGroupOpenid?: string;
  sandbox?: boolean;
  connectedAt: number;
}

export interface TelegramAccount {
  botToken: string;
  botId?: number;
  botUsername?: string;
  botName?: string;
  defaultChatId?: string;
  apiBaseUrl?: string;
  lastUpdateId?: number;
  connectedAt: number;
}

export interface ContactRecord {
  id: string;
  platform: Platform;
  targetId: string;
  label?: string;
  aliases: string[];
  lastSeenAt: number;
}

export interface MessageRecord {
  id: string;
  platform: Platform;
  direction: MessageDirection;
  peerId: string;
  peerLabel?: string;
  text: string;
  mediaType?: string;
  msgId?: string;
  timestamp: number;
}

export type LoginPhase =
  | "idle"
  | "pending"
  | "scanned"
  | "need_verifycode"
  | "connected"
  | "already_connected"
  | "expired"
  | "error"
  | "cancelled";

export interface QrLoginState {
  platform: Platform;
  phase: LoginPhase;
  qrUrl?: string;
  qrDataUrl?: string;
  qrFilePath?: string;
  message: string;
  error?: string;
  updatedAt: number;
  accountId?: string;
  userId?: string;
}

export interface ChannelStatus {
  platform: Platform;
  configured: boolean;
  connected: boolean;
  monitoring: boolean;
  sessionExpired?: boolean;
  accountId?: string;
  userId?: string;
  defaultTarget?: string;
  apiBaseUrl?: string;
  sandbox?: boolean;
  contextTokenCount?: number;
  lastError?: string;
  login: QrLoginState;
}

export interface BridgeStatus {
  dataDir: string;
  weixin: ChannelStatus;
  qq: ChannelStatus;
  telegram: ChannelStatus;
  contactCount: number;
  messageCount: number;
  updatedAt: number;
}

export interface SendTextResult {
  ok: boolean;
  platform: Platform;
  to: string;
  messageId?: string;
  serverMessageId?: string;
  warning?: string;
  error?: string;
}
