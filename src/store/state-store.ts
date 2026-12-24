import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type {
  AppSettings,
  ContactRecord,
  MessageRecord,
  Platform,
  QqAccount,
  TelegramAccount,
  UiLocale,
  WeixinAccount,
} from "../types.js";

const MAX_MESSAGES = 200;
const VALID_LOCALES = new Set<UiLocale>(["zh-CN", "zh-TW", "en"]);

function isValidLocale(value: unknown): value is UiLocale {
  return typeof value === "string" && VALID_LOCALES.has(value as UiLocale);
}

/** 32 位十六进制 OpenID（不带连字符） */
const OPENID_HEX_RE = /^[0-9a-fA-F]{32}$/;
/** UUID 格式的 OpenID（带连字符） */
const OPENID_UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function normalizeQqTarget(raw: string): string {
  const trimmed = raw.trim();
  const id = trimmed.replace(/^qqbot:/i, "");
  if (/^c2c:/i.test(id)) {
    return `qqbot:c2c:${id.slice(4)}`;
  }
  if (/^group:/i.test(id)) {
    return `qqbot:group:${id.slice(6)}`;
  }
  if (OPENID_HEX_RE.test(id) || OPENID_UUID_RE.test(id)) {
    return `qqbot:c2c:${id}`;
  }
  return trimmed;
}

function readJsonFile<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath: string, data: unknown, sensitive = false): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), {
    encoding: "utf-8",
    ...(sensitive ? { mode: 0o600 } : {}),
  });
  fs.renameSync(tmpPath, filePath);
  if (sensitive && process.platform !== "win32") {
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // ignore chmod errors on filesystems that do not support POSIX modes
    }
  }
}

function makeContactId(platform: Platform, targetId: string): string {
  return `${platform}:${targetId}`;
}

export class StateStore {
  readonly dataDir: string;
  private readonly weixinPath: string;
  private readonly qqPath: string;
  private readonly telegramPath: string;
  private readonly contactsPath: string;
  private readonly messagesPath: string;
  private readonly settingsPath: string;

  private weixinCache: WeixinAccount | null;
  private qqCache: QqAccount | null;
  private telegramCache: TelegramAccount | null;
  private contactsCache: ContactRecord[];
  private messagesCache: MessageRecord[];
  private settingsCache: AppSettings;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    fs.mkdirSync(this.dataDir, { recursive: true });

    this.weixinPath = path.join(this.dataDir, "weixin.json");
    this.qqPath = path.join(this.dataDir, "qq.json");
    this.telegramPath = path.join(this.dataDir, "telegram.json");
    this.contactsPath = path.join(this.dataDir, "contacts.json");
    this.messagesPath = path.join(this.dataDir, "messages.json");
    this.settingsPath = path.join(this.dataDir, "settings.json");

    this.weixinCache = readJsonFile<WeixinAccount>(this.weixinPath);
    if (this.weixinCache && !this.weixinCache.contextTokens) {
      this.weixinCache.contextTokens = {};
    }
    this.qqCache = readJsonFile<QqAccount>(this.qqPath);
    this.telegramCache = readJsonFile<TelegramAccount>(this.telegramPath);
    const loadedContacts = readJsonFile<ContactRecord[]>(this.contactsPath);
    this.contactsCache = Array.isArray(loadedContacts) ? loadedContacts : [];
    const loadedMessages = readJsonFile<MessageRecord[]>(this.messagesPath);
    this.messagesCache = Array.isArray(loadedMessages) ? loadedMessages : [];
    const loadedSettings = readJsonFile<Partial<AppSettings>>(this.settingsPath);
    this.settingsCache = {
      locale: isValidLocale(loadedSettings?.locale) ? loadedSettings.locale : "zh-CN",
    };
  }

  // ── UI settings ──

  getLocale(): UiLocale {
    return this.settingsCache.locale;
  }

  setLocale(locale: UiLocale): UiLocale {
    const nextLocale: UiLocale = isValidLocale(locale) ? locale : "zh-CN";
    this.settingsCache = { ...this.settingsCache, locale: nextLocale };
    writeJsonAtomic(this.settingsPath, this.settingsCache);
    return nextLocale;
  }

  // ── WeChat account ──

  getWeixinAccount(): WeixinAccount | null {
    return this.weixinCache ? { ...this.weixinCache, contextTokens: { ...this.weixinCache.contextTokens } } : null;
  }

  saveWeixinAccount(account: WeixinAccount): void {
    this.weixinCache = {
      ...account,
      contextTokens: { ...(account.contextTokens ?? {}) },
    };
    writeJsonAtomic(this.weixinPath, this.weixinCache, true);
  }

  clearWeixinAccount(): void {
    this.weixinCache = null;
    if (fs.existsSync(this.weixinPath)) {
      fs.unlinkSync(this.weixinPath);
    }
  }

  setWeixinSyncBuf(syncBuf: string): void {
    if (!this.weixinCache) return;
    if (this.weixinCache.syncBuf === syncBuf) return;
    this.weixinCache.syncBuf = syncBuf;
    writeJsonAtomic(this.weixinPath, this.weixinCache, true);
  }

  setWeixinContextToken(userId: string, token: string): void {
    if (!this.weixinCache || !userId || !token) return;
    this.weixinCache.contextTokens[userId] = {
      token,
      updatedAt: Date.now(),
    };
    writeJsonAtomic(this.weixinPath, this.weixinCache, true);
  }

  getWeixinContextToken(userId: string): string | undefined {
    return this.weixinCache?.contextTokens?.[userId]?.token;
  }

  // ── QQ account ──

  getQqAccount(): QqAccount | null {
    return this.qqCache ? { ...this.qqCache } : null;
  }

  saveQqAccount(account: QqAccount): void {
    this.qqCache = { ...account };
    writeJsonAtomic(this.qqPath, this.qqCache, true);
  }

  clearQqAccount(): void {
    this.qqCache = null;
    if (fs.existsSync(this.qqPath)) {
      fs.unlinkSync(this.qqPath);
    }
  }

  // ── Telegram account ──

  getTelegramAccount(): TelegramAccount | null {
    return this.telegramCache ? { ...this.telegramCache } : null;
  }

  saveTelegramAccount(account: TelegramAccount): void {
    this.telegramCache = { ...account };
    writeJsonAtomic(this.telegramPath, this.telegramCache, true);
  }

  clearTelegramAccount(): void {
    this.telegramCache = null;
    if (fs.existsSync(this.telegramPath)) {
      fs.unlinkSync(this.telegramPath);
    }
  }

  setTelegramLastUpdateId(updateId: number): void {
    if (!this.telegramCache) return;
    if (this.telegramCache.lastUpdateId !== undefined && this.telegramCache.lastUpdateId >= updateId) {
      return;
    }
    this.telegramCache.lastUpdateId = updateId;
    writeJsonAtomic(this.telegramPath, this.telegramCache, true);
  }

  // ── Contacts & aliases ──

  listContacts(platform?: Platform): ContactRecord[] {
    const items = platform
      ? this.contactsCache.filter((c) => c.platform === platform)
      : this.contactsCache;
    return items
      .map((c) => ({ ...c, aliases: [...c.aliases] }))
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  }

  upsertContact(params: {
    platform: Platform;
    targetId: string;
    label?: string;
    aliases?: string[];
    lastSeenAt?: number;
  }): ContactRecord {
    const normalizedTarget =
      params.platform === "qq" ? normalizeQqTarget(params.targetId) : params.targetId.trim();
    const id = makeContactId(params.platform, normalizedTarget);
    const now = params.lastSeenAt ?? Date.now();
    const existing = this.contactsCache.find((c) => c.id === id);

    if (existing) {
      if (params.label?.trim()) existing.label = params.label.trim();
      if (params.aliases?.length) {
        const lowerSet = new Set(existing.aliases.map((a) => a.toLowerCase()));
        for (const rawAlias of params.aliases) {
          const alias = rawAlias.trim();
          if (alias && !lowerSet.has(alias.toLowerCase())) {
            existing.aliases.push(alias);
            lowerSet.add(alias.toLowerCase());
          }
        }
      }
      existing.lastSeenAt = Math.max(existing.lastSeenAt, now);
      writeJsonAtomic(this.contactsPath, this.contactsCache);
      return { ...existing, aliases: [...existing.aliases] };
    }

    const aliases: string[] = [];
    if (params.aliases?.length) {
      const seen = new Set<string>();
      for (const rawAlias of params.aliases) {
        const alias = rawAlias.trim();
        if (alias && !seen.has(alias.toLowerCase())) {
          aliases.push(alias);
          seen.add(alias.toLowerCase());
        }
      }
    }

    const record: ContactRecord = {
      id,
      platform: params.platform,
      targetId: normalizedTarget,
      ...(params.label?.trim() ? { label: params.label.trim() } : {}),
      aliases,
      lastSeenAt: now,
    };
    this.contactsCache.push(record);
    writeJsonAtomic(this.contactsPath, this.contactsCache);
    return { ...record, aliases: [...record.aliases] };
  }

  saveContactAlias(params: {
    platform: Platform;
    targetId: string;
    alias: string;
    label?: string;
  }): ContactRecord {
    const cleanAlias = params.alias.trim();
    if (!cleanAlias) {
      throw new Error("Alias cannot be empty");
    }
    const normalizedTarget =
      params.platform === "qq" ? normalizeQqTarget(params.targetId) : params.targetId.trim();
    const targetLower = cleanAlias.toLowerCase();

    // Ensure alias points to a single contact per platform
    for (const contact of this.contactsCache) {
      if (contact.platform === params.platform && contact.targetId !== normalizedTarget) {
        contact.aliases = contact.aliases.filter((a) => a.toLowerCase() !== targetLower);
      }
    }

    return this.upsertContact({
      platform: params.platform,
      targetId: normalizedTarget,
      label: params.label,
      aliases: [cleanAlias],
      lastSeenAt: Date.now(),
    });
  }

  resolveTarget(platform: Platform, to?: string): string | undefined {
    const raw = to?.trim();
    if (!raw || raw.toLowerCase() === "me" || raw.toLowerCase() === "self") {
      // Check explicit alias first
      const byAlias = this.findContactByAlias(platform, raw || "me");
      if (byAlias) return byAlias.targetId;
      if (platform === "weixin") {
        if (this.weixinCache?.userId) return this.weixinCache.userId;
        // Fallback to most recently seen contact
        const latest = this.listContacts("weixin")[0];
        return latest?.targetId;
      }
      if (platform === "qq") {
        if (this.qqCache?.defaultUserOpenid) {
          return normalizeQqTarget(this.qqCache.defaultUserOpenid);
        }
        if (this.qqCache?.defaultGroupOpenid) {
          return normalizeQqTarget(`group:${this.qqCache.defaultGroupOpenid}`);
        }
        const latest = this.listContacts("qq")[0];
        return latest?.targetId;
      }
      if (platform === "telegram") {
        if (this.telegramCache?.defaultChatId) {
          return this.telegramCache.defaultChatId;
        }
        const latest = this.listContacts("telegram")[0];
        return latest?.targetId;
      }
      return undefined;
    }

    const byAlias = this.findContactByAlias(platform, raw);
    if (byAlias) return byAlias.targetId;

    return platform === "qq" ? normalizeQqTarget(raw) : raw;
  }

  private findContactByAlias(platform: Platform, alias: string): ContactRecord | undefined {
    const needle = alias.trim().toLowerCase();
    return this.contactsCache.find(
      (c) =>
        c.platform === platform &&
        (c.aliases.some((a) => a.toLowerCase() === needle) ||
          (c.label && c.label.toLowerCase() === needle)),
    );
  }

  getContactLabel(platform: Platform, targetId: string): string | undefined {
    const normalized = platform === "qq" ? normalizeQqTarget(targetId) : targetId.trim();
    const found = this.contactsCache.find((c) => c.platform === platform && c.targetId === normalized);
    return found?.label ?? found?.aliases[0];
  }

  // ── Messages ring buffer ──

  appendMessage(entry: Omit<MessageRecord, "id" | "timestamp"> & { timestamp?: number; id?: string }): MessageRecord {
    const normalizedPeer =
      entry.platform === "qq" ? normalizeQqTarget(entry.peerId) : entry.peerId.trim();
    const record: MessageRecord = {
      id: entry.id ?? `${entry.platform}-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
      platform: entry.platform,
      direction: entry.direction,
      peerId: normalizedPeer,
      peerLabel: entry.peerLabel ?? this.getContactLabel(entry.platform, normalizedPeer),
      text: entry.text,
      ...(entry.mediaType ? { mediaType: entry.mediaType } : {}),
      ...(entry.msgId ? { msgId: entry.msgId } : {}),
      timestamp: entry.timestamp ?? Date.now(),
    };
    this.messagesCache.push(record);
    if (this.messagesCache.length > MAX_MESSAGES) {
      this.messagesCache = this.messagesCache.slice(this.messagesCache.length - MAX_MESSAGES);
    }
    writeJsonAtomic(this.messagesPath, this.messagesCache);
    return { ...record };
  }

  getMessages(opts?: { platform?: Platform; limit?: number; direction?: "inbound" | "outbound" }): MessageRecord[] {
    let items = this.messagesCache;
    if (opts?.platform) {
      items = items.filter((m) => m.platform === opts.platform);
    }
    if (opts?.direction) {
      items = items.filter((m) => m.direction === opts.direction);
    }
    const limit = Math.max(1, Math.min(opts?.limit ?? 50, MAX_MESSAGES));
    return items.slice(-limit).reverse().map((m) => ({ ...m }));
  }

  getMessageCount(): number {
    return this.messagesCache.length;
  }

  getContactCount(): number {
    return this.contactsCache.length;
  }
}
