# Antigravity-ChatConnect（聊天机器人）

[![CI](https://img.shields.io/badge/CI-typecheck%20%7C%20build%20%7C%20test-brightgreen)](#开发与测试)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**Antigravity-ChatConnect**（插件显示名：**聊天机器人**）is a native **Google Antigravity** plugin that connects directly to **WeChat personal bot (Tencent iLink ClawBot protocol)**, **QQ Bot (official Tencent QQ Bot Open Platform SDK)**, and **Telegram Bot (official Bot API)**. Send and receive text, images, `.md` documents, and files straight from Antigravity — **no desktop client or GUI automation required**.

内置于 Antigravity 的 **微信、QQ 与 Telegram 官方机器人插件**，零桌面客户端依赖，支持内嵌多语言可视化控制台（**简体中文 / 繁體中文 / English**）、扫码绑定 / Token 直连、直接发送消息与 `.md`/图片/文件附件，并提供配套 CLI。

---

## 核心特性

- **原生 Antigravity 插件**：完整打包 `plugin.json` + MCP Server + **内嵌 MCP App 可视化控制台** + Skill + Rules；插件显示名已汉化为 **聊天机器人**。
- **多语言控制台**：右上角内置语言下拉框，支持 **简体中文 (`zh-CN`)**、**繁體中文 (`zh-TW`)**、**English (`en`)** 即时切换并持久化保存至 `settings.json`。
- **官方合规三通道合一**：
  - **微信个人机器人 (iLink ClawBot)**：基于 `https://ilinkai.weixin.qq.com`，支持扫码登录（含 IDC 重定向、数字配对码与自动刷新）、HTTP 长轮询（自动遵循服务端 `longpolling_timeout_ms`）、`context_token` 路由、`uint64` 无损 ID 解析、**AES-128-ECB 加密上传 CDN 发送图片 / 视频 / `.md` 等文件**。
  - **QQ 机器人 (官方开放平台)**：基于 `@tencent-connect/qqbot-connector` 一键扫码绑定 + `@tencent-connect/qqbot-nodejs` WebSocket Gateway & REST API，也支持手动填入 `AppID / AppSecret` 与沙箱模式，内置 5 分钟 / 4 次被动回复限额管控。
  - **Telegram 机器人 (官方 Bot API)**：零额外依赖（原生 Node 20+ `fetch` / `FormData` / `Blob`），填入 `@BotFather` Token 即可验证并开启长轮询；支持自定义 API 地址/反向代理；收到首条消息后自动绑定默认 `chat_id`（`me`）；支持发送文本、图片、视频、语音与 `.md` 等文档。
- **智能文件类型识别**：调用 `im_send_media` 或 CLI `send-file` 时自动根据扩展名推断类型（`.md`/`.txt`/`.pdf`/`.zip` → `file`、图片 → `image`、视频 → `video`、音频 → `voice`）。
- **联系人别名与本地隐私保护**：支持为联系人/群聊设置别名（如 `me`、`dev-group`）；敏感凭据（`weixin.json`、`qq.json`、`telegram.json`）采用原子写入并以 `0o600` 权限落盘，数据仅保存在本地。

## 架构与协议参考

| 平台 | 参考开源实现 | 核心协议 / SDK |
| --- | --- | --- |
| **微信个人机器人** | `Tencent/openclaw-weixin` (`@tencent-weixin/openclaw-weixin`) / `xmanrui/dsh-weixin` | 腾讯 iLink Bot HTTP API + AES-128-ECB CDN 上传 |
| **QQ 机器人** | `tencent-connect/openclaw-qqbot` / `tencent-connect/dsh-qqbot` | `@tencent-connect/qqbot-connector` + `@tencent-connect/qqbot-nodejs` |
| **Telegram 机器人** | Telegram Official Bot API | HTTP Long Polling (`getUpdates`) + Multipart `FormData` 上传 |

## 安装到 Antigravity

```bash
git clone https://github.com/<your-username>/Antigravity-ChatConnect.git
cd Antigravity-ChatConnect
npm install
npm run build
npm run install-plugin
```

插件将被安装到 `~/.gemini/config/plugins/Antigravity-ChatConnect`（Windows 为 `%USERPROFILE%\.gemini\config\plugins\Antigravity-ChatConnect`）。重启或刷新 Antigravity 后即可在聊天或侧边栏使用 **聊天机器人** 控制台。

## 快速开始

1. 在 Antigravity 聊天中说：**“打开聊天机器人控制台”**。
2. 按需绑定通道（右上角可切换 `简体中文` / `繁體中文` / `English`）：
   - **微信**：点击「扫码连接微信」→ 扫码确认 → 在手机微信先给机器人发一条消息（如 `hi`）激活 `context_token`。
   - **QQ**：点击「扫码绑定 QQ 机器人」，或展开手动填写 `AppID / AppSecret`。
   - **Telegram**：填入 `@BotFather` 获取的 Bot Token 并点击「验证并连接」→ 若未填 `chat_id`，在 Telegram 给机器人发一条消息（如 `/start`）即可自动绑定为 `me`。
3. 直接让 Antigravity 发送消息或文件：
   - *“通过微信机器人发消息告诉我：构建完成了”*
   - *“用 Telegram 机器人把 `README.md` 作为文件发给我”*
   - *“通过 QQ 机器人给 `me` 发一条测试消息”*

## MCP 工具列表

| 工具 | 说明 |
| --- | --- |
| `im_open_dashboard` | 打开 **聊天机器人** 交互式控制台（支持侧边栏与全局入口、三语切换） |
| `im_status` | 查看微信、QQ 与 Telegram 机器人连接状态、绑定账号与消息统计 |
| `im_weixin_login_start` / `im_weixin_login_status` / `im_weixin_submit_verify_code` / `im_weixin_logout` | 微信 iLink 扫码登录、状态查询、配对码提交与退出 |
| `im_qq_login_start` / `im_qq_login_status` / `im_qq_configure` / `im_qq_logout` | QQ 机器人扫码绑定、状态查询、手动配置 `AppID/AppSecret` 与解绑 |
| `im_telegram_configure` / `im_telegram_logout` | Telegram Bot Token 验证连接（支持自定义 API 地址）与解绑 |
| `im_send_message` | 发送文本消息（微信 / QQ / Telegram，默认发送给 `me`） |
| `im_send_media` | 发送文件 / `.md` / 图片 / 视频 / 语音（自动按扩展名推断类型） |
| `im_list_contacts` / `im_save_contact_alias` | 查看联系人与管理别名 |
| `im_get_messages` | 查询本地缓存的收发消息记录（最多 200 条） |

## CLI 用法

```bash
node dist/cli.cjs status
node dist/cli.cjs login weixin          # 支持交互输入数字配对码
node dist/cli.cjs login qq
node dist/cli.cjs config qq <appId> <appSecret> --to qqbot:c2c:<openid>
node dist/cli.cjs config telegram <botToken> --to <chatId> [--api-base <url>]
node dist/cli.cjs send weixin "你好，来自 Antigravity-ChatConnect"
node dist/cli.cjs send qq "你好，来自 Antigravity-ChatConnect"
node dist/cli.cjs send telegram "你好，来自 Antigravity-ChatConnect"
node dist/cli.cjs send-file weixin ./report.md --caption "最新报告"
node dist/cli.cjs send-file qq ./report.md --caption "最新报告"
node dist/cli.cjs send-file telegram ./report.md --caption "最新报告"
node dist/cli.cjs inbox --limit 20
```

## 开发与测试

```bash
npm run typecheck   # TypeScript 严格类型检查
npm run build       # 构建 dist/mcp-server.cjs、dist/cli.cjs、dist/ui/app.html
npm test            # 运行 Vitest 单元与 stdio E2E 测试
```

## 安全说明

- 所有机器人凭据（`botToken`、`appSecret`）与消息记录均保存在本机 `--data-dir`（默认为 `~/.antigravity-chatconnect` 或 Antigravity 的 `PLUGIN_DATA` 目录），写入时使用 `0o600` 权限且不会上传到任何第三方服务器。
- 请勿将 `weixin.json`、`qq.json`、`telegram.json`、`qr-*.png` 或任何真实 Token 提交到代码仓库。

## License

[MIT](LICENSE)
