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

## 流程引擎（M3）

```
messages 同步 ──onStored（新消息入库）──▶ flow.handleIncoming ──┐
outbox 发送器 ──onSent（任务发出）──────▶ flow.handleSent        ├─▶ changeStage（写 flow_log、取消待发跟进）
主进程 flow-runner：每 10 分钟 ─────────▶ flow.tick ─▶ planFor ─┘        │
界面（达人详情 / 对话页）──IPC flow:action──▶ 清单与其他操作 ───────────┘
                                         planFor 到时间 ─▶ outbox.enqueue（固定编号）或 flow_alerts（只提醒我）
```

- **表的归属**：`flow_log`（变化记录）、`flow_rules`（流程规则）、`flow_alerts`（给我的通知）、`flow_ignored`（忽略名单）归 flow；资料清单、意向、骗子、纳入时间等是 `creators` 的列，flow 通过 creators 的 `updateCreators` / `insertCreator` 修改；流程设置存在 settings 表的 `flow.settings`。
- **阶段的含义**（`src/core/flow/stages.ts`）：合作准备中 = 一个阶段 + 一张清单（`PREP_STAGE`）；人工阶段 = 产品讲解 / 待下单（不生成给达人的任务）；结束 = 已完成 / 明确拒绝 / 不符合要求。规则校验保证人工阶段只能「只提醒我」。
- **合作清单**（`checklist.ts`，迁移 `007` 的 creators 列）：亚马逊主页 + TK 账号、合作政策、验证视频、报名填表，顺序不限。`markArrived`（「已收到」，M3.1 由我点，M4 由 AI 调用、来源记 AI）只能从未收到 / 未填改成待审核 / 待核对；`approveItem` / `rejectItem` / `skipItem` / `setPolicy` / `enterExplain` 只由界面按钮调用。打回不留单独的状态：回到未收到 / 未填，原因写在备注（「打回：…」）。每次操作写一条 `checklist` 记录（可撤销）。四项都处理完（通过 / 跳过 / 已定）只发「可以进入产品讲解」通知（`ready`）；`enterExplain` 在有未处理项时要求界面先确认（`confirmed`），否则抛出列出未处理项的错误。
- **合作准备中的规则**：「阶段停留」话术用途可以留空 = 按缺项选话术（缺资料 → ask_info，缺视频 → ask_video，缺填表 → form_link，挑第一个有可用话术的），没有缺项就不发（「为什么」面板显示原因）；发件箱任务的 `meta.missing` 记下缺哪些。「清单项待审核」（`review_due`）只能用于合作准备中、只能「只提醒我」，每个待审核项单独计时（从这一项的更新时间算）。引擎每次检查执行所有到时间、没被拦住的步骤，所以发提醒被拦住不影响审核提醒。
- **软件不理解消息内容**（`inbound.ts`）：只对「来了消息、时间到了、我点了按钮」做反应。来了消息只做两件事：取消还没发的跟进；已建联 → 已回复。清单的「已收到」、已收货、视频已发布、明确拒绝都是详情页按钮（`checklist.ts` / `gates.ts`，可撤销）；亚马逊主页、TK 账号由我手填。理解消息内容留给 M4 的 AI。意向由我手动填（M4 的 AI 调用同一个 `setIntent`，来源记为 AI）。
- **下一步怎么算**（`plan.ts`，无副作用，「为什么」面板和纳入预览共用）：同一阶段、同一触发条件的规则按「第几次」排成一串。本次进入阶段之后已发出（或已提醒）的算做过；待发 / 发送中 = 等发件箱；同一编号已取消 / 失败 = 跳过。第 1 次从进入阶段（或纳入流程）算，之后从上一次发出时算；人工接管结束、「阶段停留」里达人的最后一条回复会重新计时。编号末尾带起算时刻（36 进制），所以重新计时、再次进入同一阶段都不会和旧任务撞编号，而同一状态下重复计算编号不变、不会重复加任务。
- **黑名单只放骗子**：只有「标记为骗子」写 `blacklisted`；编辑资料 / 批量修改的入参（`editablePatchSchema`）不接受黑名单字段。明确拒绝、不符合要求靠阶段拦住：发件箱发送前实时检查（`NEVER_SEND_STAGES`），开场白候选名单也排除。
- **号码待解析**（`resolve.ts`，`creators.phone_pending`）：主动联系、只拿到 LID 的号码先用 LID 对话标识当 `phone` 建档；消息同步换算出手机号时调用 `onPhoneResolved`，没有同号记录就改成手机号，有就把变化记录、通知、发件箱任务移过去后删掉 LID 那条（目标为空的资料字段从 LID 那条补上；已建联的转为已回复）。目标那条清单项还没动过（未收到 / 未填）时用 LID 那条的状态。号码待解析期间不发消息（「为什么」面板显示原因）。
- **不会自动发送的原因**：骗子、黑名单、历史数据、流程已结束、号码待解析、清单没有缺项、人工讲解阶段、人工接管中、安全阀急停、轮次用完、没有可用话术（同一达人不重复收到同一条话术）。
- **人工接管**：自己发出的消息入库 20 秒后再看它的来源，仍是「手动」（不是发件箱发的）才算我手动发的，避免发件箱的发送结果晚到被误判。
- **撤销**：自动推进的记录里存着要恢复的字段原值（`undo` 列），撤销时恢复、取消因此生成的待发任务并写一条「撤销」记录；阶段已经又变过的不能撤销。
- **主动联系建档**：阶段为已回复，来源「主动联系」只用于统计和筛选，之后和表里的号码走同一套规则；只在实时消息里建档（补抓只覆盖已知号码）；补抓到的、早于进入当前阶段的旧消息不再触发推进。
