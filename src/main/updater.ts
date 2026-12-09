import { app } from 'electron'
import electronUpdater from 'electron-updater'
import { getSetting, type Db } from '../core/db'

export const UPDATES_ENABLED_KEY = 'updates.enabled'

/**
 * 自动更新（GitHub Releases）。仓库目前是私有的，默认关闭：
 * 只有设置项 updates.enabled === true 且为安装版时才检查。
 * 不要在应用里打包任何 GitHub 令牌；仓库公开（或换公开的发布仓库）后再开启。
 */
export function initUpdater(db: Db): void {
  if (!app.isPackaged) return
  if (getSetting(db, UPDATES_ENABLED_KEY) !== true) return
  const { autoUpdater } = electronUpdater
  autoUpdater.autoDownload = true
  autoUpdater.checkForUpdatesAndNotify().catch((error: unknown) => {
    console.error('[updater] 检查更新失败：', error instanceof Error ? error.message : String(error))
  })
}
