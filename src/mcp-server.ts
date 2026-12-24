// MUST run before any imports so no library can corrupt MCP JSON-RPC stdout.
console.log = (...args: unknown[]) => console.error(...args);
console.info = (...args: unknown[]) => console.error(...args);

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { QqChannel } from "./channels/qq.js";
import { TelegramChannel } from "./channels/telegram.js";
import { WeixinChannel } from "./channels/weixin.js";
import { StateStore } from "./store/state-store.js";
import type { BridgeStatus, UiLocale } from "./types.js";
import { detectMediaKind } from "./utils/media.js";

const ENTRYPOINT_TITLES: Record<UiLocale, { entrypoint: string; openToolTitle: string }> = {
  "zh-CN": {
    entrypoint: "聊天机器人",
    openToolTitle: "打开聊天机器人控制台",
  },
  "zh-TW": {
    entrypoint: "聊天機器人",
    openToolTitle: "開啟聊天機器人控制台",
  },
  en: {
    entrypoint: "Chat Bot",
    openToolTitle: "Open Chat Bot Console",
  },
};

function buildDashboardMeta(locale: UiLocale): Record<string, unknown> {
  const label = ENTRYPOINT_TITLES[locale].entrypoint;
  return {
    ui: { resourceUri: APP_URI },
    "com.google.antigravity/ui": {
      entrypoints: [
        { type: "aux_pane", title: label },
        { type: "global", title: label },
      ],
    },
  };
}

const APP_URI = "ui://antigravity-chatconnect/dashboard.html";
const MIME_MCP_APP = "text/html;profile=mcp-app";

function parseDataDirArg(argv: string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--data-dir" && argv[i + 1]) {
      return argv[i + 1];
    }
    if (argv[i].startsWith("--data-dir=")) {
      return argv[i].slice("--data-dir=".length);
    }
  }
  return (
    process.env.ANTIGRAVITY_CHATCONNECT_DATA_DIR ||
    process.env.AGY_CONNECT_DATA_DIR ||
    path.join(os.homedir(), ".antigravity-chatconnect")
  );
}

function loadAppHtml(): string {
  const candidates = [
    process.env.ANTIGRAVITY_CHATCONNECT_APP_HTML,
    process.env.AGY_CONNECT_APP_HTML,
    path.join(__dirname, "ui", "app.html"),
    path.join(__dirname, "..", "dist", "ui", "app.html"),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, "utf-8");
    }
  }
  return "<!doctype html><html><body><p>Antigravity-ChatConnect UI bundle not found. Run npm run build.</p></body></html>";
}

function buildStatus(
  store: StateStore,
  weixin: WeixinChannel,
  qq: QqChannel,
  telegram: TelegramChannel,
): BridgeStatus {
  return {
    dataDir: store.dataDir,
    weixin: weixin.getStatus(),
    qq: qq.getStatus(),
    telegram: telegram.getStatus(),
    contactCount: store.getContactCount(),
    messageCount: store.getMessageCount(),
    updatedAt: Date.now(),
  };
}

function buildDashboardState(
  store: StateStore,
  weixin: WeixinChannel,
  qq: QqChannel,
  telegram: TelegramChannel,
) {
  return {
    locale: store.getLocale(),
    status: buildStatus(store, weixin, qq, telegram),
    contacts: store.listContacts(),
    messages: store.getMessages({ limit: 50 }),
  };
}

function formatStatusText(status: BridgeStatus): string {
  const wx = status.weixin;
  const qq = status.qq;
  const tg = status.telegram;
  const wxLine = wx.connected
    ? `WeChat (iLink): connected (bot=${wx.accountId ?? "?"}, user=${wx.userId ?? "?"}, contextTokens=${wx.contextTokenCount ?? 0})`
    : wx.sessionExpired
      ? `WeChat (iLink): session expired, re-login required`
      : wx.configured
        ? `WeChat (iLink): configured (monitoring=${wx.monitoring})`
        : `WeChat (iLink): not connected (login phase: ${wx.login.phase})`;
  const qqLine = qq.connected
    ? `QQ Bot: connected (appId=${qq.accountId ?? "?"}, defaultTarget=${qq.defaultTarget ?? "?"})`
    : qq.configured
      ? `QQ Bot: configured (appId=${qq.accountId ?? "?"}, monitoring=${qq.monitoring})`
      : `QQ Bot: not connected (login phase: ${qq.login.phase})`;
  const tgLine = tg.connected
    ? `Telegram Bot: connected (bot=${tg.accountId ?? "?"}, defaultChatId=${tg.defaultTarget ?? "?"})`
    : tg.configured
      ? `Telegram Bot: configured (bot=${tg.accountId ?? "?"}, monitoring=${tg.monitoring})`
      : `Telegram Bot: not configured`;
  return `${wxLine}\n${qqLine}\n${tgLine}\nContacts: ${status.contactCount}, Messages: ${status.messageCount}\nData dir: ${status.dataDir}`;
}

async function main(): Promise<void> {
  const dataDir = parseDataDirArg(process.argv.slice(2));
  const store = new StateStore(dataDir);
  const weixin = new WeixinChannel({ store });
  const qq = new QqChannel({ store });
  const telegram = new TelegramChannel({ store });

  // Non-blocking auto-resume for previously connected bots
  if (store.getWeixinAccount()?.botToken) {
    void weixin.startMonitor();
  }
  if (store.getQqAccount()?.appId && store.getQqAccount()?.appSecret) {
    void qq.startGateway();
  }
  if (store.getTelegramAccount()?.botToken) {
    void telegram.startMonitor();
  }

  const server = new McpServer({
    name: "Antigravity-ChatConnect",
    version: "1.0.0",
  });

  // UI Resource for MCP App
  server.registerResource(
    "Antigravity-ChatConnect Dashboard",
    APP_URI,
    {
      mimeType: MIME_MCP_APP,
      description: "Interactive QR login, status, messaging, file sending, and inbox console for QQ & WeChat bots.",
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: APP_URI,
          mimeType: MIME_MCP_APP,
          text: loadAppHtml(),
        },
      ],
    }),
  );

  const INLINE_META = {
    ui: { resourceUri: APP_URI },
  };

  const APP_ONLY_META = {
    ui: { visibility: ["app"] },
  };

  const initialLocale = store.getLocale();

  const dashboardTool = server.registerTool(
    "im_open_dashboard",
    {
      title: ENTRYPOINT_TITLES[initialLocale].openToolTitle,
      description: "Open the interactive Antigravity-ChatConnect dashboard (聊天机器人) for WeChat, QQ & Telegram bots, QR login, sending messages/files, and language switching.",
      inputSchema: {},
      _meta: buildDashboardMeta(initialLocale),
    },
    async () => {
      const state = buildDashboardState(store, weixin, qq, telegram);
      return {
        content: [{ type: "text", text: formatStatusText(state.status) }],
        structuredContent: state,
      };
    },
  );

  server.registerTool(
    "im_app_state",
    {
      title: "Read dashboard state (app-only)",
      description: "Internal app-only tool used by the Antigravity-ChatConnect dashboard UI to refresh state.",
      inputSchema: {},
      _meta: APP_ONLY_META,
    },
    async () => {
      const state = buildDashboardState(store, weixin, qq, telegram);
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: state,
      };
    },
  );

  server.registerTool(
    "im_app_set_locale",
    {
      title: "Set dashboard language (app-only)",
      description: "Persist UI locale ('zh-CN', 'zh-TW', or 'en') for the Antigravity-ChatConnect dashboard.",
      inputSchema: {
        locale: z.enum(["zh-CN", "zh-TW", "en"]).describe("UI language code."),
      },
      _meta: APP_ONLY_META,
    },
    async ({ locale }) => {
      const savedLocale = store.setLocale(locale);
      dashboardTool.update({
        title: ENTRYPOINT_TITLES[savedLocale].openToolTitle,
        _meta: buildDashboardMeta(savedLocale),
      });
      const state = buildDashboardState(store, weixin, qq, telegram);
      return {
        content: [{ type: "text", text: `locale=${state.locale}` }],
        structuredContent: state,
      };
    },
  );

  server.registerTool(
    "im_status",
    {
      title: "查看微信/QQ/Telegram 机器人状态",
      description: "Check connection status, bound account IDs, QR login state, and message counts for WeChat (iLink), QQ, and Telegram bots.",
      inputSchema: {},
    },
    async () => {
      const status = buildStatus(store, weixin, qq, telegram);
      return {
        content: [{ type: "text", text: formatStatusText(status) }],
        structuredContent: status as unknown as Record<string, unknown>,
      };
    },
  );

  // ── WeChat (iLink ClawBot) Tools ──

  server.registerTool(
    "im_weixin_login_start",
    {
      title: "微信机器人扫码登录",
      description: "Start non-blocking WeChat personal bot QR login via Tencent iLink ClawBot protocol. Displays QR code inline and saves PNG locally.",
      inputSchema: {
        force: z.boolean().optional().describe("Force generating a new QR code even if one is active."),
      },
      _meta: INLINE_META,
    },
    async ({ force }) => {
      try {
        await weixin.startQrLogin(Boolean(force));
        const state = buildDashboardState(store, weixin, qq, telegram);
        const login = state.status.weixin.login;
        return {
          content: [
            {
              type: "text",
              text: `${login.message}\nQR URL: ${login.qrUrl ?? "(none)"}${login.qrFilePath ? `\nQR PNG: ${login.qrFilePath}` : ""}\n请扫码后调用 im_weixin_login_status 检查绑定结果。`,
            },
          ],
          structuredContent: state,
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `微信登录启动失败: ${err instanceof Error ? err.message : String(err)}` }],
        };
      }
    },
  );

  server.registerTool(
    "im_weixin_login_status",
    {
      title: "查询微信扫码状态",
      description: "Check the current WeChat iLink QR login phase (pending/scanned/need_verifycode/connected/expired/error).",
      inputSchema: {},
    },
    async () => {
      const login = weixin.getLoginStatus();
      const status = weixin.getStatus();
      return {
        content: [{ type: "text", text: `WeChat login phase: ${login.phase} — ${login.message}` }],
        structuredContent: { login, status } as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "im_weixin_submit_verify_code",
    {
      title: "提交微信配对码",
      description: "Submit the numeric pairing verification code shown in mobile WeChat when login phase is need_verifycode.",
      inputSchema: {
        code: z.string().min(1).describe("Numeric pairing code displayed in mobile WeChat."),
      },
    },
    async ({ code }) => {
      const result = weixin.submitVerifyCode(code);
      return {
        isError: !result.accepted,
        content: [{ type: "text", text: result.message }],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "im_weixin_logout",
    {
      title: "退出微信机器人",
      description: "Stop monitoring and remove stored WeChat iLink bot credentials.",
      inputSchema: {},
    },
    async () => {
      await weixin.logout();
      const status = buildStatus(store, weixin, qq, telegram);
      return {
        content: [{ type: "text", text: "已退出微信机器人登录并清除本地凭证。" }],
        structuredContent: status as unknown as Record<string, unknown>,
      };
    },
  );

  // ── QQ Bot Tools ──

  server.registerTool(
    "im_qq_login_start",
    {
      title: "QQ 机器人扫码绑定",
      description: "Start non-blocking QQ Bot one-scan QR binding via official @tencent-connect/qqbot-connector. Displays QR code inline and saves PNG locally.",
      inputSchema: {
        force: z.boolean().optional().describe("Force generating a new QR code even if one is active."),
      },
      _meta: INLINE_META,
    },
    async ({ force }) => {
      try {
        await qq.startQrLogin(Boolean(force));
        const state = buildDashboardState(store, weixin, qq, telegram);
        const login = state.status.qq.login;
        return {
          content: [
            {
              type: "text",
              text: `${login.message}\nQR URL: ${login.qrUrl ?? "(none)"}${login.qrFilePath ? `\nQR PNG: ${login.qrFilePath}` : ""}\n请扫码后调用 im_qq_login_status 检查绑定结果。`,
            },
          ],
          structuredContent: state,
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `QQ 扫码绑定启动失败: ${err instanceof Error ? err.message : String(err)}` }],
        };
      }
    },
  );

  server.registerTool(
    "im_qq_login_status",
    {
      title: "查询 QQ 扫码状态",
      description: "Check the current QQ Bot QR binding phase (pending/connected/error/cancelled).",
      inputSchema: {},
    },
    async () => {
      const login = qq.getLoginStatus();
      const status = qq.getStatus();
      return {
        content: [{ type: "text", text: `QQ login phase: ${login.phase} — ${login.message}` }],
        structuredContent: { login, status } as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "im_qq_configure",
    {
      title: "手动配置 QQ 机器人",
      description: "Configure QQ Bot manually with AppID and AppSecret from q.qq.com Open Platform.",
      inputSchema: {
        appId: z.string().min(1).describe("QQ Bot AppID."),
        appSecret: z.string().min(1).describe("QQ Bot AppSecret / ClientSecret."),
        sandbox: z.boolean().optional().describe("Use sandbox.api.sgroup.qq.com when true."),
        defaultTarget: z.string().optional().describe("Optional default target openid or group:<groupOpenid>."),
      },
    },
    async (args) => {
      try {
        const status = await qq.configureManual(args);
        return {
          content: [{ type: "text", text: `QQ Bot 已配置并启动网关 (AppID: ${args.appId})` }],
          structuredContent: status as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `QQ Bot 配置失败: ${err instanceof Error ? err.message : String(err)}` }],
        };
      }
    },
  );

  server.registerTool(
    "im_qq_logout",
    {
      title: "解绑 QQ 机器人",
      description: "Disconnect QQ Bot gateway and remove stored QQ Bot credentials.",
      inputSchema: {},
    },
    async () => {
      await qq.logout();
      const status = buildStatus(store, weixin, qq, telegram);
      return {
        content: [{ type: "text", text: "已解除 QQ 机器人绑定并清除本地凭证。" }],
        structuredContent: status as unknown as Record<string, unknown>,
      };
    },
  );

  // ── Telegram Bot Tools ──

  server.registerTool(
    "im_telegram_configure",
    {
      title: "配置 Telegram 机器人",
      description: "Configure and verify a Telegram Bot using a Bot Token from @BotFather. Starts long-polling updates and auto-captures the first sender's chat_id as default 'me' if omitted.",
      inputSchema: {
        botToken: z.string().min(1).describe("Telegram Bot Token from @BotFather."),
        defaultChatId: z.string().optional().describe("Optional default target chat_id (numeric user or group ID, or @channel)."),
        apiBaseUrl: z.string().optional().describe("Optional custom Telegram Bot API base URL (default: https://api.telegram.org)."),
      },
    },
    async (args) => {
      try {
        const status = await telegram.configure(args);
        return {
          content: [
            {
              type: "text",
              text: `Telegram 机器人已连接 (${status.accountId ?? "unknown"})${status.defaultTarget ? `，默认目标: ${status.defaultTarget}` : "。请先在 Telegram 给机器人发一条消息（如 /start）以自动绑定默认 chat_id。"}`,
            },
          ],
          structuredContent: status as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `Telegram 机器人配置失败: ${err instanceof Error ? err.message : String(err)}` }],
        };
      }
    },
  );

  server.registerTool(
    "im_telegram_logout",
    {
      title: "解绑 Telegram 机器人",
      description: "Stop Telegram Bot polling and remove stored Telegram Bot credentials.",
      inputSchema: {},
    },
    async () => {
      await telegram.logout();
      const status = buildStatus(store, weixin, qq, telegram);
      return {
        content: [{ type: "text", text: "已解除 Telegram 机器人绑定并清除本地凭证。" }],
        structuredContent: status as unknown as Record<string, unknown>,
      };
    },
  );

  // ── Messaging & Contacts Tools ──

  server.registerTool(
    "im_send_message",
    {
      title: "发送微信/QQ/Telegram 机器人消息",
      description: "Send a text message directly via the built-in WeChat (iLink), QQ, or Telegram Bot without opening desktop clients.",
      inputSchema: {
        platform: z.enum(["weixin", "qq", "telegram"]).describe("Target platform: 'weixin', 'qq', or 'telegram'."),
        text: z.string().min(1).describe("Text message content to send."),
        to: z.string().optional().describe("Target user ID, openid, group:<id>, Telegram chat_id, or saved alias. Defaults to 'me' (bound account)."),
        replyToMsgId: z.string().optional().describe("Optional message ID to reply to (QQ or Telegram)."),
      },
    },
    async ({ platform, text, to, replyToMsgId }) => {
      const result =
        platform === "weixin"
          ? await weixin.sendText(to, text)
          : platform === "qq"
            ? await qq.sendText(to, text, replyToMsgId)
            : await telegram.sendText(to, text, replyToMsgId);
      const label = platform === "weixin" ? "微信" : platform === "qq" ? "QQ" : "Telegram";
      const summary = result.ok
        ? `已通过 ${label} 机器人发送至 ${result.to}${result.warning ? `\n⚠️ ${result.warning}` : ""}`
        : `发送失败 (${platform}): ${result.error}`;
      return {
        isError: !result.ok,
        content: [{ type: "text", text: summary }],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "im_send_media",
    {
      title: "发送微信/QQ/Telegram 媒体或文件",
      description: "Send a document (.md/.txt/.pdf/etc.), image, video, or voice via WeChat (AES-128-ECB CDN upload), QQ Bot, or Telegram Bot. Auto-detects media kind from extension when omitted.",
      inputSchema: {
        platform: z.enum(["weixin", "qq", "telegram"]).describe("Target platform: 'weixin', 'qq', or 'telegram'."),
        source: z.string().min(1).describe("Local file path (supports file:// and ~/) or HTTP URL (QQ/Telegram) or data URI (QQ)."),
        mediaKind: z.enum(["image", "video", "file", "voice"]).optional().describe("Media kind; auto-detected from extension if omitted (.md/.pdf/etc. -> file)."),
        caption: z.string().optional().describe("Optional caption text sent alongside the media."),
        to: z.string().optional().describe("Target user ID, openid, group:<id>, Telegram chat_id, or saved alias."),
        replyToMsgId: z.string().optional().describe("Optional message ID to reply to (QQ or Telegram)."),
      },
    },
    async ({ platform, source, mediaKind, caption, to, replyToMsgId }) => {
      const resolvedKind = mediaKind ?? detectMediaKind(source);
      const result =
        platform === "weixin"
          ? await weixin.sendMedia({
              to,
              filePath: source,
              mediaKind: resolvedKind,
              caption,
            })
          : platform === "qq"
            ? await qq.sendMedia({
                to,
                source,
                mediaKind: resolvedKind,
                caption,
                replyToMsgId,
              })
            : await telegram.sendMedia({
                to,
                source,
                mediaKind: resolvedKind,
                caption,
                replyToMsgId,
              });
      const label = platform === "weixin" ? "微信" : platform === "qq" ? "QQ" : "Telegram";
      const summary = result.ok
        ? `媒体/文件 (${resolvedKind}) 已通过 ${label} 机器人发送至 ${result.to}${result.warning ? `\n⚠️ ${result.warning}` : ""}`
        : `媒体发送失败 (${platform}, kind=${resolvedKind}): ${result.error}`;
      return {
        isError: !result.ok,
        content: [{ type: "text", text: summary }],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "im_list_contacts",
    {
      title: "查看联系人与别名",
      description: "List known WeChat, QQ, and Telegram contacts/groups/chats along with saved aliases.",
      inputSchema: {
        platform: z.enum(["weixin", "qq", "telegram"]).optional().describe("Filter by platform."),
      },
    },
    async ({ platform }) => {
      const contacts = store.listContacts(platform);
      const lines =
        contacts.length === 0
          ? "暂无联系人记录。"
          : contacts
              .map(
                (c) =>
                  `- [${c.platform}] ${c.targetId}${c.label ? ` (${c.label})` : ""}${c.aliases.length ? ` aliases=[${c.aliases.join(", ")}]` : ""}`,
              )
              .join("\n");
      return {
        content: [{ type: "text", text: lines }],
        structuredContent: { contacts },
      };
    },
  );

  server.registerTool(
    "im_save_contact_alias",
    {
      title: "保存联系人别名",
      description: "Assign a friendly alias (e.g. 'me', 'boss', 'dev-group') to a WeChat user ID, QQ openid/group, or Telegram chat_id.",
      inputSchema: {
        platform: z.enum(["weixin", "qq", "telegram"]).describe("Target platform."),
        targetId: z.string().min(1).describe("Raw WeChat user ID, QQ openid / qqbot:group:<id>, or Telegram chat_id."),
        alias: z.string().min(1).describe("Friendly alias name."),
        label: z.string().optional().describe("Optional display label."),
      },
    },
    async (args) => {
      try {
        const contact = store.saveContactAlias(args);
        return {
          content: [{ type: "text", text: `已保存别名 "${args.alias}" -> [${contact.platform}] ${contact.targetId}` }],
          structuredContent: { contact },
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
        };
      }
    },
  );

  server.registerTool(
    "im_get_messages",
    {
      title: "查看机器人消息记录",
      description: "Retrieve recent inbound and outbound messages cached locally by Antigravity-ChatConnect.",
      inputSchema: {
        platform: z.enum(["weixin", "qq", "telegram"]).optional().describe("Filter by platform."),
        direction: z.enum(["inbound", "outbound"]).optional().describe("Filter by message direction."),
        limit: z.number().int().min(1).max(200).optional().describe("Max messages to return (default 20)."),
      },
    },
    async ({ platform, direction, limit }) => {
      const messages = store.getMessages({ platform, direction, limit: limit ?? 20 });
      const lines =
        messages.length === 0
          ? "暂无消息记录。"
          : messages
              .map(
                (m) =>
                  `[${new Date(m.timestamp).toLocaleString("zh-CN", { hour12: false })}] [${m.platform}:${m.direction}] ${m.peerLabel || m.peerId}: ${m.text}`,
              )
              .join("\n");
      return {
        content: [{ type: "text", text: lines }],
        structuredContent: { messages },
      };
    },
  );

  const shutdown = async () => {
    await Promise.allSettled([weixin.stop(), qq.stop(), telegram.stop()]);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("[Antigravity-ChatConnect] Fatal error:", err);
  process.exit(1);
});
