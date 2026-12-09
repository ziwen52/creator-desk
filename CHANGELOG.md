# 更新日志

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本。

## [未发布] — M1 连接可行性验证（分支 `m1-connection`）

### 新增
- 左侧导航新增「WhatsApp」页：主进程用 `WebContentsView` 加载 WhatsApp Web，会话分区 `persist:whatsapp`，User-Agent 为与当前 Electron 内核同主版本的普通 Windows Chrome（不含 Electron 字样）；只允许停留在 web.whatsapp.com，其他链接交给系统浏览器；权限请求一律拒绝。
- 引入 `vendor/wppconnect-wa.js`（`@wppconnect/wa-js` 4.8.6，SHA-256 记录在 `vendor/README.md`）；页面加载完成后校验哈希并注入主世界，轮询等待 `WPP.isReady`。
- 设置页新增「连接自检」：显示页面加载状态、是否已登录、WPP 是否就绪、`WPP.chat` / `WPP.contact` 可用函数清单，并给出可复制的完整 JSON。
- 退出前刷新 WhatsApp 会话存储，保证登录状态落盘。
- 测试：User-Agent 生成、vendor 文件哈希与版本校验。

### 变更
- `check:secrets`：只有在 `vendor/README.md` 登记了版本和 SHA-256、且内容哈希一致的 vendor 文件，才跳过「连续数字」检查；密钥和 5MB 检查照常，未登记或被改过的文件照常检查。

### 修复
- `npm run dev` 界面空白（`ERR_CONNECTION_REFUSED`）：开发服务器固定监听 `127.0.0.1:5173`，不再因 localhost 解析成 IPv6 / IPv4 不一致而连不上。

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
