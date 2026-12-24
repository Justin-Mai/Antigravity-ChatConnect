import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { StateStore, normalizeQqTarget } from "../src/store/state-store.js";

describe("StateStore", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyconnect-store-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("normalizes QQ targets cleanly", () => {
    const hex32 = "0123456789abcdef0123456789ABCDEF";
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    expect(normalizeQqTarget(hex32)).toBe(`qqbot:c2c:${hex32}`);
    expect(normalizeQqTarget(uuid)).toBe(`qqbot:c2c:${uuid}`);
    expect(normalizeQqTarget(`c2c:${hex32}`)).toBe(`qqbot:c2c:${hex32}`);
    expect(normalizeQqTarget(`group:${hex32}`)).toBe(`qqbot:group:${hex32}`);
    expect(normalizeQqTarget(`qqbot:group:${hex32}`)).toBe(`qqbot:group:${hex32}`);
  });

  it("persists WeChat and QQ accounts atomically across reloads", () => {
    const store1 = new StateStore(tmpDir);
    store1.saveWeixinAccount({
      accountId: "bot1@im.bot",
      botToken: "tok_abc",
      baseUrl: "https://ilinkai.weixin.qq.com",
      cdnBaseUrl: "https://novac2c.cdn.weixin.qq.com/c2c",
      userId: "user1@im.wechat",
      syncBuf: "buf1",
      contextTokens: {},
      connectedAt: 1000,
    });
    store1.setWeixinContextToken("user1@im.wechat", "ctx_123");
    store1.setWeixinSyncBuf("buf2");

    store1.saveQqAccount({
      appId: "102938",
      appSecret: "sec_xyz",
      defaultUserOpenid: "0123456789abcdef0123456789abcdef",
      sandbox: true,
      connectedAt: 2000,
    });

    const store2 = new StateStore(tmpDir);
    const wx = store2.getWeixinAccount();
    expect(wx?.accountId).toBe("bot1@im.bot");
    expect(wx?.syncBuf).toBe("buf2");
    expect(store2.getWeixinContextToken("user1@im.wechat")).toBe("ctx_123");

    const qq = store2.getQqAccount();
    expect(qq?.appId).toBe("102938");
    expect(qq?.sandbox).toBe(true);
    expect(store2.resolveTarget("qq")).toBe("qqbot:c2c:0123456789abcdef0123456789abcdef");
    expect(store2.resolveTarget("weixin")).toBe("user1@im.wechat");

    store1.saveTelegramAccount({
      botToken: "123:tg_secret",
      botId: 123,
      botUsername: "my_bot",
      defaultChatId: "99887766",
      connectedAt: 3000,
    });
    store1.setTelegramLastUpdateId(55);
    const store3 = new StateStore(tmpDir);
    expect(store3.getTelegramAccount()?.botUsername).toBe("my_bot");
    expect(store3.getTelegramAccount()?.lastUpdateId).toBe(55);
    expect(store3.resolveTarget("telegram")).toBe("99887766");
  });

  it("persists UI locale setting across reloads", () => {
    const store1 = new StateStore(tmpDir);
    expect(store1.getLocale()).toBe("zh-CN");
    expect(store1.setLocale("zh-TW")).toBe("zh-TW");
    expect(new StateStore(tmpDir).getLocale()).toBe("zh-TW");
    expect(store1.setLocale("en")).toBe("en");
    expect(new StateStore(tmpDir).getLocale()).toBe("en");
  });

  it("resolves aliases case-insensitively and reassigns cleanly", () => {
    const store = new StateStore(tmpDir);
    store.saveContactAlias({
      platform: "weixin",
      targetId: "u1@im.wechat",
      alias: "Boss",
      label: "老板",
    });
    expect(store.resolveTarget("weixin", "boss")).toBe("u1@im.wechat");

    store.saveContactAlias({
      platform: "weixin",
      targetId: "u2@im.wechat",
      alias: "boss",
    });
    expect(store.resolveTarget("weixin", "BOSS")).toBe("u2@im.wechat");
    const u1 = store.listContacts("weixin").find((c) => c.targetId === "u1@im.wechat");
    expect(u1?.aliases).toEqual([]);
  });

  it("caps message history at 200 entries and returns newest first", () => {
    const store = new StateStore(tmpDir);
    for (let i = 1; i <= 215; i += 1) {
      store.appendMessage({
        platform: "weixin",
        direction: i % 2 === 0 ? "outbound" : "inbound",
        peerId: "u1@im.wechat",
        text: `msg-${i}`,
        timestamp: i,
      });
    }
    expect(store.getMessageCount()).toBe(200);
    const top3 = store.getMessages({ limit: 3 });
    expect(top3.map((m) => m.text)).toEqual(["msg-215", "msg-214", "msg-213"]);
  });
});
