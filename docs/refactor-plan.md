# v0.6.1 结构调整计划（只调结构，不改功能和界面行为）

分支：`v061-modular`（从 v0.6.0 合并后的 `main` 新建），版本号 0.6.1。

本文是第一步「只分析」的产物。确认后再按第 4 节的步骤动代码。

---

## 1. 现状：为什么一个小改动要动那么多文件

### 1.1 例子

| 提交 | 内容 | 文件数 | 其中只因结构而被牵连的 |
| --- | --- | --- | --- |
| `63ba6c3` | 已回复 + 有意向合并为沟通中（同一提交里还有意向备注、去掉用途标签、删兜底发送） | 80 | 只看「合并阶段」这一件：**31 个文件**的改动里出现了 `已回复` / `有意向`，其中 core 15、界面 2、preload 1、测试 12（含 2 个 helper）、文档 2 |
| `2e9887d` | 中间阶段合并为「合作准备中 + 四项清单」 | 40 | flow 15 个文件、preload 2 个、界面 11 个、测试 4 个 |
| `cb91e63` | 设置页新增「发送节奏与安全」 | 30 | 一组设置从 core → main → preload → 界面，每一层各写一遍字段 |
| `d3910cf` + `f9ed7f6` | 0.6.0 给达人加 `aiPaused` 等字段 | 37 + 37 | 一个字段在 `creators/types.ts` 里写 6 遍，preload 再写 2 遍 |

说明：`63ba6c3` 的 80 个文件里有一半来自同一提交里的另外三件事，不能全算到「合并阶段」头上；但只算阶段那一件也有 31 个文件，主要原因见下。

### 1.2 核实五个问题（都属实，另有补充）

**问题 1：同一个数据结构写好几遍 —— 属实。**
以达人的 `aiPaused` 为例，现在要写 9 处：

| 位置 | 写法 |
| --- | --- |
| `core/creators/types.ts` `Creator` 接口 | `aiPaused: boolean` |
| 同文件 `CreatorRow` | `ai_paused: number` |
| 同文件 `toCreator` | `aiPaused: r.ai_paused === 1` |
| 同文件 `creatorPatchSchema`（zod） | `aiPaused: z.boolean()` |
| 同文件列名映射 | `aiPaused: 'ai_paused'` |
| 同文件 `BOOLEAN_FIELDS` | `'aiPaused'` |
| `preload/api-m2.ts` `CreatorView` | 手抄一遍（注释写着「与 core 的结构一致，由主进程的类型检查保证」） |
| `preload/api-m3.ts` `WhyViewData` | 再抄一遍 |
| 迁移 `010_ai_fix.sql` | 加列（这一处不可避免） |

设置也一样：`FlowSettings` 接口 → `DEFAULT_FLOW_SETTINGS` → `getFlowSettings` 手写类型判断 → `flowSettingsProblems` → `ipc-flow.ts` 的 zod → `api-m3.ts` 的 `FlowSettingsData` → 界面面板，一项设置 7 处。

**问题 2：preload / 主进程按里程碑分文件 —— 属实。**
- 新增一个 IPC 要改 5 处：`api.ts` 的 `IPC` 通道名、`api.ts` 的 `CreatorDeskApi` 方法签名、`api-mN.ts` 的 View 类型、`preload/index.ts` 的实现（`ipcRenderer.invoke`）、`main/ipc-*.ts` 的处理函数和 zod。
- 达人的类型在 `api-m2.ts`，达人的流程视图在 `api-m3.ts`，达人的 AI 状态在 `api-m4.ts`；`api.ts`（363 行）已超过 300 行上限。
- 主进程 `ipc-*.ts` 倒是按功能分的，但没有统一注册：每个文件自己 `ipcMain.handle` + 自己 `schema.parse`。

**问题 3：阶段名是写死的字符串 —— 属实，比描述的更散。**
14 个阶段名的字符串字面量（不含迁移）：

| 目录 | 文件数 | 行数 |
| --- | --- | --- |
| `src/core` | 21 | 104 |
| `src/renderer` | 7 | 16 |
| `tests` | 23 | 291 |

阶段的「属性」分散在 6 处，且有重复：

| 属性 | 现在写在哪 |
| --- | --- |
| 顺序 / 列表 | `creators/types.ts` `STAGES` |
| 合作准备中 | `flow/stages.ts` `PREP_STAGE` |
| 人工阶段 | `flow/stages.ts` `MANUAL_STAGES` **和** `ai/settings.ts` `NEVER_AI_STAGES`（两份一样的列表） |
| 结束 | `flow/stages.ts` `END_STAGES` |
| 从不发送 | `outbox/sender.ts` `NEVER_SEND_STAGES` |
| 可发产品图 | `flow/stages.ts` `beforeExplain()` **和** 界面 `CreatorDetail.tsx` `STAGES_BEFORE_EXPLAIN`（界面手抄一份） |
| AI 可处理 / 可选 | `ai/settings.ts` `AI_STAGE_CHOICES`、`flow/ai-actions.ts` `isActiveForAi()` |
| 允许的变化 | `flow/gates.ts` `ADVANCE`（关口）、`flow/ai-actions.ts` `allowedTarget()`（AI 白名单，switch 写死） |
| 旧名兼容 | `ai/settings.ts`（旧阶段名改成沟通中）、迁移 009 |

**问题 4：模块之间直接调用太多 —— 部分属实，需要说准确。**
现在的 core 依赖（`A → B` 表示 A import B 的 index）：

```
ai        → clock db creators messages templates safety outbox flow   (8)
flow      → clock db creators messages templates safety outbox        (7)
outbox    → clock db creators messages templates safety connection    (7)
messages  → clock db creators                                          (3)
creators  → clock db
templates → clock db
safety    → clock db
connection→ clock
db        → clock
```

核实结果：**没有反方向的依赖，也没有环**——方向其实已经是「从上往下」。问题在于：
- 有几条是放错了地方的「顺手调用」：`ai → safety` 只为了 `startOfLocalDay`（日期工具，应在 clock）；`outbox → templates / creators` 一部分是 `openers.ts`（选开场白、替换变量，是业务编排，不是发送）；阶段属性住在 flow，导致 outbox 自己又抄了一份 `NEVER_SEND_STAGES`。
- `ai → flow` 用了 flow 的 19 个导出，面太宽。
- 「下层通知上层」全靠主进程 `main/index.ts` 手工接线：`onStored` 先调 flow 再调 ai、`onSent` 先调 flow 再调 ai、各自 try/catch。加一个监听者就要改 main 的装配代码，顺序也只靠代码位置保证。
- `boundaries.test.ts` 只检查「只走 index」「只有 outbox 引用 connection」，**不检查方向**，以后随时可能写出反向依赖。

**问题 5：设置分散 —— 属实。** 9 个设置键分布在 6 个模块和主进程：

| 键 | 所在 |
| --- | --- |
| `safety.config` / `safety.state` | safety |
| `outbox.settings`、`templates.defaultName` | outbox（**键名属于 templates，代码在 outbox**） |
| `templates.linkWhitelist`、`templates.nextCode` | templates |
| `flow.settings`、`flow.rulesSeeded` | flow |
| `ai.settings` | ai |
| `creators.defaultCountryCode` | **主进程** `ipc-creators.ts` |
| `updates.enabled` | **主进程** `update-control.ts` |

每组设置各写一套：默认值、读取时逐项手写类型判断、`xxxProblems` 校验、IPC 层再写一遍 zod、各自调 `diffSettings` / `logSettingChanges`。

### 1.3 补充发现

1. **通用 `settings:get` / `settings:set` 通道**：界面没有任何地方调用，但它能绕过所有校验写任意设置键（包括 `safety.config`）。设置注册表做完后，建议改为只允许注册过的键、走统一校验——这对界面没有影响（界面不用它），但属于「收紧行为」，**需要你确认**是否在本版做。
2. `review`、`scheduler` 两个模块是空壳（各 2 行），CLAUDE.md 和架构文档里还列着。建议保留目录不动，文档标为「预留」。
3. `preload/api.ts` 363 行、`creators/types.ts` 333 行，已超 300 行。
4. 渲染进程的类型检查（`tsconfig.web.json`）只包含 `src/renderer` 和 `preload/api.ts`。以后界面 `import type` core 的定义，这些定义文件必须**只依赖 zod**（不能带出 better-sqlite3、node:fs），否则界面的类型检查会报错。这决定了方向 1 的文件怎么拆（见 3.1）。

---

## 2. 依赖图：现在和建议

### 2.1 建议的分层（只允许上层调用下层）

```
第 5 层  AI      ai
第 4 层  流程    flow
第 3 层  发送    safety · connection · outbox        （outbox 可调 safety、connection；只有 outbox 能调 connection）
第 2 层  数据    creators · templates · messages     （messages 可调 creators；creators、templates 互不调用）
第 1 层  基础    clock · db · events（新增：事件总线）
────────────────────────────────────────────
共享定义  core/*/model.ts（只依赖 zod）、core/creators/stages.ts、src/contract/（IPC 契约）
装配      src/main（只做装配，不写业务）
```

同层之间的规则写死在测试里：`messages → creators`、`outbox → safety / connection` 允许，其余同层调用禁止。

### 2.2 和现在相比要动的边

| 边 | 处理 |
| --- | --- |
| `ai → safety`（`startOfLocalDay`） | 日期工具移到 clock（`days.ts`），safety 从 clock 重新导出，ai 改调 clock。**ai 去掉一条依赖** |
| `flow → safety`（`isStopped`） | 保留（下调，合法） |
| `outbox → templates / creators`（`openers.ts`） | `enqueueOpeners` 是「选话术 + 替换变量 + 排队」的编排，移到 flow（`flow/openers.ts`）。sender 仍需读达人阶段、图片路径，保留这两条下调 |
| `outbox` 自己的 `NEVER_SEND_STAGES` | 改问阶段配置 `stageIs(stage, 'neverSend')` |
| `ai → flow` 19 个导出 | 不在本版收窄（改动面大、收益小）；只在文档里列出 flow 给 ai 的接口 |
| 主进程手工接线 `onStored` / `onSent` / `onPhoneResolved` | 改成事件总线（见 3.4） |

改完后：ai 7 条（少了 safety）、flow 仍是 7 条（开场白编排搬进来，但 flow 本来就依赖 templates 和 creators）、outbox 7 条不变（sender 仍要读达人阶段和图片路径），各模块多一条对 events 的依赖。**依赖数量本身不会大降**——因为方向本来就对；真正的收益是「方向被测试锁死」和「接线集中到事件表」。这一点先说清楚，免得期望落空。

---

## 3. 五个方向的具体改法

### 3.1 方向 1：一份定义，处处复用

**做法**
- 每个对外数据结构在 core 里用 zod 定义一次，放在模块的 `model.ts`（只 import zod 和别的 `model.ts`），类型用 `z.infer` 推出：
  - `creators/model.ts`：`creatorSchema`（替代 `Creator` 接口）、`creatorPatchSchema`、`editablePatchSchema`、`creatorFilterSchema`、导入相关。
  - `templates/model.ts`、`outbox/model.ts`、`flow/model.ts`、`ai/model.ts`、`messages/model.ts`、`connection/model.ts` 同理。
- 数据库行 ↔ 对象的映射从 schema 推导：列名 = 字段名转蛇形（有例外的在 schema 旁写一张小表），布尔列按 schema 类型自动 `=== 1` / `? 1 : 0`。这样 `CreatorRow`、`toCreator`、列名映射、`BOOLEAN_FIELDS` 四处合成一处。
- IPC 校验直接用这份 schema；preload 和界面 `import type { Creator } from '../../core/creators/model'`，删除 `CreatorView` 这类手写 View。
- 现有 View 名字（`CreatorView` 等）在契约里保留为别名 `export type CreatorView = Creator`，**界面代码这一版不用改**。
- 主进程拼出来的视图（如 `SendSettingsView`、`PendingView`）也挪到对应模块的 `model.ts` 定义，主进程只负责填值。

**分几步**
1. creators（字段最多、最常改）；跑全部测试。
2. templates、outbox、messages、connection。
3. flow、ai。

**风险**
- 行映射自动化后，若某列名不是规则的蛇形，会读成 `undefined`。对策：加一个测试，用 `PRAGMA table_info(creators)` 对比 schema 推导出的列名，一列不差。
- 现在的 View 有少数字段比 core 宽（如状态用 `string` 而 core 是联合类型）。改成同一类型后界面的类型检查可能报几处「更严格」的错误，只改类型标注，不改逻辑。
- `model.ts` 一旦不小心 import 了带 node 依赖的文件，界面类型检查就会失败——这正好是想要的保护，并在 boundaries 测试里加一条「`model.ts` 只能 import zod 和 `model.ts`」。

### 3.2 方向 2：一份 IPC 契约

**做法**
- 新目录 `src/contract/`，按功能分文件：`creators.ts`、`flow.ts`、`ai.ts`、`outbox.ts`、`templates.ts`、`settings.ts`、`connection.ts`（含消息、WhatsApp 视图）、`app.ts`（应用信息、更新），`index.ts` 合并。
- 每条契约：
  ```ts
  'creators.update': call({ args: z.tuple([idsSchema, editablePatchSchema]), returns: type<number>() })
  'creators.changed': event<null>()
  ```
  通道名由键自动得出（`creators:update`），保持和现在**完全一样的通道字符串**。
- 主进程：`main/ipc/register.ts` 按表统一注册：`handle('creators.update', (ids, patch) => …)`，入参用契约里的 schema 校验，处理函数拿到的已是校验后的类型；漏注册在启动时报错（测试里检查「契约里每条都有处理函数」）。
- 主进程处理函数按功能放 `main/ipc/creators.ts` 等，替代 `ipc-creators.ts` 等。
- preload：`preload/index.ts` 遍历契约表生成 `window.api`，类型 `ApiOf<typeof contract>` 自动推出，**对象形状和现在的 `CreatorDeskApi` 一模一样**（`api.creators.update(ids, patch)`），界面调用代码不动。
- 删除 `api-m2.ts` / `api-m3.ts` / `api-m4.ts`，`api.ts` 只剩 `export type CreatorDeskApi = ApiOf<typeof contract>` 和 View 别名（过渡用）。

新增一个接口：改「契约 + 处理函数」两处。

**分几步**
1. 写契约工具（`call` / `event` / `ApiOf`）和统一注册，先迁一个功能（connection + app）验证 preload 沙盒下能跑。
2. 逐个功能迁移：creators → templates → outbox → settings → flow → ai。每迁一个，删掉对应的旧 `ipcMain.handle` 和 preload 实现。
3. 删除 `api-m*.ts`，更新 CLAUDE.md 里「新增 IPC 先改 `api.ts`」的说法。

**风险**
- preload 在 `sandbox: true` 下运行，生成的代码被 electron-vite 打包；契约表若在运行时带进 zod 和 core 的 schema，preload 包会变大（约几十 KB），但能运行。若不希望 preload 带 zod，可让 preload 只用通道名列表（契约拆成「名字」和「schema」两份，名字表由测试保证和 schema 表一致）。**建议先用简单做法（带 zod），打包后看体积再定。**
- 多参数接口（如 `importApply(table, mapping, choices, code)`）用 `z.tuple` 表达，保持位置参数不变。
- 有的处理函数现在会弹对话框、读窗口（`exportCsv`），需要的依赖通过注册时传入的 `deps` 拿，和现在一样。
- 需要手测：每个页面打开一遍，确认没有「No handler registered」。

### 3.3 方向 3：阶段配置表

**做法**
- 阶段属于达人的一列，所以配置放在数据层：`src/core/creators/stages.ts`（替代 `creators/types.ts` 的 `STAGES` 和 `flow/stages.ts` 里的阶段部分）。
  ```ts
  export const STAGE = {
    uncontacted: { name: '未联系', order: 1 },
    connected:   { name: '已建联', order: 2, ai: 'followupOnly' },
    talking:     { name: '沟通中', order: 3, ai: true, canSendImages: true },
    prep:        { name: '合作准备中', order: 4, ai: true, canSendImages: true, checklist: true },
    explain:     { name: '产品讲解', order: 5, manual: true },
    toOrder:     { name: '待下单', order: 6, manual: true },
    …
    rejected:    { name: '明确拒绝', end: true, neverSend: true, ai: 'notifyOnly' },
  } as const
  ```
  加上「允许的变化」两张表：`GATE_ADVANCE`（我点的关口）和 `AI_TRANSITIONS`（AI 白名单），以及 `LEGACY_NAMES`（`已回复` / `有意向` → `沟通中`，供旧设置读取用）。
- 查询函数：`stageIs(name, 'manual' | 'end' | 'neverSend' | 'canSendImages' | …)`、`stageName(STAGE.talking)`、`stageOrder`。`isManualStage`、`isEndStage`、`beforeExplain`、`NEVER_AI_STAGES`、`NEVER_SEND_STAGES`、`AI_STAGE_CHOICES`、`isActiveForAi` 都改成这几个函数的薄封装或直接替换。
- **数据库里存的仍是中文名**（`name`），不改表结构、不需要迁移。代码里用 `STAGE.talking.name`，不再写 `'沟通中'`。
- 界面：`CreatorDetail.tsx` 的 `STAGES_BEFORE_EXPLAIN` 改为从 `creators.meta` 返回的阶段属性判断（meta 已经返回阶段列表，加上属性即可）；`StageActions.tsx` 等 7 个文件同理。界面行为不变。
- 测试：`tests/helpers/` 新增 `makeCreator({ stage: STAGE.talking, … })` 和导出 `STAGE`；23 个测试文件里的阶段字面量改成常量，**只改写法，不改断言的值**（`expect(c.stage).toBe(STAGE.talking.name)` 和原来 `toBe('沟通中')` 等价）。
- 新检查 `scripts/check-stage-literals.mjs`（并入 `npm run check:src`，同时写成一个 vitest 用例）：`src/`、`tests/` 里除 `creators/stages.ts`、`db/migrations/`、迁移测试（`migration-*.test.ts`，它们本来就要写旧数据）之外，不许出现阶段名字面量。

**分几步**
1. 建配置表 + 查询函数，旧常量改成从配置表推导（行为一致），全部测试通过。
2. core 里的字面量换成常量（21 个文件）。
3. 界面 7 个文件。
4. 测试 23 个文件 + `makeCreator`。
5. 打开字面量检查。

**风险**
- 「允许的变化」现在是 `switch` 加条件（已收货 → 看合作类型决定视频已发布还是已收到反馈）。配置表只能表达静态部分，条件部分保留成一个小函数，放在配置表旁边。不追求「全部用数据表达」。
- AI 提示词里写的是阶段中文名，AI 返回的也是中文名——本版 `name` 就是显示文字也是存储值，两者不拆开，避免改提示词。以后若要「只改显示文字」，再加 `label` 字段（见 3.6 的说明）。
- 测试改写量大（291 行），机械替换容易出错。对策：用脚本替换，替换前后各跑一次测试，**断言数量、通过数量必须完全一致**，并在提交说明里附上前后测试数。

### 3.4 方向 4：模块之间少直接调用

**做法**
- 定下分层（2.1），写进 CLAUDE.md 和 `boundaries.test.ts`：每个模块一个层号，import 一个层号更高的模块直接失败，同层只允许列出的几条。
- 新增 `core/events`（第 1 层）：一个同步、按注册顺序调用的小事件总线。事件名和内容类型集中定义在 `core/events/types.ts`：
  | 事件 | 发出方 | 监听方（按顺序） |
  | --- | --- | --- |
  | `message.stored` | messages | flow → ai |
  | `phone.resolved` | messages | flow |
  | `outbox.sent` | outbox | flow → ai |
  | `stage.changed` | flow | （本版只发出，不新增监听，留给以后） |
  - 「顺序」用监听时声明的层号保证（低层先），不靠 main 里代码的先后。
  - 每个监听者单独 try/catch、记日志，一个出错不影响下一个——和现在 main 里 ai 部分的 try/catch 一致；flow 部分现在没有 try/catch，**保持不包**（出错照旧抛出），避免改变行为。
- **不改成事件的**：需要返回值的调用保持「接口注入」——`AiHooks.scheduled / stageNotice`（返回 AI 是否接手）、`preSendCheck`（返回拦截原因）、`stepState`。事件总线只用于「通知，不要回答」的场景。文档里写清楚这条界线。
- 顺手的搬家：`startOfLocalDay` 等日期工具 → clock；`enqueueOpeners` → flow；`NEVER_SEND_STAGES` → 阶段配置。
- `main/index.ts` 的手工接线改为：建总线 → 传给各 runner → 各模块自己订阅。

**分几步**
1. 扩展 `boundaries.test.ts`（先写测试，现状应当直接通过，因为没有反向依赖）。
2. 日期工具、开场白搬家。
3. 事件总线 + 替换 `onStored` / `onSent` / `onPhoneResolved` 的接线。

**风险**
- 事件顺序是现在最隐蔽的约束（新消息必须先让 flow 建档再给 ai）。对策：总线按层号排序 + 一条测试：「新号码来消息 → ai 收到时达人已存在」。
- `enqueueOpeners` 搬到 flow 后，`ipc-creators` 的引用要跟着改；outbox 测试里调用它的地方改 import 路径（只改引用）。
- 同步总线在监听者里又发事件会形成嵌套调用，与现在直接调用的行为一致，不引入异步。

### 3.5 方向 5：设置注册表

**做法**
- `core/db/settings-registry.ts`（第 1 层，db 拥有 settings 表）：
  ```ts
  defineSettings('flow.settings', {
    page: 'flow',
    fields: {
      takeoverHours: { schema: z.number().min(0.05).max(8760), default: 24, label: '人工参与时长', unit: '小时', help: '…', advanced: false },
      …
    },
    legacy: (raw) => …,   // 旧字段兼容（如 AI 设置里去掉已删字段、旧阶段名改名）
    check: (s, ctx) => [] // 跨字段校验（如最小间隔 ≤ 最大间隔），返回中文问题列表
  })
  ```
- 统一的 `readSettings(db, key)`：读原值 → `legacy` → 逐项用 schema 校验，坏的那一项回退默认值（和现在「坏字段只回退它自己」一致）。
- 统一的 `saveSettings(db, clock, key, patch, ctx)`：合并 → 逐项校验 → `check` → 有问题抛 `SettingsInvalidError`（现有类）→ 写入 → 记 `settings_log`。
- 各模块在自己的 `settings.ts` 里登记，`getFlowSettings` / `saveFlowSettings` 等对外函数名保留，内部改成调注册表——调用方一行不改。
- `templates.defaultName` 从 outbox 挪回 templates 登记（键名不变，数据不动）；`creators.defaultCountryCode`、`updates.enabled` 从主进程挪到 creators、新增的 app 设置登记。
- 中文名、单位、说明、属于哪一页、是否高级：这一版只登记，界面不读。v0.6.2 整理设置页时按注册表生成。
- IPC：设置的保存接口用注册表导出的 patch schema（替代 `ipc-settings.ts`、`ipc-flow.ts`、`ipc-ai.ts` 里各自的 zod）。

**分几步**
1. 注册表 + 读写 + 日志，先迁 flow 设置（最简单）。
2. outbox、safety（有运行时下限：开发模式 5 秒 / 正式 30 秒，作为 `ctx` 传入）。
3. ai（最复杂：旧字段兼容、旧阶段名、适配器配置）。
4. templates / creators / updates 的零散键。

**风险**
- 现有校验的中文提示文字要逐字保留（测试里有断言），所以 schema 的错误信息要用现有文字，或者保留各模块的 `xxxProblems` 作为 `check`。**优先保留现有提示文字**。
- 「坏字段只回退它自己」「数值越界回退默认」等细节必须一致：每个模块迁移前先补一条「坏数据读取」的测试（新增测试，不改现有测试）。
- `safety.state`、`flow.rulesSeeded`、`templates.nextCode` 是**运行状态**不是设置，不进注册表，文档里注明。

### 3.6 关于「改名一个阶段」的说明

阶段名同时是数据库里的值、AI 提示词里的词、界面上的字。本版保持三者相同（不改数据、不改提示词）。所以：
- **只改显示文字**：本版做不到「只改一处」，需要配置表 + 一个迁移（改数据）。如果你希望以后改显示文字不动数据，需要把存储值和显示文字拆开，并处理 AI 提示词和 AI 返回值的对应——这会改到 AI 的行为，建议放到以后单独一版。
- **新增一个阶段**：配置表一处（列表、顺序、属性、允许的变化），界面从 meta 读，不用改。

---

## 4. 执行顺序（第二步）

| 提交 | 内容 | 理由 |
| --- | --- | --- |
| 0 | 记录基线：`typecheck`、`test`（记下测试数）、`build` 全过 | 之后每步都和它比 |
| 1 | 方向 3：阶段配置表 + 字面量替换 + 检查 | 最独立，测试改写量最大，先做完让后面的改动建立在常量上 |
| 2 | 方向 1：core 的 `model.ts`（zod 一次定义），preload View 改为别名 | 方向 2 依赖它 |
| 3 | 方向 2：IPC 契约 + 统一注册 + preload 生成，删 `api-m*` | |
| 4 | 方向 5：设置注册表 | 用到方向 1、2 |
| 5 | 方向 4：分层测试 + 事件总线 + 搬家 | 放最后：前面几步会移动不少代码，最后一次锁死方向 |
| 6 | CLAUDE.md 新规则、architecture.md（分层图、速查表）、CHANGELOG、版本 0.6.1 | |

每个提交后：`npm run typecheck`、`npm test`（测试数不减少、预期不变）、`npm run build`、`check:src`、`check:secrets` 全过。

不做的事：不改数据库结构（不新增迁移）、不改界面行为和文字、不改现有测试的预期结果、不收窄 `ai → flow` 的接口。

---

## 5. 重构前后对比：三个例子要改几个文件

（「前」按现在的代码实数；「后」是按本计划的估计，完成后用真实改动核对一次写进 PR。迁移文件、对应的测试、CHANGELOG 两边都算。）

### 例 1：给达人加一个字段（存库、界面显示和编辑）

| | 前 | 后 |
| --- | --- | --- |
| 迁移 | `010_xxx.sql` | `0NN_xxx.sql` |
| core 定义 | `creators/types.ts` 6 处 | `creators/model.ts` 1 处 |
| preload | `api-m2.ts`（+ 有时 `api-m3.ts`） | — |
| 主进程 | 有时 `ipc-creators.ts`（zod） | — |
| 界面 | 1–2 个组件 | 1–2 个组件 |
| 测试 | 1 | 1 |
| **合计** | **5–7 个文件，约 10 处** | **3–4 个文件，4 处** |

### 例 2：新增或改名一个阶段

| | 前 | 后 |
| --- | --- | --- |
| 阶段列表 / 属性 | `creators/types.ts` + `flow/stages.ts` + `ai/settings.ts` + `outbox/sender.ts` + `flow/gates.ts` + `flow/ai-actions.ts` | `creators/stages.ts` 1 个文件 |
| 其他 core 用到名字的地方 | 最多 15 个文件（`63ba6c3` 实测） | 0（只用常量和属性） |
| 界面 | 2–11 个文件 | 0（从 meta 读） |
| 测试 | 4–12 个文件 | 0（用常量；新阶段另加 1 个测试） |
| 改名时的数据迁移 | 1 | 1 |
| **合计** | **新增：约 10–20 个；改名：约 31 个（`63ba6c3` 实测）** | **新增：1–2 个；改名：2 个（配置 + 迁移）** |

### 例 3：新增一个设置项（如流程设置里加一项）

| | 前 | 后 |
| --- | --- | --- |
| core | `flow/settings.ts` 4 处（接口、默认值、读取判断、校验） | `flow/settings.ts` 1 处登记 |
| 主进程 | `ipc-flow.ts`（zod + 视图） | — |
| preload | `api-m3.ts`（`FlowSettingsData`） | — |
| 界面 | 面板 1 个 | 面板 1 个（v0.6.2 起按注册表生成后为 0） |
| 测试 | 1 | 1 |
| **合计** | **5 个文件，约 8 处** | **3 个文件（v0.6.2 起 2 个）** |

附：新增一个 IPC 接口：前 4 个文件 5 处 → 后 2 个文件 2 处（契约 + 处理函数）。

---

## 6. 需要你确认的事

1. 执行顺序是否按第 4 节（先阶段，后 zod 定义、契约、设置、分层）。
2. 通用 `settings:get` / `settings:set` 通道（界面没用，但能绕过校验写任意设置）：本版是否改成「只允许注册过的键 + 统一校验」？默认**不改**，只在文档里记下。
3. 阶段的存储值和显示文字本版**不拆开**（3.6），以后若要单独改显示文字再做。
4. preload 是否接受打包进 zod（3.2 风险第 1 条），默认接受，打包后报体积。

---

## 7. 执行结果（第二步完成后补）

按 3 → 1 → 2 → 5 → 4 的顺序做完，每个方向一个提交，每次提交后类型检查、全部测试、构建都通过。测试从 306 个增加到 328 个；原有测试只改了引用方式（`STAGE.xxx` 常量、`enqueueOpeners` 的 import 位置、一处 JSON 夹具改用 `JSON.stringify`），预期结果没有改。

### 7.1 三个例子的实测（在临时副本里真的改一遍，跑通类型检查和测试后数文件）

| 例子 | 重构前 | 重构后（实测） |
| --- | --- | --- |
| 给达人加一个字段（存库，类型、IPC 校验、界面类型自动跟上） | 5–7 个文件，约 10 处 | **2 个**：迁移 + `creators/model.ts` 一行（要在界面显示再加 1–2 个组件） |
| 新增一个阶段 | 约 10–20 个 | **2 个**：`core/stages/index.ts` + `flow-ai-suggestions` 测试里「每个阶段允许的变化」表 |
| 阶段改名 | 31 个（`63ba6c3` 实测） | **6 个**：配置 + 迁移 + 1 处界面按钮文字（「已下单 → 已寄样」）+ 3 个测试（老迁移 009 的最终状态、飞书导入、允许变化表） |
| 新增一个流程设置 | 5 个文件，约 8 处 | **2 个，同一目录**：`flow/model.ts` 一行 + `flow/settings.ts` 默认值和中文名称各一行（界面面板另算，v0.6.2 起按注册表生成） |
| 新增一个 IPC 接口 | 4 个文件 5 处 | **2 个**：契约 + 处理函数 |

### 7.2 和计划不一样的地方

- **阶段配置表放在 `core/stages`**（独立的基础模块），不是 `creators/stages.ts`：templates 和 creators 同层，也要用它。常量写法是 `STAGE.talking`。
- **阶段名字面量检查是一个测试**（`tests/core/stage-literals.test.ts`），不是 `check:src` 里的脚本；它只查引号里正好是阶段名的字面量，句子里写到阶段名（注释、按钮文字、提示）管不到，所以改名仍要搜一遍文字。
- **preload 体积**：zod 打进 preload 后从 9 KB 变成 223 KB（计划估「几十 KB」偏低）。本地文件加载，启动影响在毫秒级。
- **纯输出的视图**（`WhyView`、`PendingView`、`AiRunView`、`SendSettingsView` 等）在 `model.ts` 里用 TS 类型定义一次，没用 zod：它们不经过入参校验。
- **没有加 `stage.changed` 事件**：现在没有只需要通知的订阅者；AI 的阶段通知要返回值，仍是 `AiHooks` 注入。事件只有 `message.stored`、`phone.resolved`、`outbox.sent`。
- **发送设置、AI 设置的保存入参 schema 仍单独写一份**：它们只校验类型、比存储用的 schema 宽（不合理的值要给中文提示而不是 zod 报错），合并会改变出错时的提示。流程设置两者一致，已经合成一份。
- **通用 `settings:get` / `settings:set` 通道没有收紧**（按第 6 节的默认）。
- **主进程逐个参数校验**（不是整体校验元组），出错提示和以前完全一样。

### 7.3 留给以后

- v0.6.2：设置页按 `main/settings-catalog.ts` 生成；收紧通用设置通道（只允许登记过的键）。
- 想「只改阶段的显示文字」时，再把存储值和显示文字拆开（会影响发给 AI 的词，单独做）。
