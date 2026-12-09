# 架构说明（M0）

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
