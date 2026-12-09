import { Menu, Tray, nativeImage } from 'electron'
import trayIconPath from '../../resources/tray.png?asset'

export function createTray(handlers: { open: () => void; quit: () => void }): Tray {
  const tray = new Tray(nativeImage.createFromPath(trayIconPath))
  tray.setToolTip('Creator Desk')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开', click: handlers.open },
      { type: 'separator' },
      { label: '退出', click: handlers.quit }
    ])
  )
  tray.on('click', handlers.open)
  tray.on('double-click', handlers.open)
  return tray
}
