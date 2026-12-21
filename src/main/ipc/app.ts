/** 应用信息、导出日志、自动更新：查看状态、立即检查、重启安装（由我点）、开关自动检查。 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, dialog, type BrowserWindow } from 'electron'
import type { Clock } from '../../core/clock'
import { getSchemaVersion, listSettingChanges, readValue, writeValue, type Db } from '../../core/db'
import { installLogBuffer, logTime } from '../log-buffer'
import { contract, type UpdateStateView } from '../../contract'
import { dataDir, dbFile } from '../paths'
import { UPDATES_ENABLED_SETTING, type UpdateControl } from '../update-control'
import { handle } from './handle'

export function registerAppIpc(deps: { db: Db; clock: Clock; control: () => UpdateControl | null; getWindow: () => BrowserWindow | null }): () => UpdateStateView {
  const { db, clock } = deps
  const info = () => ({
    version: app.getVersion(),
    isDev: !app.isPackaged,
    dataDir: dataDir(),
    dbFile: dbFile(),
    schemaVersion: getSchemaVersion(db)
  })
  handle(contract.app.info, info)

  // 导出：应用信息 + 最近的设置修改 + 最近的运行日志（内存里，最多 2000 行）
  handle(contract.app.exportLog, async () => {
    const now = clock.now()
    const stamp = logTime(now).replace(/[: ]/g, '-')
    const opts = { title: '导出日志', defaultPath: join(app.getPath('documents'), `creator-desk-log-${stamp}.txt`), filters: [{ name: '文本文件', extensions: ['txt'] }] }
    const win = deps.getWindow()
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return null
    const i = info()
    const text = [
      `Creator Desk ${i.version}（${i.isDev ? '开发模式' : '正式版'}）导出于 ${logTime(now)}`,
      `数据目录：${i.dataDir}`,
      `数据库版本：${i.schemaVersion}`,
      '',
      '== 最近的设置修改 ==',
      ...listSettingChanges(db, 50).map((c) => `${logTime(c.at)} ${c.scope} · ${c.label}：${c.from} → ${c.to}`),
      '',
      '== 运行日志（本次启动以来，最多 2000 行）==',
      ...installLogBuffer().lines()
    ].join('\r\n')
    writeFileSync(r.filePath, text, 'utf8')
    console.info('[app] 已导出日志')
    return r.filePath
  })

  const view = (): UpdateStateView => {
    const c = deps.control()
    const enabled = readValue(db, UPDATES_ENABLED_SETTING)
    const s = c?.state() ?? { phase: 'idle' as const, version: null, checkedAt: null, error: null }
    return { packaged: c !== null, enabled, ...s }
  }
  handle(contract.update.state, view)
  handle(contract.update.check, async () => {
    await deps.control()?.check(true)
    return view()
  })
  handle(contract.update.install, () => deps.control()?.install())
  handle(contract.update.setEnabled, async (enabled) => {
    writeValue(db, clock, UPDATES_ENABLED_SETTING, enabled)
    console.info(`[updater] 自动检查更新 → ${enabled ? '开' : '关'}`)
    if (enabled) await deps.control()?.check()
    return view()
  })
  return view
}
