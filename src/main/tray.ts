import { Menu, Tray, nativeImage } from 'electron'
import trayIconPath from '../../resources/tray.png?asset'
import { drawBadge } from './tray-badge'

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
  /** 「需要你处理」的条数（托盘图标上的红色数字角标） */
  attentionCount: () => number
}

export interface AppTray {
  tray: Tray
  /** 急停状态变化后刷新菜单 */
  refresh(): void
  destroy(): void
}

export function createTray(handlers: TrayHandlers): AppTray {
  const base = nativeImage.createFromPath(trayIconPath)
  const tray = new Tray(base)
  let shown = -1
  const setBadge = (count: number): void => {
    if (count === shown) return
    shown = count
    if (count <= 0 || base.isEmpty()) return tray.setImage(base)
    const { width, height } = base.getSize()
    // Windows 的位图是 BGRA
    const order = process.platform === 'win32' ? 'bgra' : 'rgba'
    tray.setImage(nativeImage.createFromBitmap(drawBadge(base.toBitmap(), width, height, count, order), { width, height }))
  }
  const refresh = (): void => {
    const stopped = handlers.isStopped()
    const ready = handlers.updateReady()
    const attention = handlers.attentionCount()
    setBadge(attention)
    tray.setToolTip([stopped ? 'Creator Desk（已急停）' : 'Creator Desk', attention > 0 ? `${attention} 位达人需要你处理` : ''].filter(Boolean).join('\n'))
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
