import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  QqChannel,
  QqPassiveReplyCache,
  parseQqTarget,
  resolveMediaSource,
} from "../src/channels/qq.js";
import { StateStore } from "../src/store/state-store.js";
import { detectMediaKind } from "../src/utils/media.js";

describe("QQ Bot helpers & channel", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyconnect-qq-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("parses QQ targets accurately", () => {
    expect(parseQqTarget("qqbot:c2c:abc123")).toEqual({ scope: "c2c", targetId: "abc123" });
    expect(parseQqTarget("qqbot:group:grp999")).toEqual({ scope: "group", targetId: "grp999" });
    expect(parseQqTarget("group:grp1")).toEqual({ scope: "group", targetId: "grp1" });
    expect(parseQqTarget("0123456789abcdef0123456789abcdef")).toEqual({
      scope: "c2c",
      targetId: "0123456789abcdef0123456789abcdef",
    });
  });

  it("resolves media sources (URL, data URI, file URI, Windows path)", () => {
    expect(resolveMediaSource("https://example.com/a.png")).toEqual({
      url: "https://example.com/a.png",
    });
    expect(resolveMediaSource("data:image/png;base64,AAAA")).toEqual({
      fileData: "AAAA",
    });
    expect(resolveMediaSource("file:///C:/temp/a%20b.png")).toEqual({
      localPath: "C:/temp/a b.png",
    });
    expect(resolveMediaSource("D:\\images\\cat.png")).toEqual({
      localPath: "D:\\images\\cat.png",
    });
  });

  it("enforces passive reply TTL (5 min) and max count (4)", () => {
    const cache = new QqPassiveReplyCache();
    const target = { scope: "c2c" as const, targetId: "u1" };
    const t0 = 1_000_000;

    cache.recordInbound(target, "m1", t0);
    expect(cache.consume(target, undefined, t0 + 1000)).toBe("m1");
    expect(cache.consume(target, undefined, t0 + 2000)).toBe("m1");
    expect(cache.consume(target, undefined, t0 + 3000)).toBe("m1");
    expect(cache.consume(target, undefined, t0 + 4000)).toBe("m1");
    // 5th passive reply falls back to proactive (undefined)
    expect(cache.consume(target, undefined, t0 + 5000)).toBeUndefined();

    // Expired TTL falls back to proactive
    cache.recordInbound(target, "m2", t0);
    expect(cache.consume(target, undefined, t0 + 5 * 60 * 1000 + 1)).toBeUndefined();

    // Explicit msgId always wins
    expect(cache.consume(target, "explicit_99", t0 + 999999)).toBe("explicit_99");
  });

  it("auto-detects media kinds including .md as file", () => {
    expect(detectMediaKind("D:\\docs\\report.md")).toBe("file");
    expect(detectMediaKind("https://example.com/notes.md?dl=1#top")).toBe("file");
    expect(detectMediaKind("archive.zip")).toBe("file");
    expect(detectMediaKind("photo.PNG")).toBe("image");
    expect(detectMediaKind("https://cdn.example.com/pic.webp?size=lg")).toBe("image");
    expect(detectMediaKind("demo.mp4")).toBe("video");
    expect(detectMediaKind("voice.silk")).toBe("voice");
    expect(detectMediaKind("clip.mp3")).toBe("voice");
  });

  it("reports helpful error when sending without configured QQ Bot credentials", async () => {
    const store = new StateStore(tmpDir);
    const qq = new QqChannel({ store, skipQrFile: true });
    const res = await qq.sendText(undefined, "hi");
    expect(res.ok).toBe(false);
    expect(res.error).toContain("尚未配置");
  });

  it("configureManual returns promptly without hanging on background gateway start", async () => {
    const store = new StateStore(tmpDir);
    const qq = new QqChannel({ store, skipQrFile: true });
    const started = Date.now();
    const status = await qq.configureManual({
      appId: "000000",
      appSecret: "invalid_secret_for_test",
      sandbox: true,
      defaultTarget: "0123456789abcdef0123456789abcdef",
      waitReadyMs: 300,
    });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(3000);
    expect(status.configured).toBe(true);
    expect(status.accountId).toBe("000000");
    await qq.stop();
  });
});
