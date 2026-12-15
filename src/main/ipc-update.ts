/** 自动更新的 IPC：查看状态、立即检查、重启安装（由我点）、开关自动检查。 */
import { ipcMain } from 'electron'
import { z } from 'zod'
import type { Clock } from '../core/clock'
import { getSetting, setSetting, type Db } from '../core/db'
import { IPC, type UpdateStateView } from '../preload/api'
import { UPDATES_ENABLED_KEY, type UpdateControl } from './update-control'

export function registerUpdateIpc(deps: { db: Db; clock: Clock; control: () => UpdateControl | null }): () => UpdateStateView {
  const { db, clock } = deps
  const view = (): UpdateStateView => {
    const c = deps.control()
    const enabled = getSetting(db, UPDATES_ENABLED_KEY) !== false
    const s = c?.state() ?? { phase: 'idle' as const, version: null, checkedAt: null, error: null }
    return { packaged: c !== null, enabled, ...s }
  }
  ipcMain.handle(IPC.updateState, view)
  ipcMain.handle(IPC.updateCheck, async () => {
    await deps.control()?.check(true)
    return view()
  })
  ipcMain.handle(IPC.updateInstall, () => deps.control()?.install())
  ipcMain.handle(IPC.updateSetEnabled, async (_e, on: unknown) => {
    const enabled = z.boolean().parse(on)
    setSetting(db, clock, UPDATES_ENABLED_KEY, enabled)
    console.info(`[updater] 自动检查更新 → ${enabled ? '开' : '关'}`)
    if (enabled) await deps.control()?.check()
    return view()
  })
  return view
}
