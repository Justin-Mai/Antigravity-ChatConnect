import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TelegramChannel } from "../src/channels/telegram.js";
import { StateStore } from "../src/store/state-store.js";

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

describe("TelegramChannel against mock Bot API", () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let updateServed: boolean;
  let lastMethod: string;
  let lastJsonBody: Record<string, unknown> | null;
  let lastMultipartRaw: string;
  let pendingTimers: Set<NodeJS.Timeout>;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chatconnect-tg-"));
    updateServed = false;
    lastMethod = "";
    lastJsonBody = null;
    lastMultipartRaw = "";
    pendingTimers = new Set();

    server = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const match = url.pathname.match(/^\/bot[^/]+\/(.+)$/);
      const method = match?.[1] ?? "";

      const contentType = req.headers["content-type"] ?? "";
      const bodyBuf = await readBody(req);

      res.writeHead(200, { "Content-Type": "application/json" });

      if (method === "getMe") {
        res.end(
          JSON.stringify({
            ok: true,
            result: { id: 1001, is_bot: true, first_name: "ChatConnectBot", username: "chatconnect_test_bot" },
          }),
        );
        return;
      }

      if (method === "getUpdates") {
        if (!updateServed) {
          updateServed = true;
          res.end(
            JSON.stringify({
              ok: true,
              result: [
                {
                  update_id: 42,
                  message: {
                    message_id: 7,
                    date: Math.floor(Date.now() / 1000),
                    from: { id: 888, first_name: "Alice", username: "alice_tg" },
                    chat: { id: 888, type: "private", first_name: "Alice" },
                    text: "/start",
                  },
                },
              ],
            }),
          );
          return;
        }
        const timer = setTimeout(() => {
          pendingTimers.delete(timer);
          if (!res.writableEnded) {
            res.end(JSON.stringify({ ok: true, result: [] }));
          }
        }, 150);
        pendingTimers.add(timer);
        req.on("close", () => {
          clearTimeout(timer);
          pendingTimers.delete(timer);
        });
        return;
      }

      if (method === "sendMessage" || method === "sendDocument" || method === "sendPhoto") {
        lastMethod = method;
        if (contentType.includes("application/json")) {
          lastJsonBody = JSON.parse(bodyBuf.toString("utf-8")) as Record<string, unknown>;
        } else if (contentType.includes("multipart/form-data")) {
          lastMultipartRaw = bodyBuf.toString("utf-8");
        }
        res.end(
          JSON.stringify({
            ok: true,
            result: { message_id: 99, chat: { id: 888 } },
          }),
        );
        return;
      }

      res.end(JSON.stringify({ ok: false, error_code: 404, description: "Not found" }));
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    for (const timer of pendingTimers) {
      clearTimeout(timer);
    }
    pendingTimers.clear();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("verifies token via getMe, auto-binds chat_id, sends text & .md document & photo, and logs out", async () => {
    const store = new StateStore(tmpDir);
    const tg = new TelegramChannel({
      store,
      defaultApiBaseUrl: baseUrl,
      pollTimeoutSec: 1,
      pollRetryMs: 50,
    });

    const configured = await tg.configure({ botToken: "123456:MOCK_TOKEN" });
    expect(configured.configured).toBe(true);
    expect(configured.connected).toBe(true);
    expect(configured.accountId).toBe("@chatconnect_test_bot");

    // Wait for first update to auto-bind defaultChatId and "me"
    for (let i = 0; i < 40; i += 1) {
      if (store.getTelegramAccount()?.defaultChatId === "888") break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(store.getTelegramAccount()?.defaultChatId).toBe("888");
    expect(store.resolveTarget("telegram", "me")).toBe("888");
    expect(store.getTelegramAccount()?.lastUpdateId).toBe(42);

    // Send text
    const textRes = await tg.sendText(undefined, "Hello Telegram", "7");
    expect(textRes.ok).toBe(true);
    expect(lastMethod).toBe("sendMessage");
    expect(lastJsonBody?.chat_id).toBe("888");
    expect(lastJsonBody?.text).toBe("Hello Telegram");
    expect(lastJsonBody?.reply_to_message_id).toBe(7);

    // Send .md document via multipart FormData
    const mdPath = path.join(tmpDir, "notes.md");
    fs.writeFileSync(mdPath, "# Telegram Markdown\n\nBody text");
    const docRes = await tg.sendMedia({ source: mdPath, caption: "Latest doc" });
    expect(docRes.ok).toBe(true);
    expect(lastMethod).toBe("sendDocument");
    expect(lastMultipartRaw).toContain('filename="notes.md"');
    expect(lastMultipartRaw).toContain("Latest doc");

    // Send remote photo URL
    const photoRes = await tg.sendMedia({
      source: "https://example.com/pic.png",
      mediaKind: "image",
    });
    expect(photoRes.ok).toBe(true);
    expect(lastMethod).toBe("sendPhoto");
    expect(lastJsonBody?.photo).toBe("https://example.com/pic.png");

    // Reject directory and 0-byte empty file
    const dirRes = await tg.sendMedia({ source: tmpDir });
    expect(dirRes.ok).toBe(false);
    expect(dirRes.error).toContain("不是普通文件");

    const emptyPath = path.join(tmpDir, "empty.md");
    fs.writeFileSync(emptyPath, Buffer.alloc(0));
    const emptyRes = await tg.sendMedia({ source: emptyPath });
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.error).toContain("空文件");

    await tg.logout();
    expect(store.getTelegramAccount()).toBeNull();
    expect(tg.getStatus().configured).toBe(false);
  });
});
