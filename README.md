# Creator Desk

管理 WhatsApp 上达人合作流程（给 TikTok 达人免费寄样、达人发视频引流）的 Windows 桌面应用。

当前版本是 0.5.0（M4 AI 回复）。项目规则见 [CLAUDE.md](CLAUDE.md)，设计说明见 [docs/architecture.md](docs/architecture.md)。

## 软件、AI 和我的分工

目的：根据达人发来的消息，像真人客服一样热情、真诚、准确地自动回复，节省我的时间。

- **软件只做中转和执行**：收消息、按规则决定什么时候该写、把聊天记录和资料交给 AI、按档位处理结果（影子只记录 / 草稿给我 / 自动进发件箱）、执行 AI 白名单里的阶段建议。软件不理解、不用关键词检查消息内容，也不改 AI 写的字。
- **理解和措辞交给 AI**：每次都带上达人名字、合作类型、当前阶段、合作清单四项和缺项、意向备注、品牌事实卡、当前阶段的范例（最多 5 条）、最近 20 条聊天（含时间和谁说的）、我写的回复规则和内容底线。
- **审核和决定在我**：自动发送前只按 AI 自己的标记（需要人工、置信度低、涉及金额或承诺）、白名单以外的链接、和我方最近 3 条几乎一样这几种情况拦下来交给我。AI 关闭、影子档、调用失败或被拦下时，软件**不会自动发任何话术**（开场白除外），只通知我「该跟进 XX 了」，点通知打开对话，我自己决定怎么回。
- 阶段：未联系 → 已建联 → 沟通中 → 合作准备中 → 产品讲解（人工，AI 只写草稿）→ 待下单（人工，AI 只写草稿）→ 已寄样 → 已收货 → 视频已发布 / 已收到反馈 → 已完成；结束状态：暂不感兴趣（有再联系日期）、明确拒绝、不符合要求。阶段只由 AI 的建议（白名单内）或我的按钮改变；意向备注只是一句话的记录，不触发任何动作。

## 开发环境要求

- Windows 10/11 x64
- Node.js ≥ 22（推荐 24 LTS），npm ≥ 10
- Git；GitHub CLI（`gh`）可选
- **不需要 Visual Studio**：better-sqlite3 自带 N-API 预编译二进制，Node 和 Electron 通用（详见 `docs/architecture.md`）

## 安装与启动

```powershell
npm ci
```

```powershell
npm run dev
```

- 第一次运行时 Electron 会下载自身的二进制（约 100 MB）到下载缓存。如果从 GitHub 下载慢，可以先在当前终端设置镜像：`$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"`。
- 开发模式下应用数据（数据库、设置、备份）放在项目的 `dev-data/`，和正式安装版的数据（`%APPDATA%\Creator Desk`）分开。
- 关闭窗口会缩到系统托盘；要真正退出，右键托盘图标选「退出」。

其他命令：

| 命令 | 作用 |
| --- | --- |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm test` | 运行全部测试（Vitest，使用 Electron 自带的 Node） |
| `npm run test:watch` | 监听模式测试 |
| `npm run build` | 类型检查后编译到 `out/` |
| `npm run preview` | 运行编译好的 `out/`（仍使用 `dev-data/`） |
| `npm run check:src` | 检查 `src/`、`tests/`、`docs/` 里没有生成的文件 |
| `npm run check:secrets` | 敏感信息检查（疑似密钥、长串数字、超过 5MB 的文件） |

## 打包

```powershell
npm run package
```

- 会先清空 `release/`（只保留最新一版），然后类型检查、编译，并生成 NSIS 安装包 `release/Creator Desk-Setup-<版本>.exe`。
- 本地打的包没有代码签名，运行时 Windows SmartScreen 会提示，选「更多信息 → 仍要运行」。
- 发布：修改 `package.json` 的 `version` 并更新 `CHANGELOG.md`，然后推送 `vX.Y.Z` 标签，GitHub Actions 会自动打包并发布到 Release：先检查标签与版本一致，再建草稿 Release、上传安装包、检查文件齐全后正式发布。

## 自动更新

- 仓库是公开的，安装版用 electron-updater 从公开的 GitHub Releases 检查新版本，**不需要任何令牌**，应用里也不打包任何令牌。
- 启动后检查一次，之后每 6 小时检查一次。有新版本就在后台下载。
- 下载完成后弹桌面通知，应用顶部和托盘菜单出现「重启安装」，**由你点了才安装**。退出应用时不会偷偷安装。
- 点「重启安装」时如果发件箱正在发送消息，会等这条发完再重启。
- 「设置 → 更新」可以关闭自动检查（设置项 `updates.enabled`），也可以「立即检查」。开发模式（`npm run dev`）不检查更新。

## 清理命令

全部只用 Node 自带的 `fs` 实现，不装额外依赖。

| 命令 | 删除内容 | 说明 |
| --- | --- | --- |
| `npm run clean` | `out/`、`release/` | 编译输出和安装包，随时可以重新生成 |
| `npm run clean:test` | `test-output/` | 测试产物，主要是失败测试保留的现场 |
| `npm run clean:dev` | `dev-data/` | **开发用的数据库和设置**。必须输入 `yes` 确认；在非交互终端里不会删除 |
| `npm run clean:all` | 以上全部 | `dev-data/` 仍然需要输入 `yes`；最后显示一共释放了多少空间 |
| `npm run disk` | 不删除任何东西 | 显示上面各目录、`node_modules/` 和全局下载缓存的大小 |

这些命令都不会动正式安装版的数据（`%APPDATA%\Creator Desk`）。

## Electron 和 electron-builder 下载缓存

这些缓存在项目之外，本机所有 Electron 项目共用。`npm run disk` 会显示它们的大小。

| 缓存 | 默认位置 | 改位置的环境变量 |
| --- | --- | --- |
| Electron 二进制 | `%LOCALAPPDATA%\electron\Cache` | `electron_config_cache` |
| electron-builder 工具（NSIS、winCodeSign 等） | `%LOCALAPPDATA%\electron-builder\Cache` | `ELECTRON_BUILDER_CACHE` |

安全的清理方法：

1. 退出所有正在运行的 Electron 应用和开发服务器，确认没有正在进行的打包。
2. 在 PowerShell 里删除缓存目录（只删 Cache，不删上级目录）：

   ```powershell
   Remove-Item -Recurse -Force "$env:LOCALAPPDATA\electron\Cache"
   ```

   ```powershell
   Remove-Item -Recurse -Force "$env:LOCALAPPDATA\electron-builder\Cache"
   ```

3. 清理后，下次 `npm run dev` / `npm test` 会重新下载 Electron，下次 `npm run package` 会重新下载打包工具。数据和项目文件都不受影响。

另外：`node_modules/electron/dist` 是本项目解压好的 Electron 二进制。删除 `node_modules/` 后再运行 `npm ci`，第一次启动或测试时会自动从缓存（或网络）恢复。
