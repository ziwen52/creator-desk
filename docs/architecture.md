# 架构说明

## 进程划分

```
┌──────────────── 主进程 src/main ────────────────┐
│ index.ts  启动、单实例、生命周期                 │
│ window.ts 主窗口（sandbox / contextIsolation）   │
│ tray.ts   托盘（打开 / 退出）                    │
│ ipc.ts    IPC 处理（zod 校验入参）               │
│ updater.ts 自动更新（默认关闭）                  │
│        │ 调用                                    │
│        ▼                                         │
│ src/core  纯 TS 业务逻辑（不依赖 Electron）      │
└──────────────────────────────────────────────────┘
          ▲ ipcRenderer.invoke（白名单）
┌─ preload src/preload ─┐      ┌─ 界面 src/renderer ─┐
│ contextBridge → api   │ ───▶ │ React，window.api   │
└───────────────────────┘      └─────────────────────┘
```

`src/preload/api.ts` 只含类型和通道名常量，三方共用。

## core 模块

| 模块 | 职责 |
| --- | --- |
| clock | 可注入时钟，core 所有时间从这里取 |
| db | 连接、迁移、迁移前备份、settings 表 |
| connection | WhatsApp 连接层；发送函数只给 outbox 用 |
| outbox | 发件箱，唯一的发送出口 |
| messages | 消息记录 |
| safety | 频率与合规检查 |
| flow | 合作流程状态机 |
| creators / templates / review | 达人、话术、复盘 |
| scheduler | 定时任务 |
| ai | AI 辅助 |

模块间只通过 `index.ts` 导出的函数调用，不读写别的模块的表。

## 数据库迁移

- 迁移文件：`src/core/db/migrations/NNN_name.sql`，构建时由 Vite 的 `import.meta.glob(..., { query: '?raw' })` 内联进主进程代码，无需随安装包分发 SQL 文件。
- 已执行的版本记在 `schema_migrations` 表。
- 有待执行迁移且数据库非空时，先 `VACUUM INTO data/backups/before-NNN-<时间>.sqlite`，保留最近 10 份。
- 每个迁移单独一个事务，失败回滚并中止启动。

## 数据目录

| 模式 | userData |
| --- | --- |
| 开发（未打包） | `<项目>/dev-data/` |
| 安装版 | `%APPDATA%/Creator Desk/` |

数据库位于 `<userData>/data/creator-desk.sqlite`。

## 原生模块

better-sqlite3 13 自带 N-API 预编译二进制（ABI 稳定），Node 和 Electron 都能直接加载，因此不需要按 Electron 版本重新编译，也不需要安装 Visual Studio。
测试通过 `scripts/test.mjs` 在 Electron 自带的 Node（`ELECTRON_RUN_AS_NODE=1`）中运行，验证的就是正式运行时加载的同一个二进制。
如果以后引入非 N-API 的原生模块：把 `electron-builder.yml` 的 `npmRebuild` 改成 `true`，安装 VS Build Tools，并运行 `npm run rebuild:native`。

## WhatsApp 连接（M1）

```
主窗口
 ├─ 界面（React）
 └─ WhatsApp 视图 WebContentsView（session: persist:whatsapp，UA = 同内核版本的普通 Chrome）
      ├─ 主世界：WPPConfig → vendor/wppconnect-wa.js → 页面桥（src/main/whatsapp/page-bridge.ts）
      └─ 隔离世界：preload（src/preload/whatsapp.ts）只在 postMessage 和 ipc 之间转发带固定标识的消息
主进程
 ├─ BridgeClient：给页面桥发请求、收事件（zod 校验）
 ├─ RealConnection：实现 core 的 Connection 接口，状态由 deriveStatus 推导
 └─ messaging.ts：装配 RealConnection + messages 的同步（实时入库、补抓）
```

- **连接接口**：`src/core/connection` 定义 `Connection`（status / sendText / sendImage / getMessages / checkNumber / resolvePhone / onIncoming / onOutgoing / onStatus），`FakeConnection` 供测试。发送函数只允许 outbox 调用（`tests/core/boundaries.test.ts` 检查）。
- **messages 不引用 connection**：core 里只有 outbox 能 import connection，所以 messages 声明了自己的只读接口 `MessageFeed`（结构与 Connection 兼容，不含发送函数），由主进程把真实连接传进去。
- **连接状态**：未登录 / 登录中 / 已连接 / 断开 / 被封禁 / 不可用。`TOS_BLOCK`、`SMB_TOS_BLOCK` → 被封禁；启动自检缺少要用的 WPP 函数或事件 → 不可用，界面顶部红色提示。
- **启动自检**：WPP 就绪后页面桥检查 `BRIDGE_REQUIREMENTS`（`src/main/whatsapp/config.ts`）里的函数是否存在、事件是否订阅成功；设置页「连接自检」显示同样的结果和各事件的实际触发次数。
- **消息入库**：`chat.new_message` 对方发来的和自己发出的都会触发。自己发出的先记为「手动」，发件箱拿到发送结果后调用 `recordSent` 改为「应用发送」（两者先后顺序不定，都能正确归类）。用 WhatsApp 消息 ID 去重。
- **LID**：只拿到 LID（`xxx@lid`）时，`chat_id` 存原始标识，`phone` 先为空，用 `WPP.contact.getPnLidEntry` 换算；失败记入 `phone_lookup_attempts`，补抓时再试，消息不丢。
- **补抓**：连接变为「已连接」时和每 30 分钟，对达人表里的号码和已有消息记录的号码各拉取最近 50 条。
- **隐私**：注入前写入 `WPPConfig` 关闭 wa-js 的 Google Analytics 上报和第三方链接预览；发文字时关闭链接预览和自动已读；日志不记录消息内容和号码。

## 达人、话术、发件箱、安全阀（M2）

```
「达人」页 ──发送开场白──▶ outbox.enqueueOpeners（templates 选话术、替换变量）──▶ outbox 表
                                                                               │
主进程 outbox-runner：每 5 秒 tick 一次（每次最多一条）                          ▼
  急停 / 连接 → 核对「发送中」（崩溃恢复）→ 等人工确认 → 过期取消（72 小时）
  → 下一条到时间的任务 → 实时检查（对方回复过、黑名单、人工接管、历史数据）
  → safety.checkSend（急停、时间段、随机间隔、每日上限 / 预热 / 减半、每人上限）
  → 开场白先 checkNumber → connection.sendText / sendImage → messages.recordSent → safety.recordSend
```

- **表的归属**：`creators` 归 creators；`templates`、`brands` 归 templates；`outbox` 归 outbox；`safety_log` 归 safety；安全阀设置和状态存在 settings 表（`safety.config`、`safety.state`），通过 db 的 `getSetting` / `setSetting` 读写。
- **不重复发**：任务编号唯一；发之前先把状态写成「发送中」；任何「可能已经发出」（崩溃、`POSSIBLY_SENT`）都先用 `getMessages` 读聊天记录核对（`matchSentParts` 按顺序对文字 / 图片），对上了才算已发，没对上才重新排队。`parts_sent` 记录多部分任务发到哪一部分。
- **人工确认模式**：发送器把任务标成「发送中」并调用主进程的 `presentManual`（页面桥 `openChat` 打开对话，`webContents.insertText` 填内容，同时复制到剪贴板），之后不再发下一条；收到这个号码自己发出的消息事件（或界面点「我已发送」）就记为已发。
- **连接不正常**：发送器暂停，任务保持待发；被封禁时自动急停（托盘菜单和「发件箱」页可恢复）。
- **「每天」**：按本地时间的自然日计算（`startOfLocalDay`）。
- **发送设置**：安全阀参数存在 `safety.config`（safety 模块），发送模式默认值和过期时限存在 `outbox.settings`、默认称呼存在 `templates.defaultName`（outbox 模块）。都是每次用时重新读取，所以保存后立即生效。校验在 core（`safetyConfigProblems` / `outboxSettingsProblems`，不合理抛 `SettingsInvalidError`）；随机间隔最小值下限正式模式 30 秒、开发模式 5 秒，由主进程按 `app.isPackaged` 传入。每次修改写进 `settings_log`（db 模块）。
- **图片**：话术 / 品牌图片按内容哈希存在 `<userData>/data/images/`，数据库只存文件名，读写都校验文件名。
- **导入**：Excel 用 SheetJS（官方 CDN 的 0.20.3，不用 npm 上过时的 `xlsx`），.docx 用 mammoth，都在主进程本地解析；收件地址列不导入。
