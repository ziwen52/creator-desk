import { app, BrowserWindow, session, type Tray } from 'electron'
import { systemClock } from '../core/clock'
import { openDatabase, type Db } from '../core/db'
import { startMessaging, type Messaging } from './messaging'
import { configureDataDir, dbFile } from './paths'
import { registerIpc } from './ipc'
import { createTray } from './tray'
import { initUpdater } from './updater'
import { createMainWindow } from './window'
import { attachWhatsAppView, flushWhatsAppStorage } from './whatsapp/view'

configureDataDir() // 必须在 ready 之前

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let db: Db | null = null
let messaging: Messaging | null = null
let quitting = false

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', showWindow)
  app.whenReady().then(start).catch((error: unknown) => {
    console.error('[main] 启动失败：', error)
    app.exit(1)
  })
}

function start(): void {
  app.setAppUserModelId('com.creatordesk.app')
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))

  const opened = openDatabase({ file: dbFile(), clock: systemClock })
  db = opened.db
  if (opened.migration.applied.length > 0) {
    console.info('[db] 已执行迁移', opened.migration.applied, '备份：', opened.migration.backupPath ?? '无')
  }

  messaging = startMessaging(db, systemClock, () => mainWindow)
  registerIpc({ db, clock: systemClock, connection: messaging.connection, messageSync: messaging.messageSync })
  mainWindow = createWindowWithTrayBehaviour()
  tray = createTray({ open: showWindow, quit: quitApp })
  initUpdater(db)
}

function createWindowWithTrayBehaviour(): BrowserWindow {
  const win = createMainWindow()
  if (messaging) attachWhatsAppView(win, messaging.connection.hooks)
  // 关闭窗口 = 缩到托盘；只有托盘「退出」才真正退出。
  win.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    win.hide()
  })
  win.on('closed', () => {
    mainWindow = null
  })
  return win
}

function showWindow(): void {
  if (!mainWindow) mainWindow = createWindowWithTrayBehaviour()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function quitApp(): void {
  quitting = true
  app.quit()
}

let storageFlushed = false
app.on('before-quit', (event) => {
  quitting = true
  if (storageFlushed) return
  // 先把 WhatsApp 的登录数据刷到磁盘再退出。
  event.preventDefault()
  storageFlushed = true
  flushWhatsAppStorage()
    .catch((error: unknown) => console.error('[whatsapp] 刷新存储失败：', error))
    .finally(() => app.quit())
})

app.on('will-quit', () => {
  tray?.destroy()
  tray = null
  messaging?.stop()
  messaging = null
  db?.close()
  db = null
})

// 窗口全部隐藏时保留托盘常驻，不退出。
app.on('window-all-closed', () => {})
