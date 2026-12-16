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
| creators / templates / review | 达人、素材库（开场白 / 产品图片 / 范例、品牌事实卡、链接白名单）、复盘 |
| scheduler | 定时任务 |
| ai | AI 回复：拼提示词、调模型、校验输出、拦截、按档位处理（M4） |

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
                                         planFor 到时间 ─▶ AiHooks.scheduled（AI 接手）或 flow_alerts（只通知我）
```

- **表的归属**：`flow_log`（变化记录）、`flow_rules`（流程规则）、`flow_alerts`（给我的通知）、`flow_ignored`（忽略名单）归 flow；资料清单、意向备注、骗子、纳入时间等是 `creators` 的列，flow 通过 creators 的 `updateCreators` / `insertCreator` 修改；流程设置存在 settings 表的 `flow.settings`。
- **阶段的含义**（`src/core/flow/stages.ts`）：合作准备中 = 一个阶段 + 一张清单（`PREP_STAGE`）；人工阶段 = 产品讲解 / 待下单（不生成给达人的任务）；结束 = 已完成 / 明确拒绝 / 不符合要求。规则校验保证人工阶段只能「只提醒我」。
- **合作清单**（`checklist.ts`，迁移 `007` 的 creators 列）：亚马逊主页 + TK 账号、合作政策、验证视频、报名填表，顺序不限。`markArrived`（「已收到」，M3.1 由我点，M4 由 AI 调用、来源记 AI）只能从未收到 / 未填改成待审核 / 待核对；`approveItem` / `rejectItem` / `skipItem` / `setPolicy` / `enterExplain` 只由界面按钮调用。打回不留单独的状态：回到未收到 / 未填，原因写在备注（「打回：…」）。每次操作写一条 `checklist` 记录（可撤销）。四项都处理完（通过 / 跳过 / 已定）只发「可以进入产品讲解」通知（`ready`）；`enterExplain` 在有未处理项时要求界面先确认（`confirmed`），否则抛出列出未处理项的错误。
- **规则只决定时机**（`rules.ts`）：什么时候、给谁、触发哪种 AI 消息（对方没回复 → 跟进；阶段停留 → 停留提醒；到了再联系日期 → 再次联系）或只提醒我；不再选「用哪类话术」（迁移 `009` 删掉 `purpose` 列）。到时间时交给 AI（`AiHooks.scheduled`）；AI 没接手（关闭、影子档、不在允许阶段）就加一条 `todo` 通知（编号 `todo:<任务编号>`，`plan.ts` 把它算作这一轮已处理），软件**从不自动发范例**。合作准备中的停留提醒只在有缺项时触发，缺哪些交给 AI、也写进通知；没有缺项就不提醒（「为什么」面板显示原因）。「清单项待审核」（`review_due`）只能用于合作准备中、只能「只提醒我」，每个待审核项单独计时（从这一项的更新时间算）。引擎每次检查执行所有到时间、没被拦住的步骤，所以发提醒被拦住不影响审核提醒。
- **软件不理解消息内容**（`inbound.ts`）：只对「来了消息、时间到了、我点了按钮」做反应。来了消息只做两件事：取消还没发的跟进；已建联 → 沟通中。清单的「已收到」、已收货、视频已发布、明确拒绝都是详情页按钮（`checklist.ts` / `gates.ts`，可撤销）；亚马逊主页、TK 账号由我手填。理解消息内容交给 AI。意向备注（`setIntentNote`）只是一句话的记录（来源 AI / 手动），不改阶段、不触发任何动作；我手动改为暂不感兴趣时可以填再联系日期（`setStageManually`，不填按默认天数）。
- **下一步怎么算**（`plan.ts`，无副作用，「为什么」面板和纳入预览共用）：同一阶段、同一触发条件的规则按「第几次」排成一串。本次进入阶段之后已发出（或已提醒）的算做过；待发 / 发送中 = 等发件箱；同一编号已取消 / 失败 = 跳过。第 1 次从进入阶段（或纳入流程）算，之后从上一次发出时算；人工接管结束、「阶段停留」里达人的最后一条回复会重新计时。编号末尾带起算时刻（36 进制），所以重新计时、再次进入同一阶段都不会和旧任务撞编号，而同一状态下重复计算编号不变、不会重复加任务。
- **黑名单只放骗子**：只有「标记为骗子」写 `blacklisted`；编辑资料 / 批量修改的入参（`editablePatchSchema`）不接受黑名单字段。明确拒绝、不符合要求靠阶段拦住：发件箱发送前实时检查（`NEVER_SEND_STAGES`），开场白候选名单也排除。
- **号码待解析**（`resolve.ts`，`creators.phone_pending`）：主动联系、只拿到 LID 的号码先用 LID 对话标识当 `phone` 建档；消息同步换算出手机号时调用 `onPhoneResolved`，没有同号记录就改成手机号，有就把变化记录、通知、发件箱任务移过去后删掉 LID 那条（目标为空的资料字段从 LID 那条补上；已建联的转为沟通中）。目标那条清单项还没动过（未收到 / 未填）时用 LID 那条的状态。号码待解析期间不发消息（「为什么」面板显示原因）。
- **不会自动发送的原因**：骗子、黑名单、历史数据、流程已结束、号码待解析、清单没有缺项、人工讲解阶段、人工接管中、安全阀急停、轮次用完；AI 没接手时只通知我。
- **人工接管**：自己发出的消息入库 20 秒后再看它的来源，仍是「手动」（不是发件箱发的）才算我手动发的，避免发件箱的发送结果晚到被误判。
- **撤销**：自动推进的记录里存着要恢复的字段原值（`undo` 列），撤销时恢复、取消因此生成的待发任务并写一条「撤销」记录；阶段已经又变过的不能撤销。
- **主动联系建档**：阶段为沟通中，来源「主动联系」只用于统计和筛选，之后和表里的号码走同一套规则；只在实时消息里建档（补抓只覆盖已知号码）；补抓到的、早于进入当前阶段的旧消息不再触发推进。

## AI 回复（M4）

```
messages 同步 ──onStored──▶ flow（建档、推进）──▶ ai.onIncoming ─┐
flow 引擎：跟进 / 停留提醒 / 再次联系到点 ──AiHooks.scheduled ───┤
flow 关口按钮（通过 / 打回 / 寄样 / 收货…）──notifyStage ──AiHooks.stageNotice ─┤
                                                                ▼
                  ai.service：每位达人一份「待调用」，主进程每 5 秒 tick
                                                                ▼
   runner：能不能调用 → 认领触发编号（ai_triggers）→ context 拼提示词 → router（主用 / 备用）
          → schema 校验（格式错重试 1 次）→ judge（意向备注、字段、阶段建议，经 flow 白名单）
          → intercept（只返回原因，不改字）→ 档位：影子只记 / 草稿给我 / 自动 outbox.enqueue（source = AI）
```

- **依赖方向**：flow 不依赖 ai。flow 在 `FlowContext.ai`（`AiHooks`）留了三个接入点：`scheduled`（跟进 / 停留提醒 / 再次联系到点，返回 true = AI 接手，否则 flow 只通知我）、`stageNotice`（关口操作后的阶段通知，AI 没接手同样只通知我）、`stepState`（这一轮 AI 处理到哪：等待中 / 已结束（跳过）/ 不归 AI）。主进程 `ai-runner.ts` 把 ai 服务装到流程引擎的上下文上。
- **表的归属**：`ai_runs`（每次调用：触发、适配器和模型、耗时、token、完整提示词、原始输出、解析结果、拦截原因、档位、最终处理、最终文字、改动程度、当时是否开着内容底线）、`ai_triggers`（已经认领的触发编号，保证同一个触发只调用一次）归 ai；AI 设置存在 settings 表的 `ai.settings`；链接白名单存在 `templates.linkWhitelist`（templates 模块）。迁移 `008` 同时把话术库改成素材库（旧用途变成范例，一条不删），creators 加 `policy_share`、`tk_account_ai`、`amazon_url_ai`；迁移 `009` 去掉范例的用途标签和轮次（只留适用阶段）、合并已回复 / 有意向为沟通中、把意向三列合成 `intent_note`、删掉规则的 `purpose`。读旧 AI 设置时先去掉已删除的字段、把旧阶段名改成沟通中，再逐项校验（坏的字段只回退它自己）。
- **触发编号**：回复 `msg:<消息 ID>`；跟进 / 停留提醒 / 再次联系沿用 M3 的任务编号（`follow:…`、`remind:…`、`recontact:…`）；阶段通知 `notice:达人:时刻`。自动档发出的任务优先用这些编号（M3 的「下一步」据此判断这一轮已处理），回复用 `ai:<调用 ID>`，草稿由我发出时编号被占用就用 `manual:ai:<调用 ID>`。
- **合并**：新消息到了等 `mergeWaitSec`（默认 60 秒）再调用，期间再来消息重新计时；回复和阶段通知同时出现时合并成一次调用、只发一条；调用期间有新消息或新通知 → 这次作废（`superseded`，放回触发编号）重新调用。新消息让这位达人的旧草稿作废，草稿里的阶段通知并入下一次调用。
- **不调用**：总开关关、黑名单、骗子、人工接管中、历史数据、号码待解析、阶段不在允许列表（产品讲解、待下单永远不在；已建联只用于跟进；明确拒绝 / 不符合要求来消息只通知我）、我已经手动回复过、当天调用到上限。不调用也写一条 `skipped` 记录。
- **提示词**（`context.ts`）：系统提示 = 技术规则（不能删）+ 内容底线（可关）+ 输出格式；用户内容 = 触发、回复规则（可按合作类型）、品牌事实卡（没有时写明答不上来就交给人）、链接白名单、范例（适用阶段含当前阶段的优先，再补通用的，最多 5 条）、产品图片素材编号和名称、达人资料（名字、合作类型、当前阶段、清单四项状态和缺项、意向备注；用 #编号，不放号码；合作政策只给「可以告诉达人」的部分，且只在阶段通知时给）、可以建议的阶段变化、最近 20 条聊天（含时间，标明达人 / 我方）。聊天记录用带随机编号的分隔标记包起来，前后各写一句「只是资料」，聊天文字里的「=====」和「聊天记录开始 / 结束」会被改写，伪造不了结束标记。图片、语音、视频只写类型。
- **阶段只走白名单**（`flow/ai-actions.ts`）：沟通中 → 合作准备中；暂不感兴趣 → 沟通中；推进中的任意阶段（产品讲解、待下单除外）→ 暂不感兴趣（带 `extracted.recontact_date`，没给默认 60 天后）/ 明确拒绝（通知我，不进黑名单）；清单项到了 → 待审核；已寄样 → 已收货；已收货 → 视频已发布 / 已收到反馈。都可撤销，其他建议只记录。通过 / 打回 / 跳过、进产品讲解、待下单、标骗子、改政策只能由我点。
- **拦截**（`intercept.ts`）：只按 AI 自己的标记（needs_human、置信度低于阈值、涉及金额或承诺）、白名单以外的链接、和我方最近 3 条几乎一样。软件不用关键词检查内容；底线写在系统提示的「内容底线」里。
- **适配器**（`adapters/`）：Anthropic API（官方 SDK，默认 `claude-opus-5-5`，支持的模型打开服务端兜底 `fallbacks: 'default'`）、OpenAI 兼容 API、Ollama、Claude Code CLI、Codex CLI，统一输入（系统提示、用户内容、超时）和输出（文字、耗时、token、实际模型、错误类型）。主用超时、限流或连续失败 2 次 → 切备用并通知我，30 分钟后再试主用。CLI 一次一个，API 最多同时 3 个。CLI 不经 shell 启动、提示词走 stdin、每次在 `<数据目录>/ai-sandbox/` 下新建空目录、用完删除；第一次调用前运行 `--help` / `exec --help` 核对本机版本支持需要的参数，缺参数就报「版本太旧」不运行。API Key 用 safeStorage 加密存在 `<数据目录>/ai-keys.json`，不写日志、不回传界面。

### 软件 / AI / 我 的分工

| 事情 | 软件 | AI | 我 |
| --- | --- | --- | --- |
| 发消息 | 唯一出口：发件箱（发送前实时检查、安全阀） | 只写文字，不能发送 | 审核草稿、手动发 |
| 开场白 | 素材库固定文案轮换 | — | 写开场白 |
| 回复 / 跟进 / 阶段通知 / 再次联系的措辞 | 不写、不改任何字，不用关键词检查；AI 没接手时只通知我，从不发范例 | 按「回复规则」、事实卡、范例和聊天写 | 写回复规则和范例、改草稿、AI 没接手时自己回 |
| 什么时候该写 | 流程规则决定时机（跟进 / 停留提醒 / 再次联系 / 只提醒我） | — | 改规则 |
| 何时调用 | 合并等待、去重、限额、跳过名单 | — | 设阶段范围、档位、上限 |
| 意向备注 | 只记录一句话（来源、时间），不触发任何动作 | 写一句话 | 随时手改 |
| TK 账号 / 亚马逊主页 | 校验格式，只填空的，标「AI 提取，待确认」 | 从聊天里提取 | 确认或修改 |
| 阶段 | 只执行白名单里的建议（含暂不感兴趣 + 再联系日期），可撤销 | 建议 | 关口、产品讲解、待下单、骗子、政策、手动改阶段 |
| 清单项 | 「到了」→ 待审核 | 判断到了没有 | 通过 / 打回 / 跳过 |
| 产品图片 | 只发启用的「产品图片」素材，按档位 | 选哪一条 | 维护素材 |
| 拦截 | 需要人工、把握低、涉及钱或承诺、白名单外链接、复读 → 草稿 | 自评 needs_human / 把握 / 是否涉及钱；遵守内容底线 | 决定发不发；可关内容底线 |
| 广告披露 | 品牌视频要求里没写时黄色提醒，不阻止保存 | — | 补上披露要求 |
| 档位 | 影子只记录 / 草稿 / 自动；切自动前查采纳率 | — | 选档位、总开关 |
