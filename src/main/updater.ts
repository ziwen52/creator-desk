import { app, Notification } from 'electron'
import electronUpdater from 'electron-updater'
import { readValue, type Db } from '../core/db'
import { createUpdateControl, UPDATES_ENABLED_KEY, UPDATES_ENABLED_SETTING, type UpdateControl, type UpdateState } from './update-control'

export { UPDATES_ENABLED_KEY }

/**
 * 自动更新：electron-updater 走公开的 GitHub Releases，不需要任何令牌（应用里也不打包令牌）。
 * 只在安装版里运行；开发模式返回 null。
 */
export function initUpdater(opts: {
  db: Db
  isSending: () => boolean
  onState: (s: UpdateState) => void
  beforeInstall: () => void
}): UpdateControl | null {
  if (!app.isPackaged) return null
  const { autoUpdater } = electronUpdater
  autoUpdater.logger = null
  return createUpdateControl({
    updater: autoUpdater,
    now: () => Date.now(),
    enabled: () => readValue(opts.db, UPDATES_ENABLED_SETTING),
    isSending: opts.isSending,
    onState: (s) => {
      if (s.phase === 'error') console.error('[updater] 检查更新失败：', s.error)
      opts.onState(s)
    },
    onReady: (version) => {
      console.info(`[updater] 新版本 ${version} 已下载`)
      if (Notification.isSupported()) {
        new Notification({ title: `新版本 ${version} 已下载`, body: '在应用顶部或托盘菜单点「重启安装」。' }).show()
      }
    },
    beforeInstall: opts.beforeInstall
  })
}
