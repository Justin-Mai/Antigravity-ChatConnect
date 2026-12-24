import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

import {
  LOCALE_OPTIONS,
  MESSAGES,
  formatDateTime,
  formatLoginHint,
  normalizeLocale,
  type Platform,
  type UiLocale,
  type UiMessages,
} from "./i18n.js";

type MediaKindChoice = "auto" | "file" | "image" | "video" | "voice";

interface QrLoginState {
  platform: Platform;
  phase: string;
  qrUrl?: string;
  qrDataUrl?: string;
  message: string;
  error?: string;
}

interface ChannelStatus {
  platform: Platform;
  configured: boolean;
  connected: boolean;
  monitoring: boolean;
  sessionExpired?: boolean;
  accountId?: string;
  userId?: string;
  defaultTarget?: string;
  apiBaseUrl?: string;
  sandbox?: boolean;
  contextTokenCount?: number;
  lastError?: string;
  login: QrLoginState;
}

interface ContactRecord {
  id: string;
  platform: Platform;
  targetId: string;
  label?: string;
  aliases: string[];
  lastSeenAt: number;
}

interface MessageRecord {
  id: string;
  platform: Platform;
  direction: "inbound" | "outbound";
  peerId: string;
  peerLabel?: string;
  text: string;
  mediaType?: string;
  timestamp: number;
}

interface DashboardState {
  locale?: UiLocale;
  status: {
    dataDir: string;
    weixin: ChannelStatus;
    qq: ChannelStatus;
    telegram: ChannelStatus;
    contactCount: number;
    messageCount: number;
  };
  contacts: ContactRecord[];
  messages: MessageRecord[];
}

const app = new App({ name: "Antigravity-ChatConnect", version: "1.0.0" }, {});

let state: DashboardState | null = null;
let locale: UiLocale = "zh-CN";
let lastRenderedSignature = "";
let activeTab: "overview" | "send" | "inbox" = "overview";
let toast: { kind: "ok" | "err"; text: string } | null = null;
let busy = false;
let pollTimer: number | null = null;
let sendPlatform: Platform = "weixin";

// Persistent draft state so periodic polling never wipes user input
let draftVerifyCode = "";
let draftQqAppId = "";
let draftQqSecret = "";
let draftQqDefaultTarget = "";
let qqManualOpen = false;
let draftTgToken = "";
let draftTgChatId = "";
let draftTgApiBase = "";
let tgAdvancedOpen = false;
let draftSendTo = "";
let draftSendText = "";
let draftMediaSource = "";
let draftMediaKind: MediaKindChoice = "auto";
let draftMediaCaption = "";

function t(): UiMessages {
  return MESSAGES[locale];
}

function syncDocumentLocale(): void {
  document.documentElement.lang = locale;
  document.title = t().pageTitle;
}

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function computeSignature(data: DashboardState): string {
  return JSON.stringify({
    locale,
    wx: {
      connected: data.status.weixin.connected,
      configured: data.status.weixin.configured,
      sessionExpired: data.status.weixin.sessionExpired,
      accountId: data.status.weixin.accountId,
      userId: data.status.weixin.userId,
      contextTokenCount: data.status.weixin.contextTokenCount,
      lastError: data.status.weixin.lastError,
      loginPhase: data.status.weixin.login.phase,
      loginMsg: data.status.weixin.login.message,
      hasQr: Boolean(data.status.weixin.login.qrDataUrl),
      qrLen: data.status.weixin.login.qrDataUrl?.length ?? 0,
    },
    qq: {
      connected: data.status.qq.connected,
      configured: data.status.qq.configured,
      accountId: data.status.qq.accountId,
      defaultTarget: data.status.qq.defaultTarget,
      sandbox: data.status.qq.sandbox,
      lastError: data.status.qq.lastError,
      loginPhase: data.status.qq.login.phase,
      loginMsg: data.status.qq.login.message,
      hasQr: Boolean(data.status.qq.login.qrDataUrl),
      qrLen: data.status.qq.login.qrDataUrl?.length ?? 0,
    },
    tg: {
      connected: data.status.telegram.connected,
      configured: data.status.telegram.configured,
      accountId: data.status.telegram.accountId,
      defaultTarget: data.status.telegram.defaultTarget,
      apiBaseUrl: data.status.telegram.apiBaseUrl,
      lastError: data.status.telegram.lastError,
    },
    contactCount: data.contacts.length,
    msgCount: data.messages.length,
    lastMsgId: data.messages[0]?.id ?? "",
  });
}

function isUserTyping(): boolean {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA";
}

function showToast(kind: "ok" | "err", text: string): void {
  toast = { kind, text };
  render(true);
}

function applyPayload(structured: unknown, forceRender = false): void {
  if (!structured || typeof structured !== "object") return;
  const obj = structured as Record<string, unknown>;
  let nextState: DashboardState | null = null;
  if ("status" in obj && "contacts" in obj && "messages" in obj) {
    nextState = obj as unknown as DashboardState;
  } else if ("weixin" in obj && "qq" in obj && "telegram" in obj) {
    nextState = {
      locale,
      status: obj as unknown as DashboardState["status"],
      contacts: state?.contacts ?? [],
      messages: state?.messages ?? [],
    };
  }
  if (!nextState) return;

  state = nextState;
  if (nextState.locale) {
    locale = normalizeLocale(nextState.locale);
    syncDocumentLocale();
  }
  if (!draftQqAppId && state.status.qq.accountId) {
    draftQqAppId = state.status.qq.accountId;
  }
  if (!draftTgChatId && state.status.telegram.defaultTarget) {
    draftTgChatId = state.status.telegram.defaultTarget;
  }
  if (!draftTgApiBase && state.status.telegram.apiBaseUrl) {
    draftTgApiBase = state.status.telegram.apiBaseUrl;
  }

  const nextSig = computeSignature(state);
  schedulePollingIfNeeded();

  if (!forceRender && nextSig === lastRenderedSignature) {
    return;
  }
  if (!forceRender && isUserTyping()) {
    return;
  }
  render(true);
}

function hasPendingLogin(): boolean {
  if (!state) return false;
  const activePhases = new Set(["pending", "scanned", "need_verifycode"]);
  return (
    activePhases.has(state.status.weixin.login.phase) ||
    activePhases.has(state.status.qq.login.phase)
  );
}

function schedulePollingIfNeeded(): void {
  if (hasPendingLogin()) {
    if (pollTimer === null) {
      pollTimer = window.setInterval(() => {
        void refreshState(true);
      }, 2500);
    }
  } else if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function callTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const res = await app.callServerTool({ name, arguments: args });
  if (res.isError) {
    const msg =
      res.content
        ?.map((c) => ("text" in c ? c.text : ""))
        .filter(Boolean)
        .join("\n") || t().toastFailed;
    throw new Error(msg);
  }
  return res.structuredContent;
}

async function refreshState(silent = false): Promise<void> {
  try {
    const data = await callTool("im_app_state");
    applyPayload(data, !silent);
  } catch (err) {
    if (!silent) {
      showToast("err", err instanceof Error ? err.message : String(err));
    }
  }
}

async function handleAction(fn: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  render(true);
  try {
    await fn();
  } catch (err) {
    showToast("err", err instanceof Error ? err.message : String(err));
  } finally {
    busy = false;
    render(true);
  }
}

function platformShortLabel(platform: Platform): string {
  const m = t();
  if (platform === "weixin") return m.platformShortWeixin;
  if (platform === "qq") return m.platformShortQq;
  return m.platformShortTelegram;
}

function platformBtnClass(platform: Platform): string {
  if (platform === "weixin") return "btn-wx";
  if (platform === "qq") return "btn-qq";
  return "btn-tg";
}

function badgeFor(ch: ChannelStatus): { cls: string; text: string } {
  const m = t();
  if (ch.sessionExpired) return { cls: "err", text: m.statusExpired };
  if (ch.connected) return { cls: "ok", text: m.statusConnected };
  if (
    ch.login.phase === "pending" ||
    ch.login.phase === "scanned" ||
    ch.login.phase === "need_verifycode"
  ) {
    return {
      cls: "pending",
      text: ch.login.phase === "need_verifycode" ? m.statusWaitingVerify : m.statusScanning,
    };
  }
  if (ch.configured) return { cls: "pending", text: m.statusConfigured };
  return { cls: "", text: m.statusDisconnected };
}

function renderWeixinCard(wx: ChannelStatus): string {
  const m = t();
  const b = badgeFor(wx);
  const showQr =
    wx.login.qrDataUrl &&
    (wx.login.phase === "pending" ||
      wx.login.phase === "scanned" ||
      wx.login.phase === "need_verifycode");

  return `
    <div class="card">
      <div class="card-head">
        <div class="card-title">
          <span class="dot ${wx.connected ? "ok" : wx.sessionExpired ? "warn" : ""}"></span>
          <span>${esc(m.wxTitle)}</span>
        </div>
        <span class="badge ${b.cls}">${esc(b.text)}</span>
      </div>
      <div class="meta">
        ${wx.accountId ? `<div>${esc(m.wxBotId)}: <code>${esc(wx.accountId)}</code></div>` : `<div>${esc(m.wxSubtitle)}</div>`}
        ${wx.userId ? `<div>${esc(m.wxBoundUser)}: <code>${esc(wx.userId)}</code></div>` : ""}
        ${wx.configured ? `<div>${esc(m.wxContextTokens(wx.contextTokenCount ?? 0))}</div>` : ""}
        ${wx.lastError ? `<div style="color:var(--accent-danger)">${esc(m.errorPrefix)}: ${esc(wx.lastError)}</div>` : ""}
      </div>
      ${
        showQr
          ? `
        <div class="qr-box">
          <img src="${esc(wx.login.qrDataUrl)}" alt="${esc(m.wxQrAlt)}" />
          <div class="qr-hint">${esc(formatLoginHint(locale, "weixin", wx.login.phase, wx.login.message))}</div>
          ${
            wx.login.phase === "need_verifycode"
              ? `
            <div class="row" style="width:100%">
              <input id="wx-verify-input" placeholder="${esc(m.wxVerifyPlaceholder)}" value="${esc(draftVerifyCode)}" />
              <button class="btn btn-wx" data-action="wx-verify" ${busy ? "disabled" : ""}>${esc(m.wxVerifySubmit)}</button>
            </div>
          `
              : ""
          }
        </div>
      `
          : ""
      }
      <div class="row">
        <button class="btn btn-wx" data-action="wx-login" ${busy ? "disabled" : ""}>
          ${esc(wx.configured ? m.wxBtnRelogin : m.wxBtnLogin)}
        </button>
        ${
          wx.configured
            ? `<button class="btn btn-danger" data-action="wx-logout" ${busy ? "disabled" : ""}>${esc(m.wxBtnLogout)}</button>`
            : ""
        }
      </div>
    </div>
  `;
}

function renderQqCard(qq: ChannelStatus): string {
  const m = t();
  const b = badgeFor(qq);
  const showQr = qq.login.qrDataUrl && (qq.login.phase === "pending" || qq.login.phase === "scanned");

  return `
    <div class="card">
      <div class="card-head">
        <div class="card-title">
          <span class="dot ${qq.connected ? "ok" : qq.configured ? "warn" : ""}"></span>
          <span>${esc(m.qqTitle)}</span>
        </div>
        <span class="badge ${b.cls}">${esc(b.text)}</span>
      </div>
      <div class="meta">
        ${qq.accountId ? `<div>AppID: <code>${esc(qq.accountId)}</code></div>` : `<div>${esc(m.qqSubtitle)}</div>`}
        ${qq.defaultTarget ? `<div>${esc(m.qqDefaultTarget)}: <code>${esc(qq.defaultTarget)}</code></div>` : ""}
        ${qq.sandbox ? `<div>${esc(m.qqSandbox)}</div>` : ""}
        ${qq.lastError ? `<div style="color:var(--accent-danger)">${esc(m.errorPrefix)}: ${esc(qq.lastError)}</div>` : ""}
      </div>
      ${
        showQr
          ? `
        <div class="qr-box">
          <img src="${esc(qq.login.qrDataUrl)}" alt="${esc(m.qqQrAlt)}" />
          <div class="qr-hint">${esc(formatLoginHint(locale, "qq", qq.login.phase, qq.login.message))}</div>
        </div>
      `
          : ""
      }
      <div class="row">
        <button class="btn btn-qq" data-action="qq-login" ${busy ? "disabled" : ""}>
          ${esc(qq.configured ? m.qqBtnRelogin : m.qqBtnLogin)}
        </button>
        ${
          qq.configured
            ? `<button class="btn btn-danger" data-action="qq-logout" ${busy ? "disabled" : ""}>${esc(m.qqBtnLogout)}</button>`
            : ""
        }
      </div>
      <details id="qq-manual-details" ${qqManualOpen ? "open" : ""}>
        <summary>${esc(m.qqManualSummary)}</summary>
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px">
          <input id="qq-appid" placeholder="${esc(m.qqAppIdPlaceholder)}" value="${esc(draftQqAppId)}" />
          <input id="qq-secret" type="password" placeholder="${esc(m.qqSecretPlaceholder)}" value="${esc(draftQqSecret)}" />
          <input id="qq-default-target" placeholder="${esc(m.qqTargetPlaceholder)}" value="${esc(draftQqDefaultTarget)}" />
          <button class="btn" data-action="qq-save-manual" ${busy ? "disabled" : ""}>${esc(m.qqSaveBtn)}</button>
        </div>
      </details>
    </div>
  `;
}

function renderTelegramCard(tg: ChannelStatus): string {
  const m = t();
  const b = badgeFor(tg);

  return `
    <div class="card">
      <div class="card-head">
        <div class="card-title">
          <span class="dot ${tg.connected ? "ok" : tg.configured ? "warn" : ""}"></span>
          <span>${esc(m.tgTitle)}</span>
        </div>
        <span class="badge ${b.cls}">${esc(b.text)}</span>
      </div>
      <div class="meta">
        ${tg.accountId ? `<div>${esc(m.tgBotLabel)}: <code>${esc(tg.accountId)}</code></div>` : `<div>${esc(m.tgSubtitle)}</div>`}
        ${tg.defaultTarget ? `<div>${esc(m.tgDefaultChat)}: <code>${esc(tg.defaultTarget)}</code></div>` : ""}
        ${tg.apiBaseUrl ? `<div>${esc(m.tgApiBaseLabel)}: <code>${esc(tg.apiBaseUrl)}</code></div>` : ""}
        ${tg.lastError ? `<div style="color:var(--accent-danger)">${esc(m.errorPrefix)}: ${esc(tg.lastError)}</div>` : ""}
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        <input id="tg-token" type="password" placeholder="${esc(m.tgTokenPlaceholder)}" value="${esc(draftTgToken)}" />
        <input id="tg-chat-id" placeholder="${esc(m.tgChatIdPlaceholder)}" value="${esc(draftTgChatId)}" />
      </div>
      <details id="tg-advanced-details" ${tgAdvancedOpen ? "open" : ""}>
        <summary>${esc(m.tgAdvancedSummary)}</summary>
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px">
          <input id="tg-api-base" placeholder="${esc(m.tgApiBasePlaceholder)}" value="${esc(draftTgApiBase)}" />
        </div>
      </details>
      <div class="row">
        <button class="btn btn-tg" data-action="tg-save" ${busy ? "disabled" : ""}>
          ${esc(tg.configured ? m.tgReconnectBtn : m.tgSaveBtn)}
        </button>
        ${
          tg.configured
            ? `<button class="btn btn-danger" data-action="tg-logout" ${busy ? "disabled" : ""}>${esc(m.tgBtnLogout)}</button>`
            : ""
        }
      </div>
    </div>
  `;
}

function renderSendTab(): string {
  const m = t();
  const contacts = (state?.contacts ?? []).filter((c) => c.platform === sendPlatform);
  const optionsHtml = contacts
    .map(
      (c) =>
        `<option value="${esc(c.targetId)}" ${draftSendTo === c.targetId ? "selected" : ""}>${esc(c.label || c.aliases[0] || c.targetId)} (${esc(c.targetId)})</option>`,
    )
    .join("");
  const targetPlaceholder =
    sendPlatform === "weixin"
      ? m.placeholderToWeixin
      : sendPlatform === "qq"
        ? m.placeholderToQq
        : m.placeholderToTelegram;
  const sourceLabel = sendPlatform === "weixin" ? m.mediaSourceLabelLocal : m.mediaSourceLabelLocalOrUrl;
  const btnCls = platformBtnClass(sendPlatform);

  return `
    <div style="display:flex;flex-direction:column;gap:12px">
      <div class="card">
        <div class="card-head">
          <div class="card-title"><span>${esc(m.sendTextTitle)}</span></div>
        </div>
        <div class="field">
          <label>${esc(m.sendPlatformLabel)}</label>
          <select id="send-platform">
            <option value="weixin" ${sendPlatform === "weixin" ? "selected" : ""}>${esc(m.platformWeixin)}</option>
            <option value="qq" ${sendPlatform === "qq" ? "selected" : ""}>${esc(m.platformQq)}</option>
            <option value="telegram" ${sendPlatform === "telegram" ? "selected" : ""}>${esc(m.platformTelegram)}</option>
          </select>
        </div>
        ${
          contacts.length > 0
            ? `
          <div class="field">
            <label>${esc(m.quickContactLabel)}</label>
            <select id="send-contact">
              <option value="">${esc(m.defaultTargetOption)}</option>
              ${optionsHtml}
            </select>
          </div>
        `
            : ""
        }
        <div class="field">
          <label>${esc(m.customTargetLabel)}</label>
          <input id="send-to" value="${esc(draftSendTo)}" placeholder="${esc(targetPlaceholder)}" />
        </div>
        <div class="field">
          <label>${esc(m.messageContentLabel)}</label>
          <textarea id="send-text" placeholder="${esc(m.messagePlaceholder)}">${esc(draftSendText)}</textarea>
        </div>
        <div class="row">
          <button class="btn ${btnCls}" data-action="send-msg" ${busy ? "disabled" : ""}>
            ${esc(m.sendTextBtn)}
          </button>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div class="card-title"><span>${esc(m.sendMediaTitle)}</span></div>
        </div>
        <div class="field">
          <label>${esc(sourceLabel)}</label>
          <input id="media-source" value="${esc(draftMediaSource)}" placeholder="${esc(m.mediaSourcePlaceholder)}" />
        </div>
        <div class="field">
          <label>${esc(m.mediaKindLabel)}</label>
          <select id="media-kind">
            <option value="auto" ${draftMediaKind === "auto" ? "selected" : ""}>${esc(m.mediaKindAuto)}</option>
            <option value="file" ${draftMediaKind === "file" ? "selected" : ""}>${esc(m.mediaKindFile)}</option>
            <option value="image" ${draftMediaKind === "image" ? "selected" : ""}>${esc(m.mediaKindImage)}</option>
            <option value="video" ${draftMediaKind === "video" ? "selected" : ""}>${esc(m.mediaKindVideo)}</option>
            <option value="voice" ${draftMediaKind === "voice" ? "selected" : ""}>${esc(m.mediaKindVoice)}</option>
          </select>
        </div>
        <div class="field">
          <label>${esc(m.mediaCaptionLabel)}</label>
          <input id="media-caption" value="${esc(draftMediaCaption)}" placeholder="${esc(m.mediaCaptionPlaceholder)}" />
        </div>
        <div class="row">
          <button class="btn ${btnCls}" data-action="send-media" ${busy ? "disabled" : ""}>
            ${esc(m.sendMediaBtn)}
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderInboxTab(): string {
  const m = t();
  const msgs = state?.messages ?? [];
  if (msgs.length === 0) {
    return `<div class="card"><div class="empty">${esc(m.inboxEmpty)}</div></div>`;
  }
  const items = msgs
    .map(
      (msg) => `
      <div class="msg-item">
        <div class="msg-top">
          <span>
            <strong>${esc(platformShortLabel(msg.platform))}</strong>
            · ${esc(msg.direction === "inbound" ? m.dirInbound : m.dirOutbound)}
            · ${esc(msg.peerLabel || msg.peerId)}
          </span>
          <span>${esc(formatDateTime(msg.timestamp, locale))}</span>
        </div>
        <div class="msg-body">${esc(msg.text)}</div>
      </div>
    `,
    )
    .join("");
  return `<div class="card"><div class="msg-list">${items}</div></div>`;
}

function render(force = false): void {
  const root = document.getElementById("root");
  if (!root) return;
  const m = t();

  if (!state) {
    root.innerHTML = `<div class="app"><div class="empty">${esc(m.connecting)}</div></div>`;
    return;
  }

  const sig = computeSignature(state);
  if (!force && sig === lastRenderedSignature) {
    return;
  }
  lastRenderedSignature = sig;

  let bodyHtml = "";
  if (activeTab === "overview") {
    bodyHtml = `<div class="grid">${renderWeixinCard(state.status.weixin)}${renderQqCard(state.status.qq)}${renderTelegramCard(state.status.telegram)}</div>`;
  } else if (activeTab === "send") {
    bodyHtml = renderSendTab();
  } else {
    bodyHtml = renderInboxTab();
  }

  const localeOptionsHtml = LOCALE_OPTIONS.map(
    (opt) =>
      `<option value="${opt.value}" ${locale === opt.value ? "selected" : ""}>${esc(opt.label)}</option>`,
  ).join("");

  root.innerHTML = `
    <div class="app">
      <div class="header">
        <div class="brand">
          <div class="brand-mark">CC</div>
          <div>
            <h1>${esc(m.brandTitle)}</h1>
            <p>${esc(m.subtitle)}</p>
          </div>
        </div>
        <div class="header-actions">
          <select id="lang-select" class="lang-select" aria-label="${esc(m.languageLabel)}">
            ${localeOptionsHtml}
          </select>
          <button class="btn" data-action="refresh" ${busy ? "disabled" : ""}>${esc(m.refresh)}</button>
        </div>
      </div>
      <div class="tabs">
        <button class="tab ${activeTab === "overview" ? "active" : ""}" data-tab="overview">${esc(m.tabOverview)}</button>
        <button class="tab ${activeTab === "send" ? "active" : ""}" data-tab="send">${esc(m.tabSend)}</button>
        <button class="tab ${activeTab === "inbox" ? "active" : ""}" data-tab="inbox">${esc(m.tabInbox(state.messages.length))}</button>
      </div>
      ${toast ? `<div class="toast ${toast.kind}">${esc(toast.text)}</div>` : ""}
      ${bodyHtml}
    </div>
  `;

  // Sync draft state listeners so polling never loses user edits
  const bindInput = (selector: string, setter: (v: string) => void) => {
    const el = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
    if (el) {
      el.addEventListener("input", () => setter(el.value));
    }
  };
  bindInput("#wx-verify-input", (v) => { draftVerifyCode = v; });
  bindInput("#qq-appid", (v) => { draftQqAppId = v; });
  bindInput("#qq-secret", (v) => { draftQqSecret = v; });
  bindInput("#qq-default-target", (v) => { draftQqDefaultTarget = v; });
  bindInput("#tg-token", (v) => { draftTgToken = v; });
  bindInput("#tg-chat-id", (v) => { draftTgChatId = v; });
  bindInput("#tg-api-base", (v) => { draftTgApiBase = v; });
  bindInput("#send-to", (v) => { draftSendTo = v; });
  bindInput("#send-text", (v) => { draftSendText = v; });
  bindInput("#media-source", (v) => { draftMediaSource = v; });
  bindInput("#media-caption", (v) => { draftMediaCaption = v; });

  const qqDetails = root.querySelector<HTMLDetailsElement>("#qq-manual-details");
  if (qqDetails) {
    qqDetails.addEventListener("toggle", () => {
      qqManualOpen = qqDetails.open;
    });
  }

  const tgDetails = root.querySelector<HTMLDetailsElement>("#tg-advanced-details");
  if (tgDetails) {
    tgDetails.addEventListener("toggle", () => {
      tgAdvancedOpen = tgDetails.open;
    });
  }

  const langSelect = root.querySelector<HTMLSelectElement>("#lang-select");
  if (langSelect) {
    langSelect.addEventListener("change", () => {
      const nextLocale = normalizeLocale(langSelect.value);
      locale = nextLocale;
      syncDocumentLocale();
      toast = { kind: "ok", text: t().toastLangSaved };
      render(true);
      void callTool("im_app_set_locale", { locale: nextLocale })
        .then((data) => applyPayload(data, true))
        .catch(() => {
          // Keep optimistic locale selection even if persistence call fails
        });
    });
  }

  root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((el) => {
    el.addEventListener("click", () => {
      activeTab = el.dataset.tab as typeof activeTab;
      render(true);
    });
  });

  const platformSelect = root.querySelector<HTMLSelectElement>("#send-platform");
  if (platformSelect) {
    platformSelect.addEventListener("change", () => {
      sendPlatform = platformSelect.value as Platform;
      render(true);
    });
  }

  const mediaKindSelect = root.querySelector<HTMLSelectElement>("#media-kind");
  if (mediaKindSelect) {
    mediaKindSelect.addEventListener("change", () => {
      draftMediaKind = mediaKindSelect.value as MediaKindChoice;
    });
  }

  const contactSelect = root.querySelector<HTMLSelectElement>("#send-contact");
  const toInput = root.querySelector<HTMLInputElement>("#send-to");
  if (contactSelect && toInput) {
    contactSelect.addEventListener("change", () => {
      draftSendTo = contactSelect.value;
      toInput.value = contactSelect.value;
    });
  }

  root.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((el) => {
    el.addEventListener("click", () => {
      const action = el.dataset.action;
      if (action === "refresh") {
        void handleAction(async () => {
          await refreshState();
          showToast("ok", t().toastRefreshed);
        });
      } else if (action === "wx-login") {
        void handleAction(async () => {
          draftVerifyCode = "";
          await callTool("im_weixin_login_start", { force: true });
          await refreshState(true);
          showToast("ok", t().toastWxQrReady);
        });
      } else if (action === "wx-verify") {
        const code = draftVerifyCode.trim();
        if (!code) {
          showToast("err", t().toastWxVerifyEmpty);
          return;
        }
        void handleAction(async () => {
          await callTool("im_weixin_submit_verify_code", { code });
          draftVerifyCode = "";
          await refreshState(true);
          showToast("ok", t().toastWxVerifySent);
        });
      } else if (action === "wx-logout") {
        void handleAction(async () => {
          await callTool("im_weixin_logout");
          await refreshState(true);
          showToast("ok", t().toastWxLoggedOut);
        });
      } else if (action === "qq-login") {
        void handleAction(async () => {
          await callTool("im_qq_login_start", { force: true });
          await refreshState(true);
          showToast("ok", t().toastQqQrReady);
        });
      } else if (action === "qq-save-manual") {
        const appId = draftQqAppId.trim();
        const appSecret = draftQqSecret.trim();
        const defaultTarget = draftQqDefaultTarget.trim() || undefined;
        if (!appId || !appSecret) {
          showToast("err", t().toastQqManualMissing);
          return;
        }
        void handleAction(async () => {
          await callTool("im_qq_configure", { appId, appSecret, defaultTarget });
          draftQqSecret = "";
          qqManualOpen = false;
          await refreshState(true);
          showToast("ok", t().toastQqConfigured);
        });
      } else if (action === "qq-logout") {
        void handleAction(async () => {
          await callTool("im_qq_logout");
          await refreshState(true);
          showToast("ok", t().toastQqLoggedOut);
        });
      } else if (action === "tg-save") {
        const botToken = draftTgToken.trim();
        const defaultChatId = draftTgChatId.trim() || undefined;
        const apiBaseUrl = draftTgApiBase.trim() || undefined;
        if (!botToken) {
          showToast("err", t().toastTgTokenMissing);
          return;
        }
        void handleAction(async () => {
          await callTool("im_telegram_configure", { botToken, defaultChatId, apiBaseUrl });
          draftTgToken = "";
          tgAdvancedOpen = false;
          await refreshState(true);
          showToast("ok", t().toastTgConfigured);
        });
      } else if (action === "tg-logout") {
        void handleAction(async () => {
          await callTool("im_telegram_logout");
          draftTgChatId = "";
          await refreshState(true);
          showToast("ok", t().toastTgLoggedOut);
        });
      } else if (action === "send-msg") {
        const to = draftSendTo.trim() || undefined;
        const text = draftSendText.trim();
        if (!text) {
          showToast("err", t().toastTextEmpty);
          return;
        }
        void handleAction(async () => {
          await callTool("im_send_message", { platform: sendPlatform, to, text });
          draftSendText = "";
          await refreshState(true);
          showToast("ok", t().toastTextSent(platformShortLabel(sendPlatform)));
        });
      } else if (action === "send-media") {
        const to = draftSendTo.trim() || undefined;
        const source = draftMediaSource.trim();
        const caption = draftMediaCaption.trim() || undefined;
        if (!source) {
          showToast("err", t().toastMediaEmpty);
          return;
        }
        void handleAction(async () => {
          const args: Record<string, unknown> = {
            platform: sendPlatform,
            source,
            ...(to ? { to } : {}),
            ...(caption ? { caption } : {}),
            ...(draftMediaKind !== "auto" ? { mediaKind: draftMediaKind } : {}),
          };
          await callTool("im_send_media", args);
          draftMediaSource = "";
          draftMediaCaption = "";
          await refreshState(true);
          showToast("ok", t().toastMediaSent(platformShortLabel(sendPlatform)));
        });
      }
    });
  });
}

// Register handlers BEFORE connect()
app.ontoolresult = (result) => {
  applyPayload(result.structuredContent, true);
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

void (async () => {
  syncDocumentLocale();
  render(true);
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (!state) {
    await refreshState(true);
  }
})();
