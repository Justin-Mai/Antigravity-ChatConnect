import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

interface JsonRpcResponse {
  jsonrpc: string;
  id?: number;
  method?: string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

function getEntrypointTitles(toolsResp: JsonRpcResponse): string[] {
  const tools = (toolsResp.result?.tools as Array<{
    name: string;
    _meta?: Record<string, unknown>;
  }>) ?? [];
  const dash = tools.find((t) => t.name === "im_open_dashboard");
  const uiMeta = dash?._meta?.["com.google.antigravity/ui"] as
    | { entrypoints?: Array<{ title?: string }> }
    | undefined;
  return (uiMeta?.entrypoints ?? []).map((e) => e.title ?? "");
}

function createRpcClient(serverPath: string, dataDir: string) {
  const child = spawn(process.execPath, [serverPath, "--data-dir", dataDir], {
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stdoutBuf = "";
  const nonJsonLines: string[] = [];
  const notifications: string[] = [];
  const pending = new Map<number, (msg: JsonRpcResponse) => void>();
  let nextId = 1;

  child.stdout.on("data", (chunk: Buffer) => {
    stdoutBuf += chunk.toString("utf-8");
    const lines = stdoutBuf.split(/\r?\n/);
    stdoutBuf = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as JsonRpcResponse;
        if (typeof parsed.id === "number" && pending.has(parsed.id)) {
          const resolve = pending.get(parsed.id)!;
          pending.delete(parsed.id);
          resolve(parsed);
        } else if (typeof parsed.method === "string" && parsed.id === undefined) {
          notifications.push(parsed.method);
        }
      } catch {
        nonJsonLines.push(trimmed);
      }
    }
  });

  const request = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<JsonRpcResponse>((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout waiting for ${method}`));
      }, 10_000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });

  const notify = (method: string, params: Record<string, unknown> = {}) => {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  };

  const close = () =>
    new Promise<void>((resolve) => {
      if (child.exitCode !== null) {
        resolve();
        return;
      }
      child.once("exit", () => resolve());
      child.kill();
    });

  return { request, notify, close, nonJsonLines, notifications };
}

describe("MCP Server stdio E2E", () => {
  let tmpDir: string;
  const serverPath = path.resolve(process.cwd(), "dist", "mcp-server.cjs");

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyconnect-mcp-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("speaks clean MCP JSON-RPC, serves UI resource, and executes core tools", async () => {
    expect(fs.existsSync(serverPath)).toBe(true);
    const client = createRpcClient(serverPath, tmpDir);

    try {
      const init = await client.request("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "vitest", version: "1.0.0" },
      });
      expect(init.error).toBeUndefined();
      expect((init.result?.serverInfo as { name: string })?.name).toBe("Antigravity-ChatConnect");

      client.notify("notifications/initialized");

      const toolsResp = await client.request("tools/list");
      const tools = (toolsResp.result?.tools as Array<{ name: string }>) ?? [];
      const names = tools.map((t) => t.name);
      expect(names).toContain("im_open_dashboard");
      expect(names).toContain("im_status");
      expect(names).toContain("im_weixin_login_start");
      expect(names).toContain("im_qq_login_start");
      expect(names).toContain("im_telegram_configure");
      expect(names).toContain("im_telegram_logout");
      expect(names).toContain("im_app_set_locale");
      expect(names).toContain("im_send_message");
      expect(names).toContain("im_send_media");
      expect(names).toContain("im_save_contact_alias");
      expect(names).toContain("im_list_contacts");
      expect(names).toContain("im_get_messages");
      expect(getEntrypointTitles(toolsResp)).toEqual(["聊天机器人", "聊天机器人"]);

      const resList = await client.request("resources/list");
      const resources = (resList.result?.resources as Array<{ uri: string; mimeType: string }>) ?? [];
      expect(resources.some((r) => r.uri === "ui://antigravity-chatconnect/dashboard.html")).toBe(true);

      const resRead = await client.request("resources/read", {
        uri: "ui://antigravity-chatconnect/dashboard.html",
      });
      const contents = (resRead.result?.contents as Array<{ mimeType: string; text: string }>) ?? [];
      expect(contents[0].mimeType).toBe("text/html;profile=mcp-app");
      expect(contents[0].text).toContain("Antigravity-ChatConnect");
      expect(contents[0].text).toContain("聊天机器人");
      expect(contents[0].text).toContain("简体中文");
      expect(contents[0].text).toContain("繁體中文");
      expect(contents[0].text).toContain("English");
      expect(contents[0].text).toContain("Telegram");
      expect(contents[0].text.length).toBeGreaterThan(2000);

      const status = await client.request("tools/call", { name: "im_status", arguments: {} });
      expect(status.error).toBeUndefined();
      const statusData = status.result?.structuredContent as {
        weixin: { connected: boolean };
        telegram: { configured: boolean };
      };
      expect(statusData.weixin.connected).toBe(false);
      expect(statusData.telegram.configured).toBe(false);

      const dash = await client.request("tools/call", { name: "im_open_dashboard", arguments: {} });
      expect(dash.error).toBeUndefined();
      expect((dash.result?.structuredContent as { locale: string; status: { dataDir: string } }).locale).toBe("zh-CN");
      expect((dash.result?.structuredContent as { status: { dataDir: string } }).status.dataDir).toBe(tmpDir);

      // Verify language switching persists via im_app_set_locale and updates entrypoint titles
      const setTw = await client.request("tools/call", {
        name: "im_app_set_locale",
        arguments: { locale: "zh-TW" },
      });
      expect(setTw.error).toBeUndefined();
      expect((setTw.result?.structuredContent as { locale: string }).locale).toBe("zh-TW");
      expect(client.notifications).toContain("notifications/tools/list_changed");

      const toolsTw = await client.request("tools/list");
      expect(getEntrypointTitles(toolsTw)).toEqual(["聊天機器人", "聊天機器人"]);

      const setEn = await client.request("tools/call", {
        name: "im_app_set_locale",
        arguments: { locale: "en" },
      });
      expect(setEn.error).toBeUndefined();
      expect((setEn.result?.structuredContent as { locale: string }).locale).toBe("en");

      const toolsEn = await client.request("tools/list");
      expect(getEntrypointTitles(toolsEn)).toEqual(["Chat Bot", "Chat Bot"]);

      const dashAfter = await client.request("tools/call", { name: "im_open_dashboard", arguments: {} });
      expect((dashAfter.result?.structuredContent as { locale: string }).locale).toBe("en");

      const saveAlias = await client.request("tools/call", {
        name: "im_save_contact_alias",
        arguments: {
          platform: "qq",
          targetId: "0123456789abcdef0123456789abcdef",
          alias: "tester",
          label: "测试号",
        },
      });
      expect(saveAlias.error).toBeUndefined();

      const contacts = await client.request("tools/call", {
        name: "im_list_contacts",
        arguments: { platform: "qq" },
      });
      expect((contacts.result?.structuredContent as { contacts: Array<{ aliases: string[] }> }).contacts[0].aliases).toContain("tester");

      const messages = await client.request("tools/call", {
        name: "im_get_messages",
        arguments: {},
      });
      expect((messages.result?.structuredContent as { messages: unknown[] }).messages).toEqual([]);

      // Verify im_send_media auto-detects .md as "file" (Bug 4 regression)
      const missingMd = await client.request("tools/call", {
        name: "im_send_media",
        arguments: {
          platform: "qq",
          source: path.join(tmpDir, "nonexistent.md"),
        },
      });
      expect(missingMd.result?.isError).toBe(true);
      const errText = (missingMd.result?.content as Array<{ text: string }>)[0]?.text ?? "";
      expect(errText).toContain("kind=file");

      expect(client.nonJsonLines).toEqual([]);
    } finally {
      await client.close();
    }
  });
});
