import fs from "node:fs";
import path from "node:path";

import type { StateStore } from "../store/state-store.js";
import type {
  ChannelStatus,
  MediaKind,
  QrLoginState,
  SendTextResult,
  TelegramAccount,
} from "../types.js";
import { detectMediaKind, getCleanExtension, normalizeLocalPath } from "../utils/media.js";

export const DEFAULT_TELEGRAM_API_BASE_URL = "https://api.telegram.org";

export interface TelegramChannelOptions {
  store: StateStore;
  /** Override API base URL (used for self-hosted Bot API or tests). */
  defaultApiBaseUrl?: string;
  /** Server-side long-poll timeout in seconds (default: 25). */
  pollTimeoutSec?: number;
  /** Retry delay after transient errors in ms (default: 2000). */
  pollRetryMs?: number;
}

interface TelegramApiResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
}

interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
}

interface TelegramChat {
  id: number | string;
  type?: string;
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}

interface TelegramDocument {
  file_id?: string;
  file_name?: string;
}

interface TelegramMessage {
  message_id?: number;
  date?: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
  caption?: string;
  photo?: unknown[];
  video?: unknown;
  voice?: unknown;
  audio?: { title?: string; file_name?: string };
  document?: TelegramDocument;
  sticker?: { emoji?: string };
}

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  edited_message?: TelegramMessage;
  channel_post?: TelegramMessage;
}

function normalizeBaseUrl(raw?: string, fallback: string = DEFAULT_TELEGRAM_API_BASE_URL): string {
  const candidate = (raw?.trim() || fallback).replace(/\/+$/, "");
  return candidate;
}

function combineAbortSignals(internal?: AbortController, external?: AbortSignal): {
  signal?: AbortSignal;
  cleanup: () => void;
} {
  if (!external) return { signal: internal?.signal, cleanup: () => {} };
  if (!internal) return { signal: external, cleanup: () => {} };
  if (external.aborted) {
    internal.abort();
    return { signal: internal.signal, cleanup: () => {} };
  }
  const onAbort = () => internal.abort();
  external.addEventListener("abort", onAbort, { once: true });
  return {
    signal: internal.signal,
    cleanup: () => external.removeEventListener("abort", onAbort),
  };
}

export async function telegramApiRequest<T>(
  baseUrl: string,
  botToken: string,
  method: string,
  body?: Record<string, unknown>,
  opts?: {
    timeoutMs?: number;
    abortSignal?: AbortSignal;
    formData?: FormData;
  },
): Promise<T> {
  const cleanToken = botToken.trim();
  if (!cleanToken || /[\s/?#]/.test(cleanToken)) {
    throw new Error("Invalid Telegram Bot Token format");
  }
  const url = `${normalizeBaseUrl(baseUrl)}/bot${cleanToken}/${method}`;
  const controller = opts?.timeoutMs ? new AbortController() : undefined;
  const timer =
    controller && opts?.timeoutMs
      ? setTimeout(() => controller.abort(), opts.timeoutMs)
      : undefined;
  const { signal, cleanup } = combineAbortSignals(controller, opts?.abortSignal);

  try {
    const res = await fetch(url, {
      method: "POST",
      ...(opts?.formData
        ? { body: opts.formData }
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body ?? {}),
          }),
      ...(signal ? { signal } : {}),
    });

    const rawText = await res.text();
    let parsed: TelegramApiResponse<T>;
    try {
      parsed = JSON.parse(rawText) as TelegramApiResponse<T>;
    } catch {
      throw new Error(`Telegram API ${method} HTTP ${res.status}: ${rawText.slice(0, 200)}`);
    }

    if (!res.ok || !parsed.ok) {
      const desc = parsed.description ?? `HTTP ${res.status}`;
      const code = parsed.error_code ?? res.status;
      throw new Error(`Telegram API ${method} failed (${code}): ${desc}`);
    }

    return parsed.result as T;
  } finally {
    if (timer) clearTimeout(timer);
    cleanup();
  }
}

function buildSenderLabel(msg: TelegramMessage): string | undefined {
  if (msg.chat.title?.trim()) return msg.chat.title.trim();
  const fullName = [msg.from?.first_name, msg.from?.last_name]
    .filter((p): p is string => Boolean(p?.trim()))
    .join(" ")
    .trim();
  if (fullName) return fullName;
  if (msg.from?.username?.trim()) return `@${msg.from.username.trim()}`;
  const chatName = [msg.chat.first_name, msg.chat.last_name]
    .filter((p): p is string => Boolean(p?.trim()))
    .join(" ")
    .trim();
  if (chatName) return chatName;
  if (msg.chat.username?.trim()) return `@${msg.chat.username.trim()}`;
  return undefined;
}

function extractInboundContent(msg: TelegramMessage): { text: string; mediaType?: string } {
  if (msg.text?.trim()) {
    return { text: msg.text.trim() };
  }
  const caption = msg.caption?.trim();
  if (msg.photo?.length) {
    return { text: caption ? `[图片] ${caption}` : "[图片]", mediaType: "image" };
  }
  if (msg.document) {
    const fileLabel = msg.document.file_name ? `[文件] ${msg.document.file_name}` : "[文件]";
    return { text: caption ? `${fileLabel} ${caption}` : fileLabel, mediaType: "file" };
  }
  if (msg.video) {
    return { text: caption ? `[视频] ${caption}` : "[视频]", mediaType: "video" };
  }
  if (msg.voice) {
    return { text: caption ? `[语音] ${caption}` : "[语音]", mediaType: "voice" };
  }
  if (msg.audio) {
    const label = msg.audio.title || msg.audio.file_name;
    const prefix = label ? `[音频] ${label}` : "[音频]";
    return { text: caption ? `${prefix} ${caption}` : prefix, mediaType: "voice" };
  }
  if (msg.sticker) {
    return { text: msg.sticker.emoji ? `[贴纸] ${msg.sticker.emoji}` : "[贴纸]" };
  }
  return { text: caption || "[消息]" };
}

function isRemoteHttpUrl(source: string): boolean {
  return /^https?:\/\//i.test(source.trim());
}

export class TelegramChannel {
  private readonly store: StateStore;
  private readonly defaultApiBaseUrl: string;
  private readonly pollTimeoutSec: number;
  private readonly pollRetryMs: number;

  private monitorAbort: AbortController | null = null;
  private monitorTask: Promise<void> | null = null;
  private monitoring = false;
  private connected = false;
  private lastError: string | undefined;

  constructor(opts: TelegramChannelOptions) {
    this.store = opts.store;
    this.defaultApiBaseUrl = normalizeBaseUrl(opts.defaultApiBaseUrl);
    this.pollTimeoutSec = opts.pollTimeoutSec ?? 25;
    this.pollRetryMs = opts.pollRetryMs ?? 2000;
  }

  private getBaseUrl(account?: TelegramAccount | null): string {
    return normalizeBaseUrl(account?.apiBaseUrl, this.defaultApiBaseUrl);
  }

  private buildLoginState(account: TelegramAccount | null): QrLoginState {
    if (this.connected && account?.botToken) {
      return {
        platform: "telegram",
        phase: "connected",
        accountId: account.botUsername ? `@${account.botUsername}` : account.botId ? String(account.botId) : undefined,
        userId: account.defaultChatId,
        message: account.botUsername
          ? `Connected to @${account.botUsername}`
          : "Telegram Bot connected",
        updatedAt: Date.now(),
      };
    }
    if (account?.botToken) {
      return {
        platform: "telegram",
        phase: this.lastError ? "error" : "pending",
        accountId: account.botUsername ? `@${account.botUsername}` : account.botId ? String(account.botId) : undefined,
        userId: account.defaultChatId,
        message: this.lastError ? `Telegram error: ${this.lastError}` : "Telegram Bot configured",
        error: this.lastError,
        updatedAt: Date.now(),
      };
    }
    return {
      platform: "telegram",
      phase: "idle",
      message: "Telegram Bot not configured",
      updatedAt: Date.now(),
    };
  }

  // ── Status ──

  getStatus(): ChannelStatus {
    const account = this.store.getTelegramAccount();
    return {
      platform: "telegram",
      configured: Boolean(account?.botToken),
      connected: Boolean(account?.botToken) && this.connected,
      monitoring: this.monitoring,
      accountId: account?.botUsername
        ? `@${account.botUsername}`
        : account?.botId
          ? String(account.botId)
          : undefined,
      userId: account?.defaultChatId,
      defaultTarget: account?.defaultChatId,
      apiBaseUrl: account?.apiBaseUrl,
      lastError: this.lastError,
      login: this.buildLoginState(account),
    };
  }

  // ── Configuration & Token Verification ──

  async configure(params: {
    botToken: string;
    defaultChatId?: string;
    apiBaseUrl?: string;
  }): Promise<ChannelStatus> {
    const botToken = params.botToken.trim();
    if (!botToken) {
      throw new Error("Telegram Bot Token 不能为空 / Bot Token cannot be empty");
    }
    const baseUrl = normalizeBaseUrl(params.apiBaseUrl, this.defaultApiBaseUrl);

    const me = await telegramApiRequest<TelegramUser>(baseUrl, botToken, "getMe", undefined, {
      timeoutMs: 15_000,
    });

    await this.stop();

    const defaultChatId = params.defaultChatId?.trim() || undefined;
    const account: TelegramAccount = {
      botToken,
      botId: me.id,
      botUsername: me.username,
      botName: me.first_name,
      defaultChatId,
      apiBaseUrl: params.apiBaseUrl?.trim() ? baseUrl : undefined,
      connectedAt: Date.now(),
    };

    this.store.saveTelegramAccount(account);
    if (defaultChatId) {
      this.store.saveContactAlias({
        platform: "telegram",
        targetId: defaultChatId,
        alias: "me",
        label: "My Telegram",
      });
    }

    this.lastError = undefined;
    this.connected = true;
    void this.startMonitor();
    return this.getStatus();
  }

  // ── Background Long-Poll Monitor ──

  async startMonitor(): Promise<void> {
    const account = this.store.getTelegramAccount();
    if (!account?.botToken) return;
    if (this.monitoring) return;

    this.monitorAbort = new AbortController();
    const signal = this.monitorAbort.signal;
    this.monitoring = true;

    this.monitorTask = this.runMonitorLoop(signal).finally(() => {
      this.monitoring = false;
    });
  }

  private async runMonitorLoop(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const account = this.store.getTelegramAccount();
      if (!account?.botToken) break;

      const offset =
        typeof account.lastUpdateId === "number" ? account.lastUpdateId + 1 : undefined;
      const body: Record<string, unknown> = {
        timeout: this.pollTimeoutSec,
        allowed_updates: ["message", "edited_message", "channel_post"],
      };
      if (offset !== undefined) {
        body.offset = offset;
      }

      try {
        const updates = await telegramApiRequest<TelegramUpdate[]>(
          this.getBaseUrl(account),
          account.botToken,
          "getUpdates",
          body,
          {
            timeoutMs: (this.pollTimeoutSec + 10) * 1000,
            abortSignal: signal,
          },
        );
        if (signal.aborted) break;

        this.connected = true;
        this.lastError = undefined;

        if (Array.isArray(updates)) {
          for (const update of updates) {
            if (typeof update.update_id === "number") {
              this.store.setTelegramLastUpdateId(update.update_id);
            }
            const msg = update.message ?? update.channel_post;
            if (msg) {
              this.handleInboundMessage(msg);
            }
          }
        }
      } catch (err) {
        if (signal.aborted) break;
        if (err instanceof Error && err.name === "AbortError") {
          continue;
        }
        this.lastError = err instanceof Error ? err.message : String(err);
        await new Promise((r) => setTimeout(r, this.pollRetryMs));
      }
    }
  }

  private handleInboundMessage(msg: TelegramMessage): void {
    const account = this.store.getTelegramAccount();
    if (msg.from?.is_bot && account?.botId && msg.from.id === account.botId) {
      return;
    }

    const chatId = String(msg.chat.id);
    const label = buildSenderLabel(msg);
    const ts = typeof msg.date === "number" ? msg.date * 1000 : Date.now();

    if (account && !account.defaultChatId) {
      this.store.saveTelegramAccount({ ...account, defaultChatId: chatId });
      this.store.saveContactAlias({
        platform: "telegram",
        targetId: chatId,
        alias: "me",
        label: label ?? "My Telegram",
      });
    }

    const updatedAccount = this.store.getTelegramAccount();
    this.store.upsertContact({
      platform: "telegram",
      targetId: chatId,
      label,
      aliases: updatedAccount?.defaultChatId === chatId ? ["me"] : undefined,
      lastSeenAt: ts,
    });

    const { text, mediaType } = extractInboundContent(msg);
    this.store.appendMessage({
      platform: "telegram",
      direction: "inbound",
      peerId: chatId,
      peerLabel: label,
      text,
      mediaType,
      msgId: msg.message_id !== undefined ? String(msg.message_id) : undefined,
      timestamp: ts,
    });
  }

  async stop(): Promise<void> {
    if (this.monitorAbort) {
      this.monitorAbort.abort();
      this.monitorAbort = null;
    }
    this.monitoring = false;
    this.connected = false;
    if (this.monitorTask) {
      await Promise.race([
        this.monitorTask.catch(() => {}),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
      this.monitorTask = null;
    }
  }

  async logout(): Promise<void> {
    await this.stop();
    this.store.clearTelegramAccount();
    this.lastError = undefined;
  }

  // ── Outbound Sending ──

  async sendText(
    to: string | undefined,
    text: string,
    replyToMsgId?: string,
  ): Promise<SendTextResult> {
    const account = this.store.getTelegramAccount();
    if (!account?.botToken) {
      return {
        ok: false,
        platform: "telegram",
        to: to ?? "",
        error: "Telegram 机器人尚未配置，请先填入 Bot Token。",
      };
    }

    const target = this.store.resolveTarget("telegram", to);
    if (!target) {
      return {
        ok: false,
        platform: "telegram",
        to: to ?? "",
        error: "找不到 Telegram 目标 chat_id，请先在 Telegram 给机器人发一条消息（例如 /start），或指定 chat_id。",
      };
    }

    const payload: Record<string, unknown> = {
      chat_id: target,
      text,
    };
    if (replyToMsgId && /^\d+$/.test(replyToMsgId.trim())) {
      payload.reply_to_message_id = Number(replyToMsgId.trim());
    }

    try {
      const sent = await telegramApiRequest<TelegramMessage>(
        this.getBaseUrl(account),
        account.botToken,
        "sendMessage",
        payload,
        { timeoutMs: 15_000 },
      );
      const msgId = sent?.message_id !== undefined ? String(sent.message_id) : undefined;
      this.store.appendMessage({
        platform: "telegram",
        direction: "outbound",
        peerId: target,
        text,
        msgId,
      });
      return {
        ok: true,
        platform: "telegram",
        to: target,
        messageId: msgId,
        serverMessageId: msgId,
      };
    } catch (err) {
      return {
        ok: false,
        platform: "telegram",
        to: target,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async sendMedia(params: {
    to?: string;
    source: string;
    mediaKind?: MediaKind;
    caption?: string;
    replyToMsgId?: string;
  }): Promise<SendTextResult> {
    const account = this.store.getTelegramAccount();
    if (!account?.botToken) {
      return {
        ok: false,
        platform: "telegram",
        to: params.to ?? "",
        error: "Telegram 机器人尚未配置，请先填入 Bot Token。",
      };
    }

    const target = this.store.resolveTarget("telegram", params.to);
    if (!target) {
      return {
        ok: false,
        platform: "telegram",
        to: params.to ?? "",
        error: "找不到 Telegram 目标 chat_id，请先在 Telegram 给机器人发一条消息（例如 /start），或指定 chat_id。",
      };
    }

    const kind: MediaKind = params.mediaKind ?? detectMediaKind(params.source);
    const ext = getCleanExtension(params.source);
    const isOggVoice = kind === "voice" && (ext === ".ogg" || ext === ".oga");

    const method =
      kind === "image"
        ? "sendPhoto"
        : kind === "video"
          ? "sendVideo"
          : kind === "voice"
            ? isOggVoice
              ? "sendVoice"
              : "sendAudio"
            : "sendDocument";
    const fieldName =
      kind === "image"
        ? "photo"
        : kind === "video"
          ? "video"
          : kind === "voice"
            ? isOggVoice
              ? "voice"
              : "audio"
            : "document";

    const replyId =
      params.replyToMsgId && /^\d+$/.test(params.replyToMsgId.trim())
        ? Number(params.replyToMsgId.trim())
        : undefined;

    try {
      let sent: TelegramMessage;
      let displayLabel: string;

      if (isRemoteHttpUrl(params.source)) {
        const body: Record<string, unknown> = {
          chat_id: target,
          [fieldName]: params.source.trim(),
          ...(params.caption?.trim() ? { caption: params.caption.trim() } : {}),
          ...(replyId !== undefined ? { reply_to_message_id: replyId } : {}),
        };
        sent = await telegramApiRequest<TelegramMessage>(
          this.getBaseUrl(account),
          account.botToken,
          method,
          body,
          { timeoutMs: 30_000 },
        );
        displayLabel = params.source.trim();
      } else {
        const localPath = normalizeLocalPath(params.source);
        if (!fs.existsSync(localPath)) {
          return {
            ok: false,
            platform: "telegram",
            to: target,
            error: `本地文件不存在: ${localPath}`,
          };
        }
        const stat = fs.statSync(localPath);
        if (!stat.isFile()) {
          return {
            ok: false,
            platform: "telegram",
            to: target,
            error: `目标路径不是普通文件: ${localPath}`,
          };
        }
        if (stat.size === 0) {
          return {
            ok: false,
            platform: "telegram",
            to: target,
            error: `不能发送空文件 (0 字节): ${localPath}`,
          };
        }

        const fileName = path.basename(localPath);
        const buf = fs.readFileSync(localPath);
        const formData = new FormData();
        formData.append("chat_id", target);
        if (params.caption?.trim()) {
          formData.append("caption", params.caption.trim());
        }
        if (replyId !== undefined) {
          formData.append("reply_to_message_id", String(replyId));
        }
        formData.append(fieldName, new Blob([new Uint8Array(buf)]), fileName);

        sent = await telegramApiRequest<TelegramMessage>(
          this.getBaseUrl(account),
          account.botToken,
          method,
          undefined,
          { timeoutMs: 60_000, formData },
        );
        displayLabel = fileName;
      }

      const msgId = sent?.message_id !== undefined ? String(sent.message_id) : undefined;
      this.store.appendMessage({
        platform: "telegram",
        direction: "outbound",
        peerId: target,
        text: params.caption?.trim()
          ? `${params.caption.trim()} [${kind}: ${displayLabel}]`
          : `[${kind}: ${displayLabel}]`,
        mediaType: kind,
        msgId,
      });

      return {
        ok: true,
        platform: "telegram",
        to: target,
        messageId: msgId,
        serverMessageId: msgId,
      };
    } catch (err) {
      return {
        ok: false,
        platform: "telegram",
        to: target,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
