import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { aesEcbPaddedSize, encryptAesEcb } from "./weixin-crypto.js";

export const DEFAULT_WEIXIN_BASE_URL = "https://ilinkai.weixin.qq.com";
export const DEFAULT_WEIXIN_CDN_BASE_URL = "https://novac2c.cdn.weixin.qq.com/c2c";
export const DEFAULT_BOT_TYPE = "3";

/** Match official @tencent-weixin/openclaw-weixin v2.4.10 headers */
const ILINK_APP_ID = "bot";
const CHANNEL_VERSION = "2.4.10";
const ILINK_CLIENT_VERSION = ((2 & 0xff) << 16) | ((4 & 0xff) << 8) | (10 & 0xff);
const BOT_AGENT = "Antigravity-ChatConnect/1.0.0";

const DEFAULT_LONG_POLL_TIMEOUT_MS = 35_000;
const DEFAULT_API_TIMEOUT_MS = 15_000;
const DEFAULT_CONFIG_TIMEOUT_MS = 10_000;
const UPLOAD_MAX_RETRIES = 3;

export const UploadMediaType = {
  IMAGE: 1,
  VIDEO: 2,
  FILE: 3,
  VOICE: 4,
} as const;

export const MessageType = {
  NONE: 0,
  USER: 1,
  BOT: 2,
} as const;

export const MessageItemType = {
  NONE: 0,
  TEXT: 1,
  IMAGE: 2,
  VOICE: 3,
  FILE: 4,
  VIDEO: 5,
} as const;

export const MessageState = {
  NEW: 0,
  GENERATING: 1,
  FINISH: 2,
} as const;

export const STALE_TOKEN_ERRCODE = -14;

export interface WeixinApiOptions {
  baseUrl: string;
  token?: string;
  timeoutMs?: number;
}

export interface QRCodeResponse {
  qrcode: string;
  qrcode_img_content: string;
}

export type QrStatusValue =
  | "wait"
  | "scaned"
  | "confirmed"
  | "expired"
  | "scaned_but_redirect"
  | "need_verifycode"
  | "verify_code_blocked"
  | "binded_redirect";

export interface StatusResponse {
  status: QrStatusValue;
  bot_token?: string;
  ilink_bot_id?: string;
  baseurl?: string;
  ilink_user_id?: string;
  redirect_host?: string;
}

export interface CDNMedia {
  encrypt_query_param?: string;
  aes_key?: string;
  encrypt_type?: number;
  full_url?: string;
}

export interface MessageItem {
  type?: number;
  create_time_ms?: number;
  update_time_ms?: number;
  is_completed?: boolean;
  msg_id?: string;
  text_item?: { text?: string };
  image_item?: {
    media?: CDNMedia;
    thumb_media?: CDNMedia;
    aeskey?: string;
    mid_size?: number;
    hd_size?: number;
  };
  voice_item?: {
    media?: CDNMedia;
    text?: string;
    playtime?: number;
  };
  file_item?: {
    media?: CDNMedia;
    file_name?: string;
    md5?: string;
    len?: string;
  };
  video_item?: {
    media?: CDNMedia;
    video_size?: number;
    play_length?: number;
    video_md5?: string;
  };
}

export interface WeixinMessage {
  seq?: number;
  message_id?: string;
  from_user_id?: string;
  to_user_id?: string;
  client_id?: string;
  create_time_ms?: number;
  message_type?: number;
  message_state?: number;
  item_list?: MessageItem[];
  context_token?: string;
  run_id?: string;
}

export interface GetUpdatesResp {
  ret?: number;
  errcode?: number;
  errmsg?: string;
  msgs?: WeixinMessage[];
  get_updates_buf?: string;
  longpolling_timeout_ms?: number;
}

export interface SendMessageReq {
  msg: WeixinMessage;
}

export interface SendMessageResp {
  message_id?: string;
  ret?: number;
  errmsg?: string;
}

export interface GetUploadUrlReq {
  filekey: string;
  media_type: number;
  to_user_id: string;
  rawsize: number;
  rawfilemd5: string;
  filesize: number;
  no_need_thumb?: boolean;
  aeskey: string;
}

export interface GetUploadUrlResp {
  upload_param?: string;
  thumb_upload_param?: string;
  upload_full_url?: string;
}

export interface UploadedFileInfo {
  filekey: string;
  downloadEncryptedQueryParam: string;
  /** Raw AES-128 key as hex string (16 bytes -> 32 hex chars). */
  aeskeyHex: string;
  fileSize: number;
  fileSizeCiphertext: number;
}

function ensureTrailingSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

export function randomWechatUin(): string {
  const uint32 = crypto.randomBytes(4).readUInt32BE(0);
  return Buffer.from(String(uint32), "utf-8").toString("base64");
}

export function buildCommonHeaders(): Record<string, string> {
  return {
    "iLink-App-Id": ILINK_APP_ID,
    "iLink-App-ClientVersion": String(ILINK_CLIENT_VERSION),
  };
}

export function buildAuthHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    AuthorizationType: "ilink_bot_token",
    "X-WECHAT-UIN": randomWechatUin(),
    ...buildCommonHeaders(),
  };
  if (token?.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

export function buildBaseInfo(): { channel_version: string; bot_agent: string } {
  return {
    channel_version: CHANNEL_VERSION,
    bot_agent: BOT_AGENT,
  };
}

const LOSSLESS_ID_FIELDS = new Set(["message_id", "msg_id", "svr_id"]);

/**
 * Quote uint64 message identifier fields before JSON.parse so large IDs do not lose precision.
 */
export function parseLosslessJson<T>(rawText: string): T {
  let output = "";
  let index = 0;
  while (index < rawText.length) {
    if (rawText[index] !== '"') {
      output += rawText[index++];
      continue;
    }

    const stringStart = index;
    index++;
    let escaped = false;
    while (index < rawText.length) {
      const char = rawText[index++];
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        break;
      }
    }
    const stringToken = rawText.slice(stringStart, index);
    output += stringToken;

    let cursor = index;
    while (/\s/.test(rawText[cursor] ?? "")) cursor++;
    if (rawText[cursor] !== ":") continue;

    let key: unknown;
    try {
      key = JSON.parse(stringToken);
    } catch {
      continue;
    }
    if (typeof key !== "string" || !LOSSLESS_ID_FIELDS.has(key)) continue;

    output += rawText.slice(index, cursor + 1);
    cursor++;
    while (/\s/.test(rawText[cursor] ?? "")) {
      output += rawText[cursor++];
    }
    const numberStart = cursor;
    if (rawText[cursor] === "-") cursor++;
    while (/\d/.test(rawText[cursor] ?? "")) cursor++;
    if (cursor > numberStart && !(cursor === numberStart + 1 && rawText[numberStart] === "-")) {
      output += `"${rawText.slice(numberStart, cursor)}"`;
      index = cursor;
    } else {
      index = numberStart;
    }
  }
  return JSON.parse(output) as T;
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

export async function apiGet(params: {
  baseUrl: string;
  endpoint: string;
  timeoutMs?: number;
  label: string;
  abortSignal?: AbortSignal;
}): Promise<string> {
  const url = new URL(params.endpoint, ensureTrailingSlash(params.baseUrl));
  const controller = params.timeoutMs ? new AbortController() : undefined;
  const timer =
    controller && params.timeoutMs ? setTimeout(() => controller.abort(), params.timeoutMs) : undefined;
  const { signal, cleanup } = combineAbortSignals(controller, params.abortSignal);
  try {
    const res = await fetch(url.toString(), {
      method: "GET",
      headers: buildCommonHeaders(),
      ...(signal ? { signal } : {}),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`${params.label} HTTP ${res.status}: ${text}`);
    }
    return text;
  } finally {
    if (timer) clearTimeout(timer);
    cleanup();
  }
}

export async function apiPost(params: {
  baseUrl: string;
  endpoint: string;
  body: string;
  token?: string;
  timeoutMs?: number;
  label: string;
  abortSignal?: AbortSignal;
}): Promise<string> {
  const url = new URL(params.endpoint, ensureTrailingSlash(params.baseUrl));
  const controller = params.timeoutMs ? new AbortController() : undefined;
  const timer =
    controller && params.timeoutMs ? setTimeout(() => controller.abort(), params.timeoutMs) : undefined;
  const { signal, cleanup } = combineAbortSignals(controller, params.abortSignal);
  try {
    const res = await fetch(url.toString(), {
      method: "POST",
      headers: buildAuthHeaders(params.token),
      body: params.body,
      ...(signal ? { signal } : {}),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`${params.label} HTTP ${res.status}: ${text}`);
    }
    return text;
  } finally {
    if (timer) clearTimeout(timer);
    cleanup();
  }
}

export async function fetchBotQrCode(
  baseUrl: string = DEFAULT_WEIXIN_BASE_URL,
  localTokenList: string[] = [],
  botType: string = DEFAULT_BOT_TYPE,
): Promise<QRCodeResponse> {
  const raw = await apiPost({
    baseUrl,
    endpoint: `ilink/bot/get_bot_qrcode?bot_type=${encodeURIComponent(botType)}`,
    body: JSON.stringify({ local_token_list: localTokenList }),
    timeoutMs: DEFAULT_API_TIMEOUT_MS,
    label: "fetchBotQrCode",
  });
  return JSON.parse(raw) as QRCodeResponse;
}

export async function pollQrStatus(
  baseUrl: string,
  qrcode: string,
  verifyCode?: string,
  abortSignal?: AbortSignal,
  timeoutMs: number = DEFAULT_LONG_POLL_TIMEOUT_MS,
): Promise<StatusResponse> {
  try {
    let endpoint = `ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrcode)}`;
    if (verifyCode) {
      endpoint += `&verify_code=${encodeURIComponent(verifyCode)}`;
    }
    const raw = await apiGet({
      baseUrl,
      endpoint,
      timeoutMs,
      label: "pollQrStatus",
      abortSignal,
    });
    return JSON.parse(raw) as StatusResponse;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { status: "wait" };
    }
    throw err;
  }
}

export async function getUpdates(
  opts: WeixinApiOptions,
  getUpdatesBuf: string = "",
  abortSignal?: AbortSignal,
): Promise<GetUpdatesResp> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_LONG_POLL_TIMEOUT_MS;
  try {
    const raw = await apiPost({
      baseUrl: opts.baseUrl,
      endpoint: "ilink/bot/getupdates",
      body: JSON.stringify({
        get_updates_buf: getUpdatesBuf,
        base_info: buildBaseInfo(),
      }),
      token: opts.token,
      timeoutMs,
      label: "getUpdates",
      abortSignal,
    });
    return parseLosslessJson<GetUpdatesResp>(raw);
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { ret: 0, msgs: [], get_updates_buf: getUpdatesBuf };
    }
    throw err;
  }
}

export async function sendMessage(
  opts: WeixinApiOptions,
  req: SendMessageReq,
): Promise<SendMessageResp> {
  const raw = await apiPost({
    baseUrl: opts.baseUrl,
    endpoint: "ilink/bot/sendmessage",
    body: JSON.stringify({ ...req, base_info: buildBaseInfo() }),
    token: opts.token,
    timeoutMs: opts.timeoutMs ?? DEFAULT_API_TIMEOUT_MS,
    label: "sendMessage",
  });
  const resp = parseLosslessJson<SendMessageResp>(raw);
  if (resp.ret && resp.ret !== 0) {
    throw new Error(`sendMessage ret=${resp.ret} errmsg=${resp.errmsg ?? "(none)"}`);
  }
  return resp;
}

export async function getUploadUrl(
  opts: WeixinApiOptions,
  params: GetUploadUrlReq,
): Promise<GetUploadUrlResp> {
  const raw = await apiPost({
    baseUrl: opts.baseUrl,
    endpoint: "ilink/bot/getuploadurl",
    body: JSON.stringify({
      ...params,
      no_need_thumb: params.no_need_thumb ?? true,
      base_info: buildBaseInfo(),
    }),
    token: opts.token,
    timeoutMs: opts.timeoutMs ?? DEFAULT_API_TIMEOUT_MS,
    label: "getUploadUrl",
  });
  return JSON.parse(raw) as GetUploadUrlResp;
}

export function buildCdnUploadUrl(cdnBaseUrl: string, uploadParam: string, filekey: string): string {
  const base = cdnBaseUrl.replace(/\/+$/, "");
  return `${base}/upload?encrypted_query_param=${encodeURIComponent(uploadParam)}&filekey=${encodeURIComponent(filekey)}`;
}

export async function uploadBufferToCdn(params: {
  buf: Buffer;
  uploadFullUrl?: string;
  uploadParam?: string;
  filekey: string;
  cdnBaseUrl: string;
  aeskey: Buffer;
}): Promise<{ downloadParam: string }> {
  const ciphertext = encryptAesEcb(params.buf, params.aeskey);
  let cdnUrl: string;
  if (params.uploadFullUrl?.trim()) {
    cdnUrl = params.uploadFullUrl.trim();
  } else if (params.uploadParam) {
    cdnUrl = buildCdnUploadUrl(params.cdnBaseUrl, params.uploadParam, params.filekey);
  } else {
    throw new Error("CDN upload URL missing (need upload_full_url or upload_param)");
  }

  let lastError: unknown;
  for (let attempt = 1; attempt <= UPLOAD_MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(cdnUrl, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: new Uint8Array(ciphertext),
      });
      if (res.status >= 400 && res.status < 500) {
        const errMsg = res.headers.get("x-error-message") ?? (await res.text());
        throw new Error(`CDN upload client error ${res.status}: ${errMsg}`);
      }
      if (res.status !== 200) {
        const errMsg = res.headers.get("x-error-message") ?? `status ${res.status}`;
        throw new Error(`CDN upload server error: ${errMsg}`);
      }
      const downloadParam = res.headers.get("x-encrypted-param");
      if (!downloadParam) {
        throw new Error("CDN upload response missing x-encrypted-param header");
      }
      return { downloadParam };
    } catch (err) {
      lastError = err;
      if (err instanceof Error && err.message.includes("client error")) {
        throw err;
      }
      if (attempt < UPLOAD_MAX_RETRIES) {
        await new Promise((r) => setTimeout(r, 500 * attempt));
      }
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(`CDN upload failed after ${UPLOAD_MAX_RETRIES} attempts`);
}

export async function uploadFileToWeixinCdn(params: {
  filePath: string;
  toUserId: string;
  opts: WeixinApiOptions;
  cdnBaseUrl: string;
  mediaType: number;
}): Promise<UploadedFileInfo> {
  const plaintext = await fs.readFile(params.filePath);
  const rawsize = plaintext.length;
  const rawfilemd5 = crypto.createHash("md5").update(plaintext).digest("hex");
  const filesize = aesEcbPaddedSize(rawsize);
  const filekey = crypto.randomBytes(16).toString("hex");
  const aeskey = crypto.randomBytes(16);
  const aeskeyHex = aeskey.toString("hex");

  const uploadUrlResp = await getUploadUrl(params.opts, {
    filekey,
    media_type: params.mediaType,
    to_user_id: params.toUserId,
    rawsize,
    rawfilemd5,
    filesize,
    no_need_thumb: true,
    aeskey: aeskeyHex,
  });

  if (!uploadUrlResp.upload_full_url?.trim() && !uploadUrlResp.upload_param) {
    throw new Error(
      `getUploadUrl returned no upload URL: ${JSON.stringify(uploadUrlResp)}`,
    );
  }

  const { downloadParam } = await uploadBufferToCdn({
    buf: plaintext,
    uploadFullUrl: uploadUrlResp.upload_full_url,
    uploadParam: uploadUrlResp.upload_param,
    filekey,
    cdnBaseUrl: params.cdnBaseUrl,
    aeskey,
  });

  return {
    filekey,
    downloadEncryptedQueryParam: downloadParam,
    aeskeyHex,
    fileSize: rawsize,
    fileSizeCiphertext: filesize,
  };
}

export async function notifyStart(opts: WeixinApiOptions): Promise<void> {
  await apiPost({
    baseUrl: opts.baseUrl,
    endpoint: "ilink/bot/msg/notifystart",
    body: JSON.stringify({ base_info: buildBaseInfo() }),
    token: opts.token,
    timeoutMs: opts.timeoutMs ?? DEFAULT_CONFIG_TIMEOUT_MS,
    label: "notifyStart",
  });
}

export async function notifyStop(opts: WeixinApiOptions): Promise<void> {
  await apiPost({
    baseUrl: opts.baseUrl,
    endpoint: "ilink/bot/msg/notifystop",
    body: JSON.stringify({ base_info: buildBaseInfo() }),
    token: opts.token,
    timeoutMs: opts.timeoutMs ?? DEFAULT_CONFIG_TIMEOUT_MS,
    label: "notifyStop",
  });
}

export function buildMediaAesKeyBase64(aeskeyHex: string): string {
  // Matches official @tencent-weixin/openclaw-weixin send.ts:
  // aes_key = Buffer.from(uploaded.aeskey).toString("base64")
  return Buffer.from(aeskeyHex).toString("base64");
}

export function resolveFileName(filePath: string): string {
  return path.basename(filePath);
}
