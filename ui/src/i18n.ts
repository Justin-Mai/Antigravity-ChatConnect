export type UiLocale = "zh-CN" | "zh-TW" | "en";
export type Platform = "weixin" | "qq" | "telegram";

export interface LocaleOption {
  value: UiLocale;
  label: string;
}

export const LOCALE_OPTIONS: LocaleOption[] = [
  { value: "zh-CN", label: "简体中文" },
  { value: "zh-TW", label: "繁體中文" },
  { value: "en", label: "English" },
];

export function normalizeLocale(raw?: string): UiLocale {
  if (raw === "zh-TW" || raw === "en" || raw === "zh-CN") {
    return raw;
  }
  return "zh-CN";
}

export interface UiMessages {
  brandTitle: string;
  pageTitle: string;
  subtitle: string;
  connecting: string;
  languageLabel: string;
  refresh: string;
  tabOverview: string;
  tabSend: string;
  tabInbox: (count: number) => string;
  statusExpired: string;
  statusConnected: string;
  statusWaitingVerify: string;
  statusScanning: string;
  statusConfigured: string;
  statusDisconnected: string;
  errorPrefix: string;
  wxTitle: string;
  wxSubtitle: string;
  wxBotId: string;
  wxBoundUser: string;
  wxContextTokens: (count: number) => string;
  wxQrAlt: string;
  wxVerifyPlaceholder: string;
  wxVerifySubmit: string;
  wxBtnRelogin: string;
  wxBtnLogin: string;
  wxBtnLogout: string;
  qqTitle: string;
  qqSubtitle: string;
  qqDefaultTarget: string;
  qqSandbox: string;
  qqQrAlt: string;
  qqBtnRelogin: string;
  qqBtnLogin: string;
  qqBtnLogout: string;
  qqManualSummary: string;
  qqAppIdPlaceholder: string;
  qqSecretPlaceholder: string;
  qqTargetPlaceholder: string;
  qqSaveBtn: string;
  tgTitle: string;
  tgSubtitle: string;
  tgBotLabel: string;
  tgDefaultChat: string;
  tgApiBaseLabel: string;
  tgTokenPlaceholder: string;
  tgChatIdPlaceholder: string;
  tgAdvancedSummary: string;
  tgApiBasePlaceholder: string;
  tgSaveBtn: string;
  tgReconnectBtn: string;
  tgBtnLogout: string;
  sendTextTitle: string;
  sendPlatformLabel: string;
  platformWeixin: string;
  platformQq: string;
  platformTelegram: string;
  quickContactLabel: string;
  defaultTargetOption: string;
  customTargetLabel: string;
  placeholderToWeixin: string;
  placeholderToQq: string;
  placeholderToTelegram: string;
  messageContentLabel: string;
  messagePlaceholder: string;
  sendTextBtn: string;
  sendMediaTitle: string;
  mediaSourceLabelLocal: string;
  mediaSourceLabelLocalOrUrl: string;
  mediaSourcePlaceholder: string;
  mediaKindLabel: string;
  mediaKindAuto: string;
  mediaKindFile: string;
  mediaKindImage: string;
  mediaKindVideo: string;
  mediaKindVoice: string;
  mediaCaptionLabel: string;
  mediaCaptionPlaceholder: string;
  sendMediaBtn: string;
  inboxEmpty: string;
  dirInbound: string;
  dirOutbound: string;
  platformShortWeixin: string;
  platformShortQq: string;
  platformShortTelegram: string;
  toastFailed: string;
  toastRefreshed: string;
  toastLangSaved: string;
  toastWxQrReady: string;
  toastWxVerifyEmpty: string;
  toastWxVerifySent: string;
  toastWxLoggedOut: string;
  toastQqQrReady: string;
  toastQqManualMissing: string;
  toastQqConfigured: string;
  toastQqLoggedOut: string;
  toastTgTokenMissing: string;
  toastTgConfigured: string;
  toastTgLoggedOut: string;
  toastTextEmpty: string;
  toastTextSent: (platformLabel: string) => string;
  toastMediaEmpty: string;
  toastMediaSent: (platformLabel: string) => string;
}

export const MESSAGES: Record<UiLocale, UiMessages> = {
  "zh-CN": {
    brandTitle: "聊天机器人",
    pageTitle: "聊天机器人 — Antigravity-ChatConnect",
    subtitle: "内置微信、QQ 与 Telegram 机器人控制台（无需打开桌面客户端）",
    connecting: "正在连接聊天机器人服务...",
    languageLabel: "界面语言",
    refresh: "刷新",
    tabOverview: "绑定与状态",
    tabSend: "发消息",
    tabInbox: (count) => `消息记录 (${count})`,
    statusExpired: "会话过期",
    statusConnected: "已连接",
    statusWaitingVerify: "等待验证码",
    statusScanning: "扫码中",
    statusConfigured: "已配置",
    statusDisconnected: "未连接",
    errorPrefix: "错误",
    wxTitle: "微信机器人 (iLink)",
    wxSubtitle: "官方 iLink ClawBot 协议，无需打开 PC 微信",
    wxBotId: "Bot ID",
    wxBoundUser: "绑定用户",
    wxContextTokens: (count) => `已缓存 context_token: ${count} 个`,
    wxQrAlt: "微信登录二维码",
    wxVerifyPlaceholder: "输入手机微信显示的数字配对码",
    wxVerifySubmit: "提交",
    wxBtnRelogin: "重新扫码绑定",
    wxBtnLogin: "扫码连接微信",
    wxBtnLogout: "退出",
    qqTitle: "QQ 机器人 (官方开放平台)",
    qqSubtitle: "官方 QQ Bot SDK，支持一键扫码绑定或 AppID 接入",
    qqDefaultTarget: "默认目标",
    qqSandbox: "环境: Sandbox",
    qqQrAlt: "QQ 绑定二维码",
    qqBtnRelogin: "重新扫码绑定",
    qqBtnLogin: "扫码绑定 QQ 机器人",
    qqBtnLogout: "解绑",
    qqManualSummary: "手动填写 AppID / AppSecret",
    qqAppIdPlaceholder: "QQ Bot AppID",
    qqSecretPlaceholder: "QQ Bot AppSecret",
    qqTargetPlaceholder: "可选：默认目标 openid 或 group:xxx",
    qqSaveBtn: "保存并连接",
    tgTitle: "Telegram 机器人",
    tgSubtitle: "官方 Bot API 长轮询，通过 @BotFather 获取 Token 即可直连",
    tgBotLabel: "机器人",
    tgDefaultChat: "默认 chat_id",
    tgApiBaseLabel: "API 地址",
    tgTokenPlaceholder: "Bot Token (来自 @BotFather)",
    tgChatIdPlaceholder: "可选：默认 chat_id（留空则收到首条消息后自动绑定）",
    tgAdvancedSummary: "高级：自定义 Bot API 地址 / 代理",
    tgApiBasePlaceholder: "https://api.telegram.org",
    tgSaveBtn: "验证并连接",
    tgReconnectBtn: "更新并重连",
    tgBtnLogout: "解绑",
    sendTextTitle: "发送文本消息",
    sendPlatformLabel: "发送平台",
    platformWeixin: "微信机器人 (iLink)",
    platformQq: "QQ 机器人",
    platformTelegram: "Telegram 机器人",
    quickContactLabel: "快捷选择联系人",
    defaultTargetOption: "默认目标 (me)",
    customTargetLabel: "自定义目标 ID / 别名（留空则发给默认绑定账号）",
    placeholderToWeixin: "例如: me 或 o9cq...@im.wechat",
    placeholderToQq: "例如: me 或 qqbot:c2c:xxx / qqbot:group:xxx",
    placeholderToTelegram: "例如: me 或 123456789 / @channel",
    messageContentLabel: "消息内容",
    messagePlaceholder: "输入要通过机器人直接发送的消息...",
    sendTextBtn: "发送消息",
    sendMediaTitle: "发送文件 / 图片（支持 .md）",
    mediaSourceLabelLocal: "本地文件路径",
    mediaSourceLabelLocalOrUrl: "本地文件路径或 HTTP(S) URL",
    mediaSourcePlaceholder: "例如: D:\\docs\\report.md 或 ~/Desktop/notes.md",
    mediaKindLabel: "媒体类型",
    mediaKindAuto: "自动识别（.md/.txt/.pdf 等按文件发送）",
    mediaKindFile: "文件附件 (file)",
    mediaKindImage: "图片 (image)",
    mediaKindVideo: "视频 (video)",
    mediaKindVoice: "语音 (voice)",
    mediaCaptionLabel: "可选附言",
    mediaCaptionPlaceholder: "可选：随文件一起发送的说明文字",
    sendMediaBtn: "发送文件 / 媒体",
    inboxEmpty: "暂无消息记录。绑定后给机器人发消息，或从“发消息”页发送测试。",
    dirInbound: "收到",
    dirOutbound: "发出",
    platformShortWeixin: "微信",
    platformShortQq: "QQ",
    platformShortTelegram: "Telegram",
    toastFailed: "操作失败",
    toastRefreshed: "状态已刷新",
    toastLangSaved: "语言已切换为简体中文",
    toastWxQrReady: "已生成微信登录二维码，请用手机微信扫码",
    toastWxVerifyEmpty: "请输入手机微信显示的数字配对码",
    toastWxVerifySent: "已提交配对码",
    toastWxLoggedOut: "已退出微信登录",
    toastQqQrReady: "已生成 QQ 绑定二维码，请用手机 QQ 扫码",
    toastQqManualMissing: "请填写 AppID 和 AppSecret",
    toastQqConfigured: "QQ Bot 凭据已保存并启动连接",
    toastQqLoggedOut: "已解绑 QQ 机器人",
    toastTgTokenMissing: "请填写 Telegram Bot Token",
    toastTgConfigured: "Telegram 机器人已验证并启动监听",
    toastTgLoggedOut: "已解绑 Telegram 机器人",
    toastTextEmpty: "请输入消息内容",
    toastTextSent: (p) => `已通过 ${p} 机器人发送`,
    toastMediaEmpty: "请输入文件路径或 URL",
    toastMediaSent: (p) => `文件已通过 ${p} 机器人发送`,
  },
  "zh-TW": {
    brandTitle: "聊天機器人",
    pageTitle: "聊天機器人 — Antigravity-ChatConnect",
    subtitle: "內建微信、QQ 與 Telegram 機器人控制台（無需開啟桌面用戶端）",
    connecting: "正在連線聊天機器人服務...",
    languageLabel: "介面語言",
    refresh: "重新整理",
    tabOverview: "綁定與狀態",
    tabSend: "發訊息",
    tabInbox: (count) => `訊息紀錄 (${count})`,
    statusExpired: "工作階段過期",
    statusConnected: "已連線",
    statusWaitingVerify: "等待驗證碼",
    statusScanning: "掃碼中",
    statusConfigured: "已設定",
    statusDisconnected: "未連線",
    errorPrefix: "錯誤",
    wxTitle: "微信機器人 (iLink)",
    wxSubtitle: "官方 iLink ClawBot 協定，無需開啟電腦版微信",
    wxBotId: "Bot ID",
    wxBoundUser: "綁定用戶",
    wxContextTokens: (count) => `已快取 context_token: ${count} 個`,
    wxQrAlt: "微信登入 QR Code",
    wxVerifyPlaceholder: "輸入手機微信顯示的數字配對碼",
    wxVerifySubmit: "送出",
    wxBtnRelogin: "重新掃碼綁定",
    wxBtnLogin: "掃碼連線微信",
    wxBtnLogout: "登出",
    qqTitle: "QQ 機器人 (官方開放平台)",
    qqSubtitle: "官方 QQ Bot SDK，支援一鍵掃碼綁定或 AppID 接入",
    qqDefaultTarget: "預設目標",
    qqSandbox: "環境: Sandbox",
    qqQrAlt: "QQ 綁定 QR Code",
    qqBtnRelogin: "重新掃碼綁定",
    qqBtnLogin: "掃碼綁定 QQ 機器人",
    qqBtnLogout: "解除綁定",
    qqManualSummary: "手動填寫 AppID / AppSecret",
    qqAppIdPlaceholder: "QQ Bot AppID",
    qqSecretPlaceholder: "QQ Bot AppSecret",
    qqTargetPlaceholder: "可選：預設目標 openid 或 group:xxx",
    qqSaveBtn: "儲存並連線",
    tgTitle: "Telegram 機器人",
    tgSubtitle: "官方 Bot API 長輪詢，透過 @BotFather 取得 Token 即可直連",
    tgBotLabel: "機器人",
    tgDefaultChat: "預設 chat_id",
    tgApiBaseLabel: "API 位址",
    tgTokenPlaceholder: "Bot Token (來自 @BotFather)",
    tgChatIdPlaceholder: "可選：預設 chat_id（留空則收到首則訊息後自動綁定）",
    tgAdvancedSummary: "進階：自訂 Bot API 位址 / 代理",
    tgApiBasePlaceholder: "https://api.telegram.org",
    tgSaveBtn: "驗證並連線",
    tgReconnectBtn: "更新並重連",
    tgBtnLogout: "解除綁定",
    sendTextTitle: "發送文字訊息",
    sendPlatformLabel: "發送平台",
    platformWeixin: "微信機器人 (iLink)",
    platformQq: "QQ 機器人",
    platformTelegram: "Telegram 機器人",
    quickContactLabel: "快速選擇聯絡人",
    defaultTargetOption: "預設目標 (me)",
    customTargetLabel: "自訂目標 ID / 別名（留空則發給預設綁定帳號）",
    placeholderToWeixin: "例如: me 或 o9cq...@im.wechat",
    placeholderToQq: "例如: me 或 qqbot:c2c:xxx / qqbot:group:xxx",
    placeholderToTelegram: "例如: me 或 123456789 / @channel",
    messageContentLabel: "訊息內容",
    messagePlaceholder: "輸入要透過機器人直接發送的訊息...",
    sendTextBtn: "發送訊息",
    sendMediaTitle: "發送檔案 / 圖片（支援 .md）",
    mediaSourceLabelLocal: "本機檔案路徑",
    mediaSourceLabelLocalOrUrl: "本機檔案路徑或 HTTP(S) URL",
    mediaSourcePlaceholder: "例如: D:\\docs\\report.md 或 ~/Desktop/notes.md",
    mediaKindLabel: "媒體類型",
    mediaKindAuto: "自動辨識（.md/.txt/.pdf 等以檔案發送）",
    mediaKindFile: "檔案附件 (file)",
    mediaKindImage: "圖片 (image)",
    mediaKindVideo: "影片 (video)",
    mediaKindVoice: "語音 (voice)",
    mediaCaptionLabel: "可選附言",
    mediaCaptionPlaceholder: "可選：隨檔案一起發送的說明文字",
    sendMediaBtn: "發送檔案 / 媒體",
    inboxEmpty: "尚無訊息紀錄。綁定後傳訊息給機器人，或於「發訊息」頁測試。",
    dirInbound: "收到",
    dirOutbound: "發出",
    platformShortWeixin: "微信",
    platformShortQq: "QQ",
    platformShortTelegram: "Telegram",
    toastFailed: "操作失敗",
    toastRefreshed: "狀態已重新整理",
    toastLangSaved: "語言已切換為繁體中文",
    toastWxQrReady: "已產生微信登入 QR Code，請使用手機微信掃碼",
    toastWxVerifyEmpty: "請輸入手機微信顯示的數字配對碼",
    toastWxVerifySent: "已送出配對碼",
    toastWxLoggedOut: "已登出微信機器人",
    toastQqQrReady: "已產生 QQ 綁定 QR Code，請使用手機 QQ 掃碼",
    toastQqManualMissing: "請填寫 AppID 與 AppSecret",
    toastQqConfigured: "QQ Bot 憑證已儲存並啟動連線",
    toastQqLoggedOut: "已解除 QQ 機器人綁定",
    toastTgTokenMissing: "請填寫 Telegram Bot Token",
    toastTgConfigured: "Telegram 機器人已驗證並開始監聽",
    toastTgLoggedOut: "已解除 Telegram 機器人綁定",
    toastTextEmpty: "請輸入訊息內容",
    toastTextSent: (p) => `已透過 ${p} 機器人發送`,
    toastMediaEmpty: "請輸入檔案路徑或 URL",
    toastMediaSent: (p) => `檔案已透過 ${p} 機器人發送`,
  },
  en: {
    brandTitle: "Chat Bot",
    pageTitle: "Chat Bot — Antigravity-ChatConnect",
    subtitle: "Built-in WeChat, QQ & Telegram Bot Console (No desktop client required)",
    connecting: "Connecting to Chat Bot service...",
    languageLabel: "Language",
    refresh: "Refresh",
    tabOverview: "Accounts & Status",
    tabSend: "Send",
    tabInbox: (count) => `Inbox (${count})`,
    statusExpired: "Expired",
    statusConnected: "Connected",
    statusWaitingVerify: "Verify Code",
    statusScanning: "Scanning",
    statusConfigured: "Configured",
    statusDisconnected: "Not Connected",
    errorPrefix: "Error",
    wxTitle: "WeChat Bot (iLink)",
    wxSubtitle: "Official iLink ClawBot protocol — no desktop WeChat needed",
    wxBotId: "Bot ID",
    wxBoundUser: "Bound user",
    wxContextTokens: (count) => `Cached context_token: ${count}`,
    wxQrAlt: "WeChat QR Code",
    wxVerifyPlaceholder: "Enter numeric pairing code from mobile WeChat",
    wxVerifySubmit: "Submit",
    wxBtnRelogin: "Re-scan QR",
    wxBtnLogin: "Connect WeChat",
    wxBtnLogout: "Logout",
    qqTitle: "QQ Bot (Open Platform)",
    qqSubtitle: "Official QQ Bot SDK — one-scan QR or AppID/AppSecret",
    qqDefaultTarget: "Default target",
    qqSandbox: "Environment: Sandbox",
    qqQrAlt: "QQ QR Code",
    qqBtnRelogin: "Re-scan QR",
    qqBtnLogin: "Connect QQ Bot",
    qqBtnLogout: "Unbind",
    qqManualSummary: "Enter AppID / AppSecret manually",
    qqAppIdPlaceholder: "QQ Bot AppID",
    qqSecretPlaceholder: "QQ Bot AppSecret",
    qqTargetPlaceholder: "Optional: default openid or group:xxx",
    qqSaveBtn: "Save & Connect",
    tgTitle: "Telegram Bot",
    tgSubtitle: "Official Bot API long-polling via @BotFather token",
    tgBotLabel: "Bot",
    tgDefaultChat: "Default chat_id",
    tgApiBaseLabel: "API base",
    tgTokenPlaceholder: "Bot Token (from @BotFather)",
    tgChatIdPlaceholder: "Optional: default chat_id (auto-bound on first message)",
    tgAdvancedSummary: "Advanced: Custom Bot API URL / proxy",
    tgApiBasePlaceholder: "https://api.telegram.org",
    tgSaveBtn: "Verify & Connect",
    tgReconnectBtn: "Update & Reconnect",
    tgBtnLogout: "Unbind",
    sendTextTitle: "Send Text Message",
    sendPlatformLabel: "Platform",
    platformWeixin: "WeChat Bot (iLink)",
    platformQq: "QQ Bot",
    platformTelegram: "Telegram Bot",
    quickContactLabel: "Quick select contact",
    defaultTargetOption: "Default target (me)",
    customTargetLabel: "Target ID / alias (leave blank for default bound account)",
    placeholderToWeixin: "e.g. me or o9cq...@im.wechat",
    placeholderToQq: "e.g. me or qqbot:c2c:xxx / qqbot:group:xxx",
    placeholderToTelegram: "e.g. me or 123456789 / @channel",
    messageContentLabel: "Message",
    messagePlaceholder: "Type a message to send via the bot...",
    sendTextBtn: "Send Message",
    sendMediaTitle: "Send File / Image (.md supported)",
    mediaSourceLabelLocal: "Local file path",
    mediaSourceLabelLocalOrUrl: "Local file path or HTTP(S) URL",
    mediaSourcePlaceholder: "e.g. D:\\docs\\report.md or ~/Desktop/notes.md",
    mediaKindLabel: "Media type",
    mediaKindAuto: "Auto-detect (.md/.txt/.pdf as file)",
    mediaKindFile: "Document (file)",
    mediaKindImage: "Image (image)",
    mediaKindVideo: "Video (video)",
    mediaKindVoice: "Voice / Audio (voice)",
    mediaCaptionLabel: "Optional caption",
    mediaCaptionPlaceholder: "Optional caption sent with the file",
    sendMediaBtn: "Send File / Media",
    inboxEmpty: "No messages yet. Message your bot or send a test from the Send tab.",
    dirInbound: "In",
    dirOutbound: "Out",
    platformShortWeixin: "WeChat",
    platformShortQq: "QQ",
    platformShortTelegram: "Telegram",
    toastFailed: "Action failed",
    toastRefreshed: "Status refreshed",
    toastLangSaved: "Language switched to English",
    toastWxQrReady: "WeChat QR code ready. Scan with mobile WeChat.",
    toastWxVerifyEmpty: "Enter the numeric pairing code from mobile WeChat.",
    toastWxVerifySent: "Pairing code submitted.",
    toastWxLoggedOut: "Logged out of WeChat Bot.",
    toastQqQrReady: "QQ QR code ready. Scan with mobile QQ.",
    toastQqManualMissing: "Please enter both AppID and AppSecret.",
    toastQqConfigured: "QQ Bot credentials saved and gateway started.",
    toastQqLoggedOut: "QQ Bot unbound.",
    toastTgTokenMissing: "Please enter a Telegram Bot Token.",
    toastTgConfigured: "Telegram Bot verified and polling started.",
    toastTgLoggedOut: "Telegram Bot unbound.",
    toastTextEmpty: "Please enter a message.",
    toastTextSent: (p) => `Sent via ${p} bot`,
    toastMediaEmpty: "Please enter a file path or URL.",
    toastMediaSent: (p) => `File sent via ${p} bot`,
  },
};

export function formatDateTime(ts: number, locale: UiLocale): string {
  try {
    return new Date(ts).toLocaleString(locale, {
      hour12: false,
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return String(ts);
  }
}

export function formatLoginHint(
  locale: UiLocale,
  platform: Platform,
  phase: string,
  fallbackMessage: string,
): string {
  if (locale === "zh-CN") {
    return fallbackMessage;
  }
  if (locale === "zh-TW") {
    if (platform === "weixin") {
      switch (phase) {
        case "pending":
          return "請使用手機微信掃描 QR Code 並確認連線。";
        case "scanned":
          return "已掃碼，請在手機微信上點擊確認。";
        case "need_verifycode":
          return "請輸入手機微信上顯示的數字配對碼。";
        case "expired":
          return "QR Code 已過期，請重新發起掃碼登入。";
        case "connected":
          return "微信機器人連線成功！請先在微信傳一則訊息給機器人。";
        default:
          return fallbackMessage;
      }
    }
    if (platform === "qq") {
      switch (phase) {
        case "pending":
          return "請使用手機 QQ 掃描 QR Code 完成機器人綁定。";
        case "connected":
          return "QQ 機器人綁定成功！";
        default:
          return fallbackMessage;
      }
    }
    return fallbackMessage;
  }
  // English
  if (platform === "weixin") {
    switch (phase) {
      case "pending":
        return "Scan this QR code with mobile WeChat and confirm.";
      case "scanned":
        return "Scanned! Please confirm on mobile WeChat.";
      case "need_verifycode":
        return "Enter the numeric pairing code shown on mobile WeChat.";
      case "expired":
        return "QR code expired. Please start QR login again.";
      case "connected":
        return "WeChat bot connected! Send one message in WeChat first.";
      default:
        return fallbackMessage;
    }
  }
  if (platform === "qq") {
    switch (phase) {
      case "pending":
        return "Scan this QR code with mobile QQ to bind your bot.";
      case "connected":
        return "QQ Bot connected!";
      default:
        return fallbackMessage;
    }
  }
  return fallbackMessage;
}
