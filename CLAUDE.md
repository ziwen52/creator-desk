# Creator Desk — 项目规则

Windows 桌面应用（Electron + TypeScript + React + SQLite），用于管理 WhatsApp 上的达人寄样合作流程。
`../whatsapp-outreach` 是旧版浏览器插件，**只作参考，不要修改**。

每次开发都必须遵守以下规则。

## 架构

- `src/core/` 是纯 TypeScript 业务逻辑，**不能 import electron**（`tests/core/boundaries.test.ts` 会检查）。
- core 模块分层（只允许上层调用下层，`boundaries.test.ts` 检查；下层通知上层用 `core/events` 的事件）：
  - 基础：`stages`（阶段配置表）、`clock`、`db`（含设置注册表）、`events` → 数据：`creators`、`messages`、`templates` → 发送：`safety`、`outbox`、`connection` → 流程：`flow` → AI：`ai`（`review`、`scheduler` 是占位）。
  - 模块之间**只能调用对方 `index.ts` 导出的函数**，不能 import 对方内部文件；数据结构可以引用对方的 `model.ts`。
  - **对外的数据结构只在各模块的 `model.ts` 里定义一次**（经过 IPC 的用 zod，类型用 `z.infer`）；preload 和界面只 `import type`，不手写 View 类型。
  - **阶段名只写在 `core/stages`（和迁移）里**，其他地方用 `STAGE.xxx` / `stageIs()` / `stagesWhere()`（`stage-literals.test.ts` 检查）。
  - **设置项登记在设置注册表里**（`defineSettings` / `defineSetting`），读写、校验、修改记录走 `readSettings` / `saveSettings`。
  - **不能直接读写别的模块的表**；每张表归一个模块所有（如 `settings` 表归 `db`）。
- **只有 `outbox` 能调用 `connection` 的发送函数**。其他模块要发消息只能往发件箱加任务。
- **时间一律从 core 的时钟（`Clock.now()`）取**，不要在 core 里用 `Date.now()` / `new Date()`；测试用 `createManualClock()` 快进。
- `src/main/` 主进程只做装配：窗口、托盘、IPC、更新。
- **IPC 契约在 `src/contract/`**（按功能分文件，入参 zod schema + 返回类型）：新增接口只改「契约 + `src/main/ipc/<功能>.ts` 的处理函数」两处，入参由契约统一校验，preload 按契约自动生成。界面窗口必须保持 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。
- 数据库结构变更只能新增 `src/core/db/migrations/NNN_name.sql`（编号递增），不能修改已发布的迁移。

## 代码质量

- **一个小改动（加字段、加设置、改文字）应该只动一个功能目录**；要改的文件超过 8 个时，先说明原因再动手（速查表见 `docs/architecture.md`「一个小改动要改哪里」）。
- 单个文件尽量不超过 300 行。
- TypeScript strict，不用 `any` 绕过类型。
- **新功能必须带测试**（Vitest，放在 `tests/`）。

## 测试与生成文件

- 测试里要写文件，**只能用 `tests/helpers/test-dir.ts` 的 `createTestDir()`** 拿临时目录（位于 `test-output/`），不许写到别处。通过的测试自动删除，失败的保留现场。
- 生成物各有固定位置，都已写进 `.gitignore`：
  - `out/` 编译输出；`release/` 安装包（打包前自动清空）；`test-output/` 测试产物；`dev-data/` 开发模式数据目录。
- **源代码目录（`src/`、`tests/`、`docs/`）里不许出现生成的文件**（`npm run check:src` 检查）。
- **每次完成任务时，清理自己产生的临时文件**（草稿脚本、调试输出、临时数据库等），不要留在仓库里。

## 安全与隐私

- 凭证用 Electron `safeStorage` 加密保存，**不写进日志**，不写进代码和配置。
- **仓库是公开的**：仓库里**绝不能出现真实号码、真实品牌名和真实话术**（代码、测试、文档、提交信息都算）；示例数据一律用虚构内容。
- 不要把任何令牌（包括 GitHub 令牌）打包进应用。自动更新走公开的 GitHub Releases，不需要令牌；默认开启，设置里可以关闭。
- CI 会做敏感信息检查（`npm run check:secrets`）：`sk-` / `sk-ant-` 开头的疑似密钥、连续 10 位以上的数字、超过 5MB 的文件都会失败。

## 合规底线

- 底线（不要求达人留评价、打星或好评；不提退款、返现；不编造事实卡以外的信息）**写在发给 AI 的「内容底线」里**，默认开启，我可以在设置里关闭或修改。
- **软件不用关键词检查话术和回复的内容**：理解和措辞交给 AI，审核和决定在我。自动发送前只按 AI 自己的标记（需要人工、置信度、涉及金额或承诺）、白名单以外的链接和防复读拦截。
- 只保留一个提醒：品牌的视频要求里没有广告披露（`#ad` / `#gifted` 或 TikTok 的内容披露开关）时显示黄色提醒，不阻止保存。

## 工作方式

- 每完成一步：
  1. 列出改动的文件；
  2. 给出手动测试步骤；
  3. 更新 `CHANGELOG.md`；
  4. **不要自行进入下一步**，等验收。
- Git：
  - M0 直接在 `main` 上完成。
  - **从 M1 开始，每个里程碑在自己的分支上开发**（如 `m1-connection`），经常提交并推送，**提交信息用中文**。
  - 做完后开 Pull Request，**等验收后再合并**，不要自己合并。
  - 合并后按版本号打标签：M0 是 `v0.1.0`，之后每个里程碑升第二位（M1 → `v0.2.0`，M2 → `v0.3.0`……）。推送 `v*` 标签会自动打包并发布到 GitHub Release。
- 提交前本地跑：`npm run typecheck`、`npm test`、`npm run check:src`、`npm run check:secrets`。
- **每次改动后用 `docs/daily-flow-checklist.md`（真人使用检查表）自查**，PR 里写明涉及哪几步；主线的自动化版本是 `tests/core/daily-flow.test.ts`，改到主线上的行为要同步更新它。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 开发模式启动（数据在 `dev-data/`） |
| `npm run typecheck` / `npm test` | 类型检查 / 测试（测试在 Electron 自带的 Node 里跑） |
| `npm run package` | 本地打 Windows 安装包到 `release/` |
| `npm run clean` / `clean:test` / `clean:dev` / `clean:all` / `disk` | 清理与统计，见 README |
