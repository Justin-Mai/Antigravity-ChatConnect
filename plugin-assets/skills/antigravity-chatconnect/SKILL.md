---
name: antigravity-chatconnect
description: Built-in WeChat (Tencent iLink ClawBot), QQ Bot, and Telegram Bot messaging plugin (聊天机器人) for Antigravity. Use when the user wants to connect/bind a WeChat, QQ, or Telegram bot via QR code or token/credentials, send text, .md documents, images, or files directly without opening desktop clients, manage contact aliases, or read recent bot inbox messages.
---

# Antigravity-ChatConnect（聊天机器人）

Antigravity-ChatConnect connects Antigravity directly to:
- **WeChat personal bot** via Tencent's official **iLink ClawBot HTTP API** (`https://ilinkai.weixin.qq.com`), matching `@tencent-weixin/openclaw-weixin`.
- **QQ Bot** via Tencent's official **QQ Bot Open Platform SDK** (`@tencent-connect/qqbot-connector` + `@tencent-connect/qqbot-nodejs`), matching `@tencent-connect/openclaw-qqbot` and `dsh-qqbot`.
- **Telegram Bot** via the official **Telegram Bot API** (`https://api.telegram.org`, with optional custom API/proxy base URL) using long-polling and native multipart file upload.

No desktop WeChat/QQ/Telegram window or GUI automation is needed. The interactive console supports **简体中文 / 繁體中文 / English**.

## Workflow

1. **Check status first**: Call `im_status` (or `im_open_dashboard` to open the **聊天机器人** side-pane console).
2. **Connect WeChat (iLink ClawBot)**:
   - Call `im_weixin_login_start` to display the QR code inline and save `qr-weixin.png`.
   - Ask the user to scan with mobile WeChat and confirm.
   - Poll `im_weixin_login_status`. If phase is `need_verifycode`, ask the user for the numeric code shown on mobile WeChat and call `im_weixin_submit_verify_code`.
   - **Important**: After connecting WeChat, ask the user to send one message (e.g. `hi`) to the bot in WeChat so iLink issues a `context_token` for routing replies.
3. **Connect QQ Bot**:
   - **Recommended (QR scan)**: Call `im_qq_login_start`, let the user scan with mobile QQ, then verify via `im_qq_login_status`.
   - **Manual fallback**: Call `im_qq_configure` with `appId`, `appSecret`, optional `sandbox`, and optional `defaultTarget` (`qqbot:c2c:<openid>` or `qqbot:group:<groupOpenid>`).
4. **Connect Telegram Bot**:
   - Ask the user for their Bot Token from `@BotFather` (and optional `defaultChatId` / custom `apiBaseUrl`).
   - Call `im_telegram_configure({ botToken, defaultChatId?, apiBaseUrl? })`.
   - If `defaultChatId` is omitted, ask the user to send one message (e.g. `/start`) to the bot in Telegram; the first sender's `chat_id` is automatically saved as `"me"`.
5. **Send messages & files (including `.md`)**:
   - Text: `im_send_message({ platform: "weixin" | "qq" | "telegram", text: "...", to?: "me" | alias | id })`.
   - Files / `.md` / media: `im_send_media({ platform: "weixin" | "qq" | "telegram", source: "<localPath|url>", mediaKind?: "file"|"image"|"video"|"voice", caption?: "...", to?: "..." })`.
   - When `mediaKind` is omitted, it is auto-detected from the file extension (`.md`, `.txt`, `.pdf`, `.zip`, etc. default to `"file"`).
   - Omitting `to` (or passing `"me"`) sends to the bound account owner.
6. **Contacts & inbox**:
   - List known contacts: `im_list_contacts`.
   - Save a friendly alias (e.g. `"boss"`, `"dev-group"`): `im_save_contact_alias`.
   - Read recent inbound/outbound messages: `im_get_messages`.
