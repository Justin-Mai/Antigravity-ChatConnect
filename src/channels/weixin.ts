import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import QRCode from "qrcode";

import type { StateStore } from "../store/state-store.js";
import type {
  ChannelStatus,
  MediaKind,
  QrLoginState,
  SendTextResult,
  WeixinAccount,
} from "../types.js";
import { normalizeLocalPath } from "../utils/media.js";
import {
  DEFAULT_BOT_TYPE,
  DEFAULT_WEIXIN_BASE_URL,
  DEFAULT_WEIXIN_CDN_BASE_URL,
  MessageItemType,
  MessageState,
  MessageType,
  STALE_TOKEN_ERRCODE,
  UploadMediaType,
  buildMediaAesKeyBase64,
  fetchBotQrCode,
  getUpdates,
  notifyStart,
  notifyStop,
  pollQrStatus,
  resolveFileName,
  sendMessage,
  uploadFileToWeixinCdn,
  type MessageItem,
  type WeixinApiOptions,
  type WeixinMessage,
} from "./weixin-api.js";

const MAX_QR_REFRESH_COUNT = 3;
const LOGIN_TIMEOUT_MS = 480_000;

export interface WeixinChannelOptions {
  store: StateStore;
  /** Override baseUrl (used in unit tests with mock HTTP server). */
  defaultBaseUrl?: string;
  /** Override cdnBaseUrl (used in unit tests). */
  defaultCdnBaseUrl?: string;
  /** Disable QR PNG file generation on disk (default false). */
  skipQrFile?: boolean;
  /** Poll retry delay in ms (default 1000). */
  pollDelayMs?: number;
  /** Long poll timeout in ms (default 35000). */
  longPollTimeoutMs?: number;
}

function generateClientId(): string {
  return `chatconnect-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
}

function extractInboundText(msg: WeixinMessage): { text: string; mediaType?: string } {
  const items = msg.item_list ?? [];
  const parts: string[] = [];
  let mediaType: string | undefined;

  for (const item of items) {
    switch (item.type) {
      case MessageItemType.TEXT:
        if (item.text_item?.text) parts.push(item.text_item.text);
        break;
      case MessageItemType.VOICE:
        mediaType = mediaType ?? "voice";
        parts.push(item.voice_item?.text ? `[语音] ${item.voice_item.text}` : "[语音]");
        break;
      case MessageItemType.IMAGE:
        mediaType = mediaType ?? "image";
        parts.push("[图片]");
        break;
      case MessageItemType.VIDEO:
        mediaType = mediaType ?? "video";
        parts.push("[视频]");
        break;
      case MessageItemType.FILE:
        mediaType = mediaType ?? "file";
        parts.push(item.file_item?.file_name ? `[文件] ${item.file_item.file_name}` : "[文件]");
        break;
      default:
        break;
    }
  }

  return {
    text: parts.join("\n").trim() || "[消息]",
    mediaType,
  };
}

export class WeixinChannel {
  private readonly store: StateStore;
  private readonly defaultBaseUrl: string;
  private readonly defaultCdnBaseUrl: string;
  private readonly skipQrFile: boolean;
  private readonly pollDelayMs: number;
  private readonly longPollTimeoutMs: number;

  private loginState: QrLoginState = {
    platform: "weixin",
    phase: "idle",
    message: "未开始登录",
    updatedAt: Date.now(),
  };
  private loginAbort: AbortController | null = null;
  private loginTask: Promise<void> | null = null;
  private pendingVerifyCode: string | undefined;
  private verifyCodeResolver: ((code: string) => void) | null = null;

  private monitorAbort: AbortController | null = null;
  private monitorTask: Promise<void> | null = null;
  private monitoring = false;
  private sessionExpired = false;
  private lastError: string | undefined;

  constructor(opts: WeixinChannelOptions) {
    this.store = opts.store;
    this.defaultBaseUrl = opts.defaultBaseUrl ?? DEFAULT_WEIXIN_BASE_URL;
    this.defaultCdnBaseUrl = opts.defaultCdnBaseUrl ?? DEFAULT_WEIXIN_CDN_BASE_URL;
    this.skipQrFile = opts.skipQrFile ?? false;
    this.pollDelayMs = opts.pollDelayMs ?? 1000;
    this.longPollTimeoutMs = opts.longPollTimeoutMs ?? 35_000;
  }

  private getApiOpts(account: WeixinAccount, timeoutMs = 15_000): WeixinApiOptions {
    return {
      baseUrl: account.baseUrl || this.defaultBaseUrl,
      token: account.botToken,
      timeoutMs,
    };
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
    const qrFilePath = path.join(this.store.dataDir, "qr-weixin.png");
    await QRCode.toFile(qrFilePath, url, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 320,
    });
    return { qrDataUrl, qrFilePath };
  }

  // ── Status ──

  getStatus(): ChannelStatus {
    const account = this.store.getWeixinAccount();
    const contextTokenCount = account ? Object.keys(account.contextTokens ?? {}).length : 0;
    return {
      platform: "weixin",
      configured: Boolean(account?.botToken),
      connected: Boolean(account?.botToken) && !this.sessionExpired,
      monitoring: this.monitoring,
      sessionExpired: this.sessionExpired,
      accountId: account?.accountId,
      userId: account?.userId,
      defaultTarget: account?.userId,
      contextTokenCount,
      lastError: this.lastError,
      login: { ...this.loginState },
    };
  }

  getLoginStatus(): QrLoginState {
    return { ...this.loginState };
  }

  // ── Non-blocking QR Login ──

  async startQrLogin(force = false): Promise<QrLoginState> {
    if (
      !force &&
      (this.loginState.phase === "pending" ||
        this.loginState.phase === "scanned" ||
        this.loginState.phase === "need_verifycode") &&
      this.loginState.qrUrl
    ) {
      return { ...this.loginState };
    }

    this.cancelQrLogin();

    const abort = new AbortController();
    this.loginAbort = abort;
    this.pendingVerifyCode = undefined;

    const existingAccount = this.store.getWeixinAccount();
    const localTokens = existingAccount?.botToken ? [existingAccount.botToken] : [];

    const qrResp = await fetchBotQrCode(this.defaultBaseUrl, localTokens, DEFAULT_BOT_TYPE);
    const { qrDataUrl, qrFilePath } = await this.renderQr(qrResp.qrcode_img_content);

    this.loginState = {
      platform: "weixin",
      phase: "pending",
      qrUrl: qrResp.qrcode_img_content,
      qrDataUrl,
      qrFilePath,
      message: "请使用手机微信扫描二维码并确认连接。",
      updatedAt: Date.now(),
    };

    this.loginTask = this.runLoginPollLoop(qrResp.qrcode, abort.signal).catch((err) => {
      if (!abort.signal.aborted) {
        this.loginState = {
          ...this.loginState,
          phase: "error",
          error: err instanceof Error ? err.message : String(err),
          message: `微信登录轮询出错: ${err instanceof Error ? err.message : String(err)}`,
          updatedAt: Date.now(),
        };
      }
    });

    return { ...this.loginState };
  }

  submitVerifyCode(code: string): { accepted: boolean; message: string } {
    const trimmed = code.trim();
    if (!trimmed) {
      return { accepted: false, message: "验证码不能为空" };
    }
    if (this.loginState.phase !== "need_verifycode") {
      return { accepted: false, message: "当前不需要输入验证码" };
    }
    this.pendingVerifyCode = trimmed;
    if (this.verifyCodeResolver) {
      const resolve = this.verifyCodeResolver;
      this.verifyCodeResolver = null;
      resolve(trimmed);
    }
    this.loginState = {
      ...this.loginState,
      phase: "scanned",
      message: "已提交配对码，正在验证...",
      updatedAt: Date.now(),
    };
    return { accepted: true, message: "配对码已提交，正在向微信服务器验证。" };
  }

  cancelQrLogin(): void {
    if (this.loginAbort) {
      this.loginAbort.abort();
      this.loginAbort = null;
    }
    if (this.verifyCodeResolver) {
      this.verifyCodeResolver("");
      this.verifyCodeResolver = null;
    }
    this.pendingVerifyCode = undefined;
    if (
      this.loginState.phase === "pending" ||
      this.loginState.phase === "scanned" ||
      this.loginState.phase === "need_verifycode"
    ) {
      this.loginState = {
        platform: "weixin",
        phase: "cancelled",
        message: "微信扫码登录已取消。",
        updatedAt: Date.now(),
      };
    }
  }

  private waitForVerifyCode(signal: AbortSignal): Promise<string> {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve("");
        return;
      }
      const onAbort = () => {
        this.verifyCodeResolver = null;
        resolve("");
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.verifyCodeResolver = (code: string) => {
        signal.removeEventListener("abort", onAbort);
        resolve(code);
      };
    });
  }

  private async runLoginPollLoop(initialQrcode: string, signal: AbortSignal): Promise<void> {
    let qrcode = initialQrcode;
    let pollBaseUrl = this.defaultBaseUrl;
    let qrRefreshCount = 1;
    const deadline = Date.now() + LOGIN_TIMEOUT_MS;

    while (!signal.aborted && Date.now() < deadline) {
      let statusResp;
      try {
        statusResp = await pollQrStatus(
          pollBaseUrl,
          qrcode,
          this.pendingVerifyCode,
          signal,
          this.longPollTimeoutMs,
        );
      } catch (err) {
        if (signal.aborted) return;
        this.lastError = err instanceof Error ? err.message : String(err);
        await new Promise((r) => setTimeout(r, this.pollDelayMs));
        continue;
      }

      if (signal.aborted) return;

      switch (statusResp.status) {
        case "wait":
          break;
        case "scaned":
          if (this.pendingVerifyCode) {
            this.pendingVerifyCode = undefined;
          }
          this.loginState = {
            ...this.loginState,
            phase: "scanned",
            message: "已扫码，请在手机微信上点击确认。",
            updatedAt: Date.now(),
          };
          break;
        case "scaned_but_redirect":
          if (statusResp.redirect_host) {
            const host = statusResp.redirect_host.trim();
            pollBaseUrl = /^https?:\/\//i.test(host) ? host : `https://${host}`;
          }
          this.loginState = {
            ...this.loginState,
            phase: "scanned",
            message: "已扫码，正在切换至指定微信节点...",
            updatedAt: Date.now(),
          };
          break;
        case "need_verifycode": {
          const isRetry = Boolean(this.pendingVerifyCode);
          this.loginState = {
            ...this.loginState,
            phase: "need_verifycode",
            message: isRetry
              ? "配对码不匹配，请重新输入手机微信上显示的数字。"
              : "请输入手机微信上显示的数字配对码。",
            updatedAt: Date.now(),
          };
          const code = await this.waitForVerifyCode(signal);
          if (signal.aborted || !code) return;
          continue;
        }
        case "verify_code_blocked":
        case "expired": {
          this.pendingVerifyCode = undefined;
          qrRefreshCount += 1;
          if (qrRefreshCount > MAX_QR_REFRESH_COUNT) {
            this.loginState = {
              platform: "weixin",
              phase: "expired",
              message:
                statusResp.status === "verify_code_blocked"
                  ? "配对码错误次数过多，请重新发起扫码登录。"
                  : "二维码多次过期，请重新发起扫码登录。",
              updatedAt: Date.now(),
            };
            return;
          }
          const refreshed = await fetchBotQrCode(this.defaultBaseUrl, [], DEFAULT_BOT_TYPE);
          qrcode = refreshed.qrcode;
          pollBaseUrl = this.defaultBaseUrl;
          const { qrDataUrl, qrFilePath } = await this.renderQr(refreshed.qrcode_img_content);
          this.loginState = {
            platform: "weixin",
            phase: "pending",
            qrUrl: refreshed.qrcode_img_content,
            qrDataUrl,
            qrFilePath,
            message: `二维码已自动刷新 (${qrRefreshCount}/${MAX_QR_REFRESH_COUNT})，请重新扫码。`,
            updatedAt: Date.now(),
          };
          break;
        }
        case "binded_redirect":
          this.loginState = {
            platform: "weixin",
            phase: "already_connected",
            message: "该微信机器人已绑定当前设备，无需重复连接。",
            updatedAt: Date.now(),
          };
          this.sessionExpired = false;
          if (this.store.getWeixinAccount()) {
            void this.startMonitor();
          }
          return;
        case "confirmed": {
          if (!statusResp.ilink_bot_id || !statusResp.bot_token) {
            this.loginState = {
              ...this.loginState,
              phase: "error",
              error: "登录确认成功但缺少 ilink_bot_id 或 bot_token",
              message: "登录失败：服务器返回的凭据不完整。",
              updatedAt: Date.now(),
            };
            return;
          }
          const existing = this.store.getWeixinAccount();
          const account: WeixinAccount = {
            accountId: statusResp.ilink_bot_id,
            botToken: statusResp.bot_token,
            baseUrl: statusResp.baseurl?.trim() || this.defaultBaseUrl,
            cdnBaseUrl: this.defaultCdnBaseUrl,
            userId: statusResp.ilink_user_id ?? existing?.userId,
            syncBuf: "",
            contextTokens: existing?.accountId === statusResp.ilink_bot_id ? existing.contextTokens : {},
            connectedAt: Date.now(),
          };
          this.store.saveWeixinAccount(account);
          if (account.userId) {
            this.store.saveContactAlias({
              platform: "weixin",
              targetId: account.userId,
              alias: "me",
              label: "我的微信",
            });
          }
          this.sessionExpired = false;
          this.lastError = undefined;
          this.loginState = {
            platform: "weixin",
            phase: "connected",
            accountId: account.accountId,
            userId: account.userId,
            message: "微信机器人连接成功！请先在微信中给机器人发一条消息以激活回复上下文。",
            updatedAt: Date.now(),
          };
          void this.startMonitor();
          return;
        }
      }

      if (this.pollDelayMs > 0) {
        await new Promise((r) => setTimeout(r, this.pollDelayMs));
      }
    }

    if (!signal.aborted) {
      this.loginState = {
        platform: "weixin",
        phase: "expired",
        message: "微信扫码登录超时，请重试。",
        updatedAt: Date.now(),
      };
    }
  }

  // ── Background Long-Poll Monitor ──

  async startMonitor(): Promise<void> {
    const account = this.store.getWeixinAccount();
    if (!account?.botToken) return;
    if (this.monitoring) return;

    this.monitorAbort = new AbortController();
    const signal = this.monitorAbort.signal;
    this.monitoring = true;
    this.sessionExpired = false;
    this.lastError = undefined;

    try {
      await notifyStart(this.getApiOpts(account));
    } catch {
      // Non-fatal; proceed to long-poll
    }

    this.monitorTask = this.runMonitorLoop(signal).finally(() => {
      this.monitoring = false;
    });
  }

  private async runMonitorLoop(signal: AbortSignal): Promise<void> {
    let nextTimeoutMs = this.longPollTimeoutMs;

    while (!signal.aborted) {
      const account = this.store.getWeixinAccount();
      if (!account?.botToken) break;

      try {
        const resp = await getUpdates(
          this.getApiOpts(account, nextTimeoutMs),
          account.syncBuf ?? "",
          signal,
        );
        if (signal.aborted) break;

        if (resp.errcode === STALE_TOKEN_ERRCODE) {
          this.sessionExpired = true;
          this.lastError = `微信会话已过期 (errcode=${STALE_TOKEN_ERRCODE})，请重新扫码登录。`;
          break;
        }

        if (resp.ret && resp.ret !== 0) {
          this.lastError = `getUpdates ret=${resp.ret} errmsg=${resp.errmsg ?? ""}`;
          await new Promise((r) => setTimeout(r, Math.max(this.pollDelayMs, 2000)));
          continue;
        }

        if (typeof resp.longpolling_timeout_ms === "number" && Number.isFinite(resp.longpolling_timeout_ms)) {
          nextTimeoutMs = Math.min(120_000, Math.max(5_000, resp.longpolling_timeout_ms));
        }

        if (resp.get_updates_buf !== undefined) {
          this.store.setWeixinSyncBuf(resp.get_updates_buf);
        }

        if (Array.isArray(resp.msgs)) {
          for (const msg of resp.msgs) {
            this.handleInboundMessage(msg);
          }
        }
      } catch (err) {
        if (signal.aborted) break;
        this.lastError = err instanceof Error ? err.message : String(err);
        await new Promise((r) => setTimeout(r, Math.max(this.pollDelayMs, 2000)));
      }
    }
  }

  private handleInboundMessage(msg: WeixinMessage): void {
    if (msg.message_type === MessageType.BOT) return;
    const fromUserId = msg.from_user_id?.trim();
    if (!fromUserId) return;

    if (msg.context_token) {
      this.store.setWeixinContextToken(fromUserId, msg.context_token);
    }

    const account = this.store.getWeixinAccount();
    if (account && !account.userId) {
      this.store.saveWeixinAccount({ ...account, userId: fromUserId });
    }

    this.store.upsertContact({
      platform: "weixin",
      targetId: fromUserId,
      aliases: account?.userId === fromUserId ? ["me"] : undefined,
      lastSeenAt: msg.create_time_ms ?? Date.now(),
    });

    const { text, mediaType } = extractInboundText(msg);
    this.store.appendMessage({
      platform: "weixin",
      direction: "inbound",
      peerId: fromUserId,
      text,
      mediaType,
      msgId: msg.message_id,
      timestamp: msg.create_time_ms ?? Date.now(),
    });
  }

  async stop(): Promise<void> {
    this.cancelQrLogin();
    const wasMonitoring = this.monitoring;
    if (this.monitorAbort) {
      this.monitorAbort.abort();
      this.monitorAbort = null;
    }
    this.monitoring = false;
    if (wasMonitoring) {
      const account = this.store.getWeixinAccount();
      if (account?.botToken) {
        try {
          await notifyStop({ ...this.getApiOpts(account), timeoutMs: 5000 });
        } catch {
          // Ignore shutdown errors
        }
      }
    }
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
    this.store.clearWeixinAccount();
    this.sessionExpired = false;
    this.lastError = undefined;
    this.loginState = {
      platform: "weixin",
      phase: "idle",
      message: "已退出微信机器人登录。",
      updatedAt: Date.now(),
    };
  }

  // ── Outbound Sending ──

  async sendText(to: string | undefined, text: string): Promise<SendTextResult> {
    const account = this.store.getWeixinAccount();
    if (!account?.botToken) {
      return {
        ok: false,
        platform: "weixin",
        to: to ?? "",
        error: "微信机器人尚未连接，请先调用 im_weixin_login_start 扫码登录。",
      };
    }

    const target = this.store.resolveTarget("weixin", to);
    if (!target) {
      return {
        ok: false,
        platform: "weixin",
        to: to ?? "",
        error: "找不到微信发送目标，请先在微信中给机器人发一条消息，或指定 targetId。",
      };
    }

    const contextToken = this.store.getWeixinContextToken(target);
    const warning = contextToken
      ? undefined
      : "未缓存该用户的 context_token；若对方未收到消息，请先在微信中给机器人发一条消息（例如“hi”）再重试。";

    const clientId = generateClientId();
    try {
      const resp = await sendMessage(this.getApiOpts(account), {
        msg: {
          from_user_id: "",
          to_user_id: target,
          client_id: clientId,
          message_type: MessageType.BOT,
          message_state: MessageState.FINISH,
          item_list: [{ type: MessageItemType.TEXT, text_item: { text } }],
          ...(contextToken ? { context_token: contextToken } : {}),
        },
      });
      this.store.appendMessage({
        platform: "weixin",
        direction: "outbound",
        peerId: target,
        text,
        msgId: resp.message_id ?? clientId,
      });
      return {
        ok: true,
        platform: "weixin",
        to: target,
        messageId: clientId,
        serverMessageId: resp.message_id,
        warning,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const hint = !contextToken ? " 提示：请先在微信中向机器人发送一条消息以激活 context_token。" : "";
      return {
        ok: false,
        platform: "weixin",
        to: target,
        error: `${msg}${hint}`,
      };
    }
  }

  async sendMedia(params: {
    to?: string;
    filePath: string;
    mediaKind?: MediaKind;
    caption?: string;
  }): Promise<SendTextResult> {
    const account = this.store.getWeixinAccount();
    if (!account?.botToken) {
      return {
        ok: false,
        platform: "weixin",
        to: params.to ?? "",
        error: "微信机器人尚未连接，请先扫码登录。",
      };
    }
    const target = this.store.resolveTarget("weixin", params.to);
    if (!target) {
      return {
        ok: false,
        platform: "weixin",
        to: params.to ?? "",
        error: "找不到微信发送目标，请先在微信中给机器人发一条消息，或指定 targetId。",
      };
    }
    const localPath = normalizeLocalPath(params.filePath);
    if (!fs.existsSync(localPath)) {
      return {
        ok: false,
        platform: "weixin",
        to: target,
        error: `本地文件不存在: ${localPath}`,
      };
    }

    const stat = fs.statSync(localPath);
    if (!stat.isFile()) {
      return {
        ok: false,
        platform: "weixin",
        to: target,
        error: `目标路径不是普通文件: ${localPath}`,
      };
    }
    if (stat.size === 0) {
      return {
        ok: false,
        platform: "weixin",
        to: target,
        error: `不能发送空文件 (0 字节): ${localPath}`,
      };
    }

    const kind = params.mediaKind ?? "file";
    // Keep upload media_type consistent with outgoing MessageItemType:
    // image -> IMAGE, video -> VIDEO, file/voice -> FILE (matches openclaw-weixin fallback).
    const uploadType =
      kind === "image"
        ? UploadMediaType.IMAGE
        : kind === "video"
          ? UploadMediaType.VIDEO
          : UploadMediaType.FILE;

    const contextToken = this.store.getWeixinContextToken(target);
    const warning = contextToken
      ? undefined
      : "未缓存该用户的 context_token；若对方未收到文件，请先在微信中给机器人发一条消息（例如“hi”）再重试。";
    const apiOpts = this.getApiOpts(account, 30_000);

    try {
      const uploaded = await uploadFileToWeixinCdn({
        filePath: localPath,
        toUserId: target,
        opts: apiOpts,
        cdnBaseUrl: account.cdnBaseUrl || this.defaultCdnBaseUrl,
        mediaType: uploadType,
      });

      const aesKeyBase64 = buildMediaAesKeyBase64(uploaded.aeskeyHex);
      const fileName = resolveFileName(localPath);

      let mediaItem: MessageItem;
      if (kind === "image") {
        mediaItem = {
          type: MessageItemType.IMAGE,
          image_item: {
            media: {
              encrypt_query_param: uploaded.downloadEncryptedQueryParam,
              aes_key: aesKeyBase64,
              encrypt_type: 1,
            },
            mid_size: uploaded.fileSizeCiphertext,
          },
        };
      } else if (kind === "video") {
        mediaItem = {
          type: MessageItemType.VIDEO,
          video_item: {
            media: {
              encrypt_query_param: uploaded.downloadEncryptedQueryParam,
              aes_key: aesKeyBase64,
              encrypt_type: 1,
            },
            video_size: uploaded.fileSizeCiphertext,
          },
        };
      } else {
        mediaItem = {
          type: MessageItemType.FILE,
          file_item: {
            media: {
              encrypt_query_param: uploaded.downloadEncryptedQueryParam,
              aes_key: aesKeyBase64,
              encrypt_type: 1,
            },
            file_name: fileName,
            len: String(uploaded.fileSize),
          },
        };
      }

      if (params.caption?.trim()) {
        await sendMessage(apiOpts, {
          msg: {
            from_user_id: "",
            to_user_id: target,
            client_id: generateClientId(),
            message_type: MessageType.BOT,
            message_state: MessageState.FINISH,
            item_list: [{ type: MessageItemType.TEXT, text_item: { text: params.caption.trim() } }],
            ...(contextToken ? { context_token: contextToken } : {}),
          },
        });
      }

      const clientId = generateClientId();
      const resp = await sendMessage(apiOpts, {
        msg: {
          from_user_id: "",
          to_user_id: target,
          client_id: clientId,
          message_type: MessageType.BOT,
          message_state: MessageState.FINISH,
          item_list: [mediaItem],
          ...(contextToken ? { context_token: contextToken } : {}),
        },
      });

      this.store.appendMessage({
        platform: "weixin",
        direction: "outbound",
        peerId: target,
        text: params.caption?.trim() ? `${params.caption.trim()} [${kind}: ${fileName}]` : `[${kind}: ${fileName}]`,
        mediaType: kind,
        msgId: resp.message_id ?? clientId,
      });

      return {
        ok: true,
        platform: "weixin",
        to: target,
        messageId: clientId,
        serverMessageId: resp.message_id,
        warning,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const hint = !contextToken ? " 提示：请先在微信中向机器人发送一条消息以激活 context_token。" : "";
      return {
        ok: false,
        platform: "weixin",
        to: target,
        error: `${msg}${hint}`,
      };
    }
  }
}
