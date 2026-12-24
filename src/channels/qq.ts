import path from "node:path";
import QRCode from "qrcode";
import { startQrConnect } from "@tencent-connect/qqbot-connector";
import {
  FileKVStore,
  MediaFileType,
  QQBot,
  kvSessionPersistence,
  type MiddlewareContext,
  type QQBotInboundMessage,
  type ReplyTarget,
} from "@tencent-connect/qqbot-nodejs";

import { normalizeQqTarget, type StateStore } from "../store/state-store.js";
import type {
  ChannelStatus,
  MediaKind,
  QqAccount,
  QrLoginState,
  SendTextResult,
} from "../types.js";
import { normalizeLocalPath } from "../utils/media.js";

const PASSIVE_REPLY_TTL_MS = 5 * 60 * 1000;
const PASSIVE_REPLY_MAX_COUNT = 4;

interface CachedMsgId {
  msgId: string;
  createdAt: number;
  usedCount: number;
}

export interface QqChannelOptions {
  store: StateStore;
  skipQrFile?: boolean;
}

/** Stderr-only logger so Tencent SDK never corrupts MCP JSON-RPC stdout. */
function createStderrLogger(prefix: string) {
  const fmt = (level: string, args: unknown[]) => {
    const text = args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
    console.error(`[${prefix}][${level}] ${text}`);
  };
  return {
    debug: (...args: unknown[]) => fmt("DEBUG", args),
    info: (...args: unknown[]) => fmt("INFO", args),
    warn: (...args: unknown[]) => fmt("WARN", args),
    error: (...args: unknown[]) => fmt("ERROR", args),
    child(sub: string) {
      return createStderrLogger(`${prefix}:${sub}`);
    },
  };
}

export function parseQqTarget(to: string): ReplyTarget {
  const normalized = normalizeQqTarget(to);
  const id = normalized.replace(/^qqbot:/i, "");
  if (id.startsWith("group:")) {
    return { scope: "group", targetId: id.slice(6) };
  }
  if (id.startsWith("c2c:")) {
    return { scope: "c2c", targetId: id.slice(4) };
  }
  return { scope: "c2c", targetId: id };
}

export function resolveMediaSource(source: string): {
  url?: string;
  localPath?: string;
  fileData?: string;
} {
  if (source.startsWith("data:")) {
    const commaIdx = source.indexOf(",");
    return { fileData: commaIdx > 0 ? source.slice(commaIdx + 1) : source };
  }
  if (/^https?:\/\//i.test(source)) {
    return { url: source };
  }
  if (
    source.startsWith("file://") ||
    source === "~" ||
    source.startsWith("~/") ||
    source.startsWith("~\\")
  ) {
    return { localPath: normalizeLocalPath(source) };
  }
  if (
    source.startsWith("/") ||
    source.startsWith("./") ||
    source.startsWith("../") ||
    source.startsWith(".\\") ||
    source.startsWith("..\\") ||
    /^[a-zA-Z]:[\\/]/.test(source) ||
    source.startsWith("\\\\")
  ) {
    return { localPath: source };
  }
  return { url: source };
}

export class QqPassiveReplyCache {
  private readonly cache = new Map<string, CachedMsgId>();

  private key(target: ReplyTarget): string {
    return `${target.scope}:${target.targetId}`;
  }

  recordInbound(target: ReplyTarget, msgId: string, now: number = Date.now()): void {
    if (!msgId) return;
    this.cache.set(this.key(target), {
      msgId,
      createdAt: now,
      usedCount: 0,
    });
  }

  consume(target: ReplyTarget, explicitMsgId?: string, now: number = Date.now()): string | undefined {
    if (explicitMsgId) return explicitMsgId;
    const k = this.key(target);
    const entry = this.cache.get(k);
    if (!entry) return undefined;
    if (now - entry.createdAt > PASSIVE_REPLY_TTL_MS || entry.usedCount >= PASSIVE_REPLY_MAX_COUNT) {
      this.cache.delete(k);
      return undefined;
    }
    entry.usedCount += 1;
    return entry.msgId;
  }

  clear(): void {
    this.cache.clear();
  }
}

export class QqChannel {
  private readonly store: StateStore;
  private readonly skipQrFile: boolean;
  private readonly log = createStderrLogger("Antigravity-ChatConnect:qq");
  private readonly replyCache = new QqPassiveReplyCache();

  private gatewayBot: QQBot | null = null;
  private sendBot: QQBot | null = null;
  private gatewayTask: Promise<void> | null = null;
  private gatewayAbort: AbortController | null = null;
  private connected = false;
  private monitoring = false;
  private lastError: string | undefined;

  private loginState: QrLoginState = {
    platform: "qq",
    phase: "idle",
    message: "未开始绑定",
    updatedAt: Date.now(),
  };
  private qrDispose: (() => void) | null = null;

  constructor(opts: QqChannelOptions) {
    this.store = opts.store;
    this.skipQrFile = opts.skipQrFile ?? false;
  }

  private async renderQr(url: string): Promise<{ qrDataUrl: string; qrFilePath?: string }> {
    const qrDataUrl = await QRCode.toDataURL(url, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 320,
    });
    if (this.skipQrFile) {
      return { qrDataUrl };
    }
    const qrFilePath = path.join(this.store.dataDir, "qr-qq.png");
    await QRCode.toFile(qrFilePath, url, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 320,
    });
    return { qrDataUrl, qrFilePath };
  }

  private createBotInstance(account: QqAccount, withGateway: boolean): QQBot {
    const baseUrl = account.sandbox
      ? "https://sandbox.api.sgroup.qq.com"
      : "https://api.sgroup.qq.com";
    const sessionDir = path.join(this.store.dataDir, "qq-session");

    return new QQBot({
      appId: account.appId,
      appSecret: account.appSecret,
      accountId: account.appId,
      baseUrl,
      tokenBaseUrl: "https://bots.qq.com",
      userAgent: "Antigravity-ChatConnect/1.0.0",
      logger: this.log as never,
      ...(withGateway
        ? {
            sessionPersistence: kvSessionPersistence({
              store: new FileKVStore({ dir: sessionDir, fileName: "session.json" }),
              accountId: account.appId,
            }),
            tokenPrefetch: "sync" as const,
          }
        : {
            tokenPrefetch: "async" as const,
          }),
    });
  }

  // ── Status ──

  getStatus(): ChannelStatus {
    const account = this.store.getQqAccount();
    const defaultTarget = account?.defaultUserOpenid
      ? normalizeQqTarget(account.defaultUserOpenid)
      : account?.defaultGroupOpenid
        ? normalizeQqTarget(`group:${account.defaultGroupOpenid}`)
        : undefined;
    return {
      platform: "qq",
      configured: Boolean(account?.appId && account?.appSecret),
      connected: this.connected,
      monitoring: this.monitoring,
      accountId: account?.appId,
      userId: account?.defaultUserOpenid,
      defaultTarget,
      sandbox: account?.sandbox,
      lastError: this.lastError,
      login: { ...this.loginState },
    };
  }

  getLoginStatus(): QrLoginState {
    return { ...this.loginState };
  }

  // ── One-Scan QR Login (Official @tencent-connect/qqbot-connector) ──

  startQrLogin(force = false): Promise<QrLoginState> {
    if (!force && this.loginState.phase === "pending" && this.loginState.qrUrl) {
      return Promise.resolve({ ...this.loginState });
    }

    this.cancelQrLogin();

    return new Promise((resolve, reject) => {
      let settled = false;

      const dispose = startQrConnect(
        {
          onQrDisplayed: (url) => {
            void this.renderQr(url)
              .then(({ qrDataUrl, qrFilePath }) => {
                this.loginState = {
                  platform: "qq",
                  phase: "pending",
                  qrUrl: url,
                  qrDataUrl,
                  qrFilePath,
                  message: "请使用手机 QQ 扫描二维码完成机器人绑定。",
                  updatedAt: Date.now(),
                };
                if (!settled) {
                  settled = true;
                  resolve({ ...this.loginState });
                }
              })
              .catch((err) => {
                if (!settled) {
                  settled = true;
                  reject(err);
                }
              });
          },
          onQrExpired: () => {
            this.loginState = {
              ...this.loginState,
              phase: "pending",
              message: "QQ 二维码已过期，正在自动刷新...",
              updatedAt: Date.now(),
            };
          },
          onSuccess: (credentials) => {
            this.qrDispose = null;
            const first = credentials[0];
            if (!first?.appId || !first?.appSecret) {
              this.loginState = {
                platform: "qq",
                phase: "error",
                error: "未获取到 QQ Bot AppID / AppSecret",
                message: "绑定失败：未获取到 QQ 机器人凭据。",
                updatedAt: Date.now(),
              };
              return;
            }
            const account: QqAccount = {
              appId: first.appId,
              appSecret: first.appSecret,
              defaultUserOpenid: first.userOpenid,
              sandbox: false,
              connectedAt: Date.now(),
            };
            this.store.saveQqAccount(account);
            if (first.userOpenid) {
              this.store.saveContactAlias({
                platform: "qq",
                targetId: `qqbot:c2c:${first.userOpenid}`,
                alias: "me",
                label: "我的QQ",
              });
            }
            this.lastError = undefined;
            this.loginState = {
              platform: "qq",
              phase: "connected",
              accountId: first.appId,
              userId: first.userOpenid,
              message: `QQ 机器人绑定成功！AppID: ${first.appId}`,
              updatedAt: Date.now(),
            };
            void this.startGateway();
          },
          onFailure: (err) => {
            this.qrDispose = null;
            this.loginState = {
              platform: "qq",
              phase: "error",
              error: err.message,
              message: `QQ 扫码绑定失败: ${err.message}`,
              updatedAt: Date.now(),
            };
            if (!settled) {
              settled = true;
              reject(err);
            }
          },
        },
        { displayQrCodeToConsole: false, source: "chatconnect" },
      );

      this.qrDispose = dispose;
    });
  }

  cancelQrLogin(): void {
    if (this.qrDispose) {
      this.qrDispose();
      this.qrDispose = null;
    }
    if (this.loginState.phase === "pending" || this.loginState.phase === "scanned") {
      this.loginState = {
        platform: "qq",
        phase: "cancelled",
        message: "QQ 扫码绑定已取消。",
        updatedAt: Date.now(),
      };
    }
  }

  // ── Manual AppID / AppSecret Configuration ──

  async configureManual(params: {
    appId: string;
    appSecret: string;
    sandbox?: boolean;
    defaultTarget?: string;
    waitReadyMs?: number;
  }): Promise<ChannelStatus> {
    const appId = params.appId.trim();
    const appSecret = params.appSecret.trim();
    if (!appId || !appSecret) {
      throw new Error("AppID 和 AppSecret 不能为空");
    }

    let defaultUserOpenid: string | undefined;
    let defaultGroupOpenid: string | undefined;
    if (params.defaultTarget?.trim()) {
      const parsed = parseQqTarget(params.defaultTarget);
      if (parsed.scope === "group") {
        defaultGroupOpenid = parsed.targetId;
      } else {
        defaultUserOpenid = parsed.targetId;
      }
    }

    const account: QqAccount = {
      appId,
      appSecret,
      defaultUserOpenid,
      defaultGroupOpenid,
      sandbox: Boolean(params.sandbox),
      connectedAt: Date.now(),
    };

    await this.stop();
    this.store.saveQqAccount(account);
    if (defaultUserOpenid) {
      this.store.saveContactAlias({
        platform: "qq",
        targetId: `qqbot:c2c:${defaultUserOpenid}`,
        alias: "me",
        label: "我的QQ",
      });
    } else if (defaultGroupOpenid) {
      this.store.saveContactAlias({
        platform: "qq",
        targetId: `qqbot:group:${defaultGroupOpenid}`,
        alias: "me",
        label: "默认QQ群",
      });
    }

    this.loginState = {
      platform: "qq",
      phase: "connected",
      accountId: appId,
      userId: defaultUserOpenid ?? defaultGroupOpenid,
      message: `已保存 QQ Bot 凭据 (AppID: ${appId})`,
      updatedAt: Date.now(),
    };

    await this.startGateway({ waitReadyMs: params.waitReadyMs ?? 4000 });
    return this.getStatus();
  }

  // ── Background WebSocket Gateway ──

  async startGateway(opts?: { waitReadyMs?: number }): Promise<void> {
    const account = this.store.getQqAccount();
    if (!account?.appId || !account?.appSecret) return;

    await this.stopGatewayOnly();

    const bot = this.createBotInstance(account, true);
    const abort = new AbortController();
    this.gatewayBot = bot;
    this.gatewayAbort = abort;
    this.monitoring = true;

    let settleStartup: (() => void) | null = null;
    const startupPromise = new Promise<void>((resolve) => {
      settleStartup = resolve;
    });

    const markReady = () => {
      if (this.gatewayBot !== bot) return;
      this.connected = true;
      this.lastError = undefined;
      settleStartup?.();
    };

    bot.on("ready", markReady);
    bot.on("resumed", markReady);
    bot.on("error", (err: Error) => {
      if (this.gatewayBot !== bot) return;
      this.lastError = err.message;
      this.log.error(`Gateway error: ${err.message}`);
    });
    bot.on("message", (_ctx: MiddlewareContext, msg: QQBotInboundMessage) => {
      if (this.gatewayBot !== bot) return;
      this.handleInboundMessage(msg);
    });

    // IMPORTANT: bot.start() stays pending while the WebSocket gateway is connected.
    // Run it in the background and never block callers awaiting configureManual/startGateway.
    this.gatewayTask = bot
      .start(abort.signal)
      .catch((err: unknown) => {
        if (this.gatewayBot === bot) {
          this.lastError = err instanceof Error ? err.message : String(err);
        }
      })
      .finally(() => {
        if (this.gatewayBot === bot) {
          this.monitoring = false;
          this.connected = false;
          this.gatewayBot = null;
          this.gatewayAbort = null;
        }
        settleStartup?.();
      });

    const waitReadyMs = opts?.waitReadyMs ?? 0;
    if (waitReadyMs > 0) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        startupPromise,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, waitReadyMs);
        }),
      ]);
      if (timer) clearTimeout(timer);
    }
  }

  private handleInboundMessage(msg: QQBotInboundMessage): void {
    const isGroup = msg.kind === "group" || msg.replyTarget.scope === "group";
    const senderId = msg.author?.id ?? msg.senderId;
    const rawTarget = isGroup
      ? `qqbot:group:${msg.groupOpenid ?? msg.replyTarget.targetId}`
      : `qqbot:c2c:${senderId ?? msg.replyTarget.targetId}`;
    const target = parseQqTarget(rawTarget);

    if (msg.messageId) {
      this.replyCache.recordInbound(target, msg.messageId);
    }

    const account = this.store.getQqAccount();
    if (account && !account.defaultUserOpenid && !isGroup && senderId) {
      this.store.saveQqAccount({ ...account, defaultUserOpenid: senderId });
    }

    const label =
      msg.author?.name?.trim() ||
      msg.senderName?.trim() ||
      (isGroup ? `QQ群 ${target.targetId.slice(0, 8)}` : undefined);
    this.store.upsertContact({
      platform: "qq",
      targetId: rawTarget,
      label,
      aliases: account?.defaultUserOpenid === target.targetId ? ["me"] : undefined,
      lastSeenAt: msg.timestamp ? Number(new Date(msg.timestamp)) || Date.now() : Date.now(),
    });

    const text = (msg.content ?? "").trim() || (msg.attachments?.length ? "[附件]" : "[消息]");
    this.store.appendMessage({
      platform: "qq",
      direction: "inbound",
      peerId: rawTarget,
      peerLabel: label,
      text,
      msgId: msg.messageId,
      timestamp: msg.timestamp ? Number(new Date(msg.timestamp)) || Date.now() : Date.now(),
    });
  }

  private async stopGatewayOnly(): Promise<void> {
    if (this.gatewayAbort) {
      this.gatewayAbort.abort();
      this.gatewayAbort = null;
    }
    if (this.gatewayBot) {
      const b = this.gatewayBot;
      this.gatewayBot = null;
      try {
        b.stop();
      } catch {
        // Ignore stop errors
      }
    }
    if (this.sendBot) {
      const s = this.sendBot;
      this.sendBot = null;
      try {
        s.stop();
      } catch {
        // Ignore stop errors
      }
    }
    if (this.gatewayTask) {
      await Promise.race([
        this.gatewayTask.catch(() => {}),
        new Promise((r) => setTimeout(r, 1000)),
      ]);
      this.gatewayTask = null;
    }
    this.connected = false;
    this.monitoring = false;
  }

  async stop(): Promise<void> {
    this.cancelQrLogin();
    await this.stopGatewayOnly();
  }

  async logout(): Promise<void> {
    await this.stop();
    this.replyCache.clear();
    this.store.clearQqAccount();
    this.lastError = undefined;
    this.loginState = {
      platform: "qq",
      phase: "idle",
      message: "已解除 QQ 机器人绑定。",
      updatedAt: Date.now(),
    };
  }

  // ── Outbound Sending ──

  private getOrCreateSendBot(account: QqAccount): QQBot {
    if (this.gatewayBot) return this.gatewayBot;
    if (!this.sendBot) {
      this.sendBot = this.createBotInstance(account, false);
    }
    return this.sendBot;
  }

  async sendText(
    to: string | undefined,
    text: string,
    replyToMsgId?: string,
  ): Promise<SendTextResult> {
    const account = this.store.getQqAccount();
    if (!account?.appId || !account?.appSecret) {
      return {
        ok: false,
        platform: "qq",
        to: to ?? "",
        error: "QQ 机器人尚未配置，请先扫码绑定或填写 AppID/AppSecret。",
      };
    }

    const resolvedTo = this.store.resolveTarget("qq", to);
    if (!resolvedTo) {
      return {
        ok: false,
        platform: "qq",
        to: to ?? "",
        error: "找不到 QQ 发送目标，请先在 QQ 中给机器人发一条消息，或指定 openid。",
      };
    }

    const target = parseQqTarget(resolvedTo);
    const msgId = this.replyCache.consume(target, replyToMsgId);
    const targetWithMsgId: ReplyTarget = msgId ? { ...target, msgId } : target;

    try {
      const bot = this.getOrCreateSendBot(account);
      const res = await bot.sendText(targetWithMsgId, text);
      this.store.appendMessage({
        platform: "qq",
        direction: "outbound",
        peerId: resolvedTo,
        text,
        msgId: res.id,
      });
      return {
        ok: true,
        platform: "qq",
        to: resolvedTo,
        messageId: res.id,
        serverMessageId: res.id,
      };
    } catch (err) {
      return {
        ok: false,
        platform: "qq",
        to: resolvedTo,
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
    const account = this.store.getQqAccount();
    if (!account?.appId || !account?.appSecret) {
      return {
        ok: false,
        platform: "qq",
        to: params.to ?? "",
        error: "QQ 机器人尚未配置，请先扫码绑定或填写 AppID/AppSecret。",
      };
    }

    const resolvedTo = this.store.resolveTarget("qq", params.to);
    if (!resolvedTo) {
      return {
        ok: false,
        platform: "qq",
        to: params.to ?? "",
        error: "找不到 QQ 发送目标，请先指定 openid 或先发一条消息给机器人。",
      };
    }

    const target = parseQqTarget(resolvedTo);
    const msgId = this.replyCache.consume(target, params.replyToMsgId);
    const targetWithMsgId: ReplyTarget = msgId ? { ...target, msgId } : target;
    const kind = params.mediaKind ?? "image";
    const fileType =
      kind === "voice"
        ? MediaFileType.VOICE
        : kind === "video"
          ? MediaFileType.VIDEO
          : kind === "file"
            ? MediaFileType.FILE
            : MediaFileType.IMAGE;

    try {
      const bot = this.getOrCreateSendBot(account);
      const sourceOpts = resolveMediaSource(params.source);
      const res = await bot.sendMedia({
        target: targetWithMsgId,
        fileType,
        ...sourceOpts,
        ...(kind === "file" ? { fileName: path.basename(params.source) } : {}),
        ...(params.caption ? { content: params.caption } : {}),
      });
      const msgIdOut = res.message?.id;
      this.store.appendMessage({
        platform: "qq",
        direction: "outbound",
        peerId: resolvedTo,
        text: params.caption ? `${params.caption} [${kind}]` : `[${kind}]`,
        mediaType: kind,
        msgId: msgIdOut,
      });
      return {
        ok: true,
        platform: "qq",
        to: resolvedTo,
        messageId: msgIdOut,
        serverMessageId: msgIdOut,
      };
    } catch (err) {
      return {
        ok: false,
        platform: "qq",
        to: resolvedTo,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
