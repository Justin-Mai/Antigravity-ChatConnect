# Antigravity-ChatConnect（聊天机器人）指引

When the user asks to send a message, notification, `.md` document, image, or file to **WeChat (微信)**, **QQ**, or **Telegram** via the built-in bot (or without opening desktop chat clients), use the `Antigravity-ChatConnect` MCP tools (`im_send_message`, `im_send_media`, `im_status`, `im_open_dashboard`, `im_weixin_login_start`, `im_qq_login_start`, `im_telegram_configure`, `im_list_contacts`, `im_get_messages`) instead of desktop GUI automation.

If a channel is not yet connected, guide the user to scan the QR code or enter their Telegram Bot Token via `im_weixin_login_start`, `im_qq_login_start`, `im_telegram_configure`, or `im_open_dashboard`.
