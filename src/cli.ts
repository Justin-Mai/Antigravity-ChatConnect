import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import QRCode from "qrcode";

import { QqChannel } from "./channels/qq.js";
import { TelegramChannel } from "./channels/telegram.js";
import { WeixinChannel } from "./channels/weixin.js";
import { StateStore } from "./store/state-store.js";
import type { MediaKind, Platform } from "./types.js";
import { detectMediaKind } from "./utils/media.js";

function parseArgs(argv: string[]) {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else if (argv[i + 1] && !argv[i + 1].startsWith("--")) {
        flags[a.slice(2)] = argv[i + 1];
        i += 1;
      } else {
        flags[a.slice(2)] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function usage(): void {
  console.log(`Antigravity-ChatConnect CLI — WeChat (iLink), QQ & Telegram Built-in Bot Tool

Usage:
  node dist/cli.cjs status [--data-dir <dir>]
  node dist/cli.cjs login weixin [--data-dir <dir>]
  node dist/cli.cjs login qq [--data-dir <dir>]
  node dist/cli.cjs config qq <appId> <appSecret> [--to <defaultTarget>] [--sandbox]
  node dist/cli.cjs config telegram <botToken> [--to <chatId>] [--api-base <url>]
  node dist/cli.cjs send <weixin|qq|telegram> <text> [--to <target>] [--data-dir <dir>]
  node dist/cli.cjs send-file <weixin|qq|telegram> <source> [--to <target>] [--kind <image|video|file|voice>] [--caption <text>] [--data-dir <dir>]
  node dist/cli.cjs inbox [--platform <weixin|qq|telegram>] [--limit <n>] [--data-dir <dir>]
`);
}

async function waitForPhase(
  getPhase: () => { phase: string; message: string },
  onVerifyCode?: () => Promise<void>,
  timeoutMs = 300_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastMsg = "";
  while (Date.now() < deadline) {
    const cur = getPhase();
    if (cur.message !== lastMsg) {
      console.log(`[${cur.phase}] ${cur.message}`);
      lastMsg = cur.message;
    }
    if (cur.phase === "need_verifycode" && onVerifyCode) {
      await onVerifyCode();
      continue;
    }
    if (
      cur.phase === "connected" ||
      cur.phase === "already_connected" ||
      cur.phase === "error" ||
      cur.phase === "expired" ||
      cur.phase === "cancelled"
    ) {
      return;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  console.log("等待超时。");
}

async function main(): Promise<void> {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const [cmd, arg1, arg2, arg3] = positional;

  if (!cmd || flags.help || flags.h) {
    usage();
    return;
  }

  const dataDir =
    typeof flags["data-dir"] === "string"
      ? flags["data-dir"]
      : process.env.ANTIGRAVITY_CHATCONNECT_DATA_DIR ||
        process.env.AGY_CONNECT_DATA_DIR ||
        path.join(os.homedir(), ".antigravity-chatconnect");

  const store = new StateStore(dataDir);
  const weixin = new WeixinChannel({ store });
  const qq = new QqChannel({ store });
  const telegram = new TelegramChannel({ store });

  try {
    if (cmd === "status") {
      console.log(
        JSON.stringify(
          {
            dataDir: store.dataDir,
            locale: store.getLocale(),
            weixin: weixin.getStatus(),
            qq: qq.getStatus(),
            telegram: telegram.getStatus(),
            contacts: store.getContactCount(),
            messages: store.getMessageCount(),
          },
          null,
          2,
        ),
      );
      return;
    }

    if (cmd === "login" && arg1 === "weixin") {
      const login = await weixin.startQrLogin(true);
      if (login.qrUrl) {
        const ascii = await QRCode.toString(login.qrUrl, { type: "terminal", small: true });
        console.log(ascii);
        console.log(`二维码链接: ${login.qrUrl}`);
      }
      await waitForPhase(
        () => weixin.getLoginStatus(),
        async () => {
          const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
          try {
            const code = (await rl.question("请输入手机微信显示的数字配对码: ")).trim();
            if (code) {
              const res = weixin.submitVerifyCode(code);
              console.log(res.message);
            }
          } finally {
            rl.close();
          }
        },
      );
      await weixin.stop();
      return;
    }

    if (cmd === "login" && arg1 === "qq") {
      const login = await qq.startQrLogin(true);
      if (login.qrUrl) {
        const ascii = await QRCode.toString(login.qrUrl, { type: "terminal", small: true });
        console.log(ascii);
        console.log(`二维码链接: ${login.qrUrl}`);
      }
      await waitForPhase(() => qq.getLoginStatus());
      await qq.stop();
      return;
    }

    if (cmd === "config" && arg1 === "qq" && arg2 && arg3) {
      const status = await qq.configureManual({
        appId: arg2,
        appSecret: arg3,
        sandbox: Boolean(flags.sandbox),
        defaultTarget: typeof flags.to === "string" ? flags.to : undefined,
      });
      console.log(JSON.stringify(status, null, 2));
      await qq.stop();
      return;
    }

    if (cmd === "config" && arg1 === "telegram" && arg2) {
      const status = await telegram.configure({
        botToken: arg2,
        defaultChatId: typeof flags.to === "string" ? flags.to : undefined,
        apiBaseUrl: typeof flags["api-base"] === "string" ? flags["api-base"] : undefined,
      });
      console.log(JSON.stringify(status, null, 2));
      await telegram.stop();
      return;
    }

    if (cmd === "send" && (arg1 === "weixin" || arg1 === "qq" || arg1 === "telegram") && arg2) {
      const to = typeof flags.to === "string" ? flags.to : undefined;
      const result =
        arg1 === "weixin"
          ? await weixin.sendText(to, arg2)
          : arg1 === "qq"
            ? await qq.sendText(to, arg2)
            : await telegram.sendText(to, arg2);
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok) process.exitCode = 1;
      await Promise.allSettled([weixin.stop(), qq.stop(), telegram.stop()]);
      return;
    }

    if (cmd === "send-file" && (arg1 === "weixin" || arg1 === "qq" || arg1 === "telegram") && arg2) {
      const to = typeof flags.to === "string" ? flags.to : undefined;
      const caption = typeof flags.caption === "string" ? flags.caption : undefined;
      const rawKind = typeof flags.kind === "string" ? flags.kind : undefined;
      const validKinds = new Set(["image", "video", "file", "voice"]);
      const mediaKind: MediaKind =
        rawKind && validKinds.has(rawKind) ? (rawKind as MediaKind) : detectMediaKind(arg2);

      const result =
        arg1 === "weixin"
          ? await weixin.sendMedia({ to, filePath: arg2, mediaKind, caption })
          : arg1 === "qq"
            ? await qq.sendMedia({ to, source: arg2, mediaKind, caption })
            : await telegram.sendMedia({ to, source: arg2, mediaKind, caption });
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok) process.exitCode = 1;
      await Promise.allSettled([weixin.stop(), qq.stop(), telegram.stop()]);
      return;
    }

    if (cmd === "inbox") {
      const platform =
        flags.platform === "weixin" || flags.platform === "qq" || flags.platform === "telegram"
          ? (flags.platform as Platform)
          : undefined;
      const limit = typeof flags.limit === "string" ? Number(flags.limit) : 20;
      const messages = store.getMessages({ platform, limit });
      console.log(JSON.stringify(messages, null, 2));
      return;
    }

    usage();
    process.exitCode = 1;
  } finally {
    await Promise.allSettled([weixin.stop(), qq.stop(), telegram.stop()]);
  }
}

main().catch((err) => {
  console.error("Error:", err);
  process.exit(1);
});
