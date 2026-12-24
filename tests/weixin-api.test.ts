import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  buildAuthHeaders,
  buildMediaAesKeyBase64,
  parseLosslessJson,
} from "../src/channels/weixin-api.js";
import {
  aesEcbPaddedSize,
  decryptAesEcb,
  encryptAesEcb,
} from "../src/channels/weixin-crypto.js";
import { WeixinChannel } from "../src/channels/weixin.js";
import { StateStore } from "../src/store/state-store.js";

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

describe("WeChat iLink crypto & helpers", () => {
  it("encrypts and decrypts AES-128-ECB with accurate padded size", () => {
    const key = crypto.randomBytes(16);
    for (const len of [0, 1, 15, 16, 17, 1024]) {
      const plain = crypto.randomBytes(len);
      const cipher = encryptAesEcb(plain, key);
      expect(cipher.length).toBe(aesEcbPaddedSize(len));
      expect(decryptAesEcb(cipher, key).equals(plain)).toBe(true);
    }
  });

  it("parses uint64 message_id/msg_id/svr_id losslessly", () => {
    const raw =
      '{"message_id": 9007199254740993123, "msg_id": 12345678901234567890, "svr_id": 999, "text": "message_id: 42"}';
    const parsed = parseLosslessJson<{
      message_id: string;
      msg_id: string;
      svr_id: string;
      text: string;
    }>(raw);
    expect(parsed.message_id).toBe("9007199254740993123");
    expect(parsed.msg_id).toBe("12345678901234567890");
    expect(parsed.svr_id).toBe("999");
    expect(parsed.text).toBe("message_id: 42");
  });

  it("builds auth headers matching official iLink format", () => {
    const h = buildAuthHeaders("tok_secret");
    expect(h["Content-Type"]).toBe("application/json");
    expect(h["AuthorizationType"]).toBe("ilink_bot_token");
    expect(h["Authorization"]).toBe("Bearer tok_secret");
    expect(h["iLink-App-Id"]).toBe("bot");
    expect(h["iLink-App-ClientVersion"]).toBe(String((2 << 16) | (4 << 8) | 10));
    const decodedUin = Buffer.from(h["X-WECHAT-UIN"], "base64").toString("utf-8");
    expect(/^\d+$/.test(decodedUin)).toBe(true);
  });

  it("encodes media aes_key as base64 of hex string", () => {
    const hex = "0123456789abcdef0123456789abcdef";
    expect(buildMediaAesKeyBase64(hex)).toBe(Buffer.from(hex).toString("base64"));
  });
});

describe("WeixinChannel end-to-end against mock iLink server", () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let pollStep: number;
  let sentBodies: Array<Record<string, unknown>>;
  let uploadedCiphertext: Buffer | null;
  let lastGetUploadReq: Record<string, unknown> | null;
  let lastVerifyCode: string | null;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyconnect-wx-"));
    pollStep = 0;
    sentBodies = [];
    uploadedCiphertext = null;
    lastGetUploadReq = null;
    lastVerifyCode = null;

    server = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");

      if (url.pathname === "/ilink/bot/get_bot_qrcode") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            qrcode: "qr_test_1",
            qrcode_img_content: "https://weixin.qq.com/x/mockqr",
          }),
        );
        return;
      }

      if (url.pathname === "/ilink/bot/get_qrcode_status") {
        const vc = url.searchParams.get("verify_code");
        if (vc) lastVerifyCode = vc;
        pollStep += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        if (pollStep === 1) {
          res.end(JSON.stringify({ status: "wait" }));
        } else if (pollStep === 2) {
          res.end(
            JSON.stringify({
              status: "scaned_but_redirect",
              redirect_host: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
            }),
          );
        } else if (pollStep === 3 && !vc) {
          res.end(JSON.stringify({ status: "need_verifycode" }));
        } else {
          res.end(
            JSON.stringify({
              status: "confirmed",
              bot_token: "bot_tok_mock",
              ilink_bot_id: "bot_id@im.bot",
              ilink_user_id: "user_id@im.wechat",
              baseurl: baseUrl,
            }),
          );
        }
        return;
      }

      if (url.pathname === "/ilink/bot/getupdates") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ret: 0,
            get_updates_buf: "buf_after_inbound",
            msgs: [
              {
                message_id: 9007199254740993111,
                from_user_id: "user_id@im.wechat",
                message_type: 1,
                context_token: "ctx_mock_token",
                item_list: [{ type: 1, text_item: { text: "hello bot" } }],
              },
            ],
          }),
        );
        return;
      }

      if (url.pathname === "/ilink/bot/sendmessage") {
        const body = JSON.parse((await readBody(req)).toString("utf-8")) as Record<string, unknown>;
        sentBodies.push(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end('{"ret": 0, "message_id": 9007199254740993222}');
        return;
      }

      if (url.pathname === "/ilink/bot/getuploadurl") {
        lastGetUploadReq = JSON.parse((await readBody(req)).toString("utf-8")) as Record<string, unknown>;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            upload_full_url: `${baseUrl}/cdn/upload`,
          }),
        );
        return;
      }

      if (url.pathname === "/cdn/upload") {
        uploadedCiphertext = await readBody(req);
        res.writeHead(200, { "x-encrypted-param": "enc_dl_param_123" });
        res.end();
        return;
      }

      if (url.pathname === "/ilink/bot/msg/notifystart" || url.pathname === "/ilink/bot/msg/notifystop") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ret: 0 }));
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("completes QR login (redirect + verify code), receives context_token, sends text & encrypted image", async () => {
    const store = new StateStore(tmpDir);
    const channel = new WeixinChannel({
      store,
      defaultBaseUrl: baseUrl,
      defaultCdnBaseUrl: `${baseUrl}/cdn`,
      skipQrFile: true,
      pollDelayMs: 20,
      longPollTimeoutMs: 5000,
    });

    const start = await channel.startQrLogin(true);
    expect(start.phase).toBe("pending");
    expect(start.qrDataUrl?.startsWith("data:image/png;base64,")).toBe(true);

    // Wait until need_verifycode
    for (let i = 0; i < 40; i += 1) {
      if (channel.getLoginStatus().phase === "need_verifycode") break;
      await new Promise((r) => setTimeout(r, 30));
    }
    expect(channel.getLoginStatus().phase).toBe("need_verifycode");

    const submitted = channel.submitVerifyCode("8842");
    expect(submitted.accepted).toBe(true);

    // Wait until connected & inbound polled
    for (let i = 0; i < 50; i += 1) {
      if (store.getWeixinContextToken("user_id@im.wechat")) break;
      await new Promise((r) => setTimeout(r, 30));
    }
    expect(lastVerifyCode).toBe("8842");
    expect(store.getWeixinAccount()?.accountId).toBe("bot_id@im.bot");
    expect(store.getWeixinContextToken("user_id@im.wechat")).toBe("ctx_mock_token");

    // Send text
    const textRes = await channel.sendText(undefined, "你好，微信机器人");
    expect(textRes.ok).toBe(true);
    expect(textRes.serverMessageId).toBe("9007199254740993222");
    const lastMsg = sentBodies[sentBodies.length - 1].msg as Record<string, unknown>;
    expect(lastMsg.context_token).toBe("ctx_mock_token");
    expect(lastMsg.message_type).toBe(2);
    expect(lastMsg.message_state).toBe(2);

    // Send image via CDN encryption
    const imgPath = path.join(tmpDir, "pic.png");
    const rawImg = Buffer.from("fake-png-binary-payload-1234567890");
    fs.writeFileSync(imgPath, rawImg);

    const mediaRes = await channel.sendMedia({ filePath: imgPath, mediaKind: "image" });
    expect(mediaRes.ok).toBe(true);
    expect(uploadedCiphertext).not.toBeNull();
    expect(lastGetUploadReq?.media_type).toBe(1);

    const aesHex = String(lastGetUploadReq?.aeskey);
    const decrypted = decryptAesEcb(uploadedCiphertext!, Buffer.from(aesHex, "hex"));
    expect(decrypted.equals(rawImg)).toBe(true);

    const mediaMsg = sentBodies[sentBodies.length - 1].msg as {
      item_list: Array<{ image_item: { media: { aes_key: string; encrypt_query_param: string } } }>;
    };
    expect(mediaMsg.item_list[0].image_item.media.encrypt_query_param).toBe("enc_dl_param_123");
    // Verify aes_key is base64 of the hex string (matches official openclaw-weixin)
    expect(mediaMsg.item_list[0].image_item.media.aes_key).toBe(
      Buffer.from(aesHex).toString("base64"),
    );

    // Send .md document (auto file type)
    const mdPath = path.join(tmpDir, "notes.md");
    const mdBuf = Buffer.from("# Title\n\nHello Markdown!");
    fs.writeFileSync(mdPath, mdBuf);
    const mdRes = await channel.sendMedia({ filePath: mdPath, mediaKind: "file" });
    expect(mdRes.ok).toBe(true);
    expect(lastGetUploadReq?.media_type).toBe(3); // UploadMediaType.FILE
    const mdMsg = sentBodies[sentBodies.length - 1].msg as {
      item_list: Array<{ type: number; file_item: { file_name: string; len: string } }>;
    };
    expect(mdMsg.item_list[0].type).toBe(4); // MessageItemType.FILE
    expect(mdMsg.item_list[0].file_item.file_name).toBe("notes.md");
    expect(mdMsg.item_list[0].file_item.len).toBe(String(mdBuf.length));

    // Voice upload must align with FILE message item type (Bug 2 regression)
    const audioPath = path.join(tmpDir, "clip.mp3");
    fs.writeFileSync(audioPath, Buffer.from("fake-mp3-data"));
    const voiceRes = await channel.sendMedia({ filePath: audioPath, mediaKind: "voice" });
    expect(voiceRes.ok).toBe(true);
    expect(lastGetUploadReq?.media_type).toBe(3); // UploadMediaType.FILE

    // Reject directory and 0-byte empty file (Bug 6 regression)
    const dirRes = await channel.sendMedia({ filePath: tmpDir, mediaKind: "file" });
    expect(dirRes.ok).toBe(false);
    expect(dirRes.error).toContain("不是普通文件");

    const emptyPath = path.join(tmpDir, "empty.md");
    fs.writeFileSync(emptyPath, Buffer.alloc(0));
    const emptyRes = await channel.sendMedia({ filePath: emptyPath, mediaKind: "file" });
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.error).toContain("空文件");

    // Warn when context_token is missing for a target user
    const noCtxRes = await channel.sendMedia({
      to: "new_user@im.wechat",
      filePath: mdPath,
      mediaKind: "file",
    });
    expect(noCtxRes.ok).toBe(true);
    expect(noCtxRes.warning).toContain("context_token");

    await channel.stop();
  });
});
