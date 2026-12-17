/** 应用信息、自动更新：查看状态、立即检查、重启安装（由我点）、开关自动检查。 */
import { app } from 'electron'
import type { Clock } from '../../core/clock'
import { getSchemaVersion, getSetting, setSetting, type Db } from '../../core/db'
import { contract, type UpdateStateView } from '../../contract'
import { dataDir, dbFile } from '../paths'
import { UPDATES_ENABLED_KEY, type UpdateControl } from '../update-control'
import { handle } from './handle'

export function registerAppIpc(deps: { db: Db; clock: Clock; control: () => UpdateControl | null }): () => UpdateStateView {
  const { db, clock } = deps
  handle(contract.app.info, () => ({
    version: app.getVersion(),
    isDev: !app.isPackaged,
    dataDir: dataDir(),
    dbFile: dbFile(),
    schemaVersion: getSchemaVersion(db)
  }))

  const view = (): UpdateStateView => {
    const c = deps.control()
    const enabled = getSetting(db, UPDATES_ENABLED_KEY) !== false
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
    setSetting(db, clock, UPDATES_ENABLED_KEY, enabled)
    console.info(`[updater] 自动检查更新 → ${enabled ? '开' : '关'}`)
    if (enabled) await deps.control()?.check()
    return view()
  })
  return view
}
