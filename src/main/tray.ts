import { Menu, Tray, nativeImage } from 'electron'
import trayIconPath from '../../resources/tray.png?asset'

export interface TrayHandlers {
  open: () => void
  quit: () => void
  /** 急停：发件箱立即停止发送 */
  stop: () => void
  resume: () => void
  isStopped: () => boolean
  /** AI 总开关（关 = 回到 M3 的做法） */
  aiEnabled: () => boolean
  toggleAi: () => void
  /** 已下载好的新版本号（没有为 null） */
  updateReady: () => string | null
  installUpdate: () => void
}

export interface AppTray {
  tray: Tray
  /** 急停状态变化后刷新菜单 */
  refresh(): void
  destroy(): void
}

export function createTray(handlers: TrayHandlers): AppTray {
  const tray = new Tray(nativeImage.createFromPath(trayIconPath))
  const refresh = (): void => {
    const stopped = handlers.isStopped()
    const ready = handlers.updateReady()
    tray.setToolTip(stopped ? 'Creator Desk（已急停）' : 'Creator Desk')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '打开', click: handlers.open },
        { type: 'separator' },
        stopped ? { label: '恢复发送', click: handlers.resume } : { label: '急停（停止所有发送）', click: handlers.stop },
        {
          label: 'AI 回复',
          type: 'checkbox',
          checked: handlers.aiEnabled(),
          click: () => {
            handlers.toggleAi()
            refresh()
          }
        },
        { type: 'separator' },
        ...(ready ? [{ label: `重启安装新版本 ${ready}`, click: handlers.installUpdate }, { type: 'separator' as const }] : []),
        { label: '退出', click: handlers.quit }
      ])
    )
  }
  refresh()
  tray.on('click', handlers.open)
  tray.on('double-click', handlers.open)
  return { tray, refresh, destroy: () => tray.destroy() }
}
