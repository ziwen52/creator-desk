# 更新日志

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本。

## [未发布]

### 修复
- 发布流程：electron-builder 同时上传多个文件时会建出两个同名 Release（安装包和 `.blockmap` 分开）。现在 CI 先建草稿 Release，electron-builder 只往里上传，检查只有一个 Release 且安装包、`.blockmap`、`latest.yml` 齐全后再正式发布；并检查标签与 `package.json` 版本一致。已手动把 v0.1.0、v0.2.0 的重复 Release 合并为一个。

## [0.2.0] - 2026-12-09 — M1 连接 WhatsApp + 消息中心

### 新增
- **连接层接口**（`src/core/connection`）：`Connection`（status、sendText、sendImage、getMessages、checkNumber、resolvePhone、onIncoming、onOutgoing、onStatus）；连接状态：未登录 / 登录中 / 已连接 / 断开 / 被封禁 / 不可用。
- **FakeConnection 模拟器**：模拟达人回复、已读不回、号码无效、连接断开、被封禁、只有 LID、手动发送、离线期间的消息。
- **真实连接**（`src/main/whatsapp`）：「WhatsApp」页用 WebContentsView 加载 WhatsApp Web（会话 `persist:whatsapp`，重启不用重新扫码；UA 为同内核版本的普通 Chrome）；注入 wa-js 4.8.6（启动时校验 SHA-256）和页面桥；视图 preload 只转发带固定标识的 postMessage；`TOS_BLOCK` / `SMB_TOS_BLOCK` → 被封禁。
- **号码检查** `checkNumber(phone)`：用 `WPP.contact.queryExists` 判断号码是否注册 WhatsApp。
- **启动自检**：每次 WPP 就绪后检查要用的函数和事件，缺任何一个连接状态即为「不可用」，界面顶部红色提示；左侧导航底部常驻连接状态。
- **设置 → 连接自检**：显示连接状态、页面、登录、WPP、连接模式、缺少项、各事件实测触发次数（含自己发出的条数）、wa-js 哈希、统计上报是否关闭。
- **消息中心**：迁移 `002` 建 `creators`、`messages` 表；收到的和发出的消息实时入库，WhatsApp 消息 ID 去重；来源分「达人 / 应用发送 / 手动」；启动连上后和每 30 分钟补抓最近 50 条。
- **LID**：messages 同时存 `chat_id`（原始标识）和 `phone`；只有 LID 时用 `WPP.contact.getPnLidEntry` 换算手机号，失败记下次数、以后补算，不丢消息。
- **「对话」页**：左边联系人列表，右边只读聊天记录，标明每条消息的来源和获取方式；「立即补抓」按钮。
- `THIRD_PARTY_NOTICES.md`；`docs/architecture.md` 增加 M1 连接说明。
- 测试：连接状态推导、号码、FakeConnection、入库 / 去重 / 手动标记 / 应用发送归类 / LID / 补抓、页面桥（按注入时的源码运行）、发送函数只能由 outbox 调用。

### 变更
- 注入 wa-js 前写入 `WPPConfig`，关闭其默认开启的 Google Analytics 统计上报和第三方链接预览（可行性验证原型没有关闭）。
- `check:secrets`：只有在 `vendor/README.md` 登记了版本和 SHA-256、且内容哈希一致的 vendor 文件，才跳过「连续数字」检查；密钥和 5MB 检查照常，未登记或被改过的文件照常检查。
- 迁移测试里的临时迁移编号从 002 改为 900，避免和正式迁移冲突。

### 修复
- WhatsApp 新开对话时自动插入的系统提示（`e2e_notification`、`notification_template` 等）也会触发 `chat.new_message`，之前被当成达人消息入库；现在页面桥不转发、消息中心不入库，连接自检里单独显示系统提示条数。
- `npm run dev` 界面空白（`ERR_CONNECTION_REFUSED`）：开发服务器固定监听 `127.0.0.1:5173`。

## [0.1.0] - 2026-12-09 — M0 工程骨架

### 新增
- Electron + TypeScript（strict）+ electron-vite + React 工程骨架。
- 主窗口：左侧导航（达人、对话、发件箱、话术、复盘、设置），除设置页外暂为空页面；设置页显示版本、运行模式、数据目录和数据库版本。
- 关闭窗口缩到系统托盘；托盘菜单「打开」「退出」；单实例运行。
- SQLite（better-sqlite3）：数据库放在 userData 下；带编号的迁移文件（`001_init.sql` 建 `settings` 表），启动时自动执行未运行的迁移，执行前用 `VACUUM INTO` 备份（保留最近 10 份）。
- preload 通过 contextBridge 暴露有类型定义的 `api`；窗口开启 contextIsolation、sandbox，关闭 nodeIntegration；IPC 入参用 zod 校验。
- core 可注入时钟（`systemClock` / `createManualClock`）及 11 个空业务模块。
- 测试（Vitest，在 Electron 的 Node 运行时中执行）：迁移、时钟、core 架构约束；`createTestDir()` 统一管理 `test-output/` 临时目录。
- 生成物分目录存放：`out/`、`release/`、`test-output/`、`dev-data/`（开发模式数据目录）。
- npm 脚本：`clean`、`clean:test`、`clean:dev`（需输入 yes）、`clean:all`（显示释放空间）、`disk`、`check:src`、`check:secrets`。
- electron-builder（NSIS 安装包）与 electron-updater（GitHub Releases，默认关闭）。
- GitHub Actions：push / PR 跑敏感信息检查、源码目录检查、类型检查和测试；推送 `v*` 标签打包并发布 Release。
- CLAUDE.md 项目规则、README、设计说明。
