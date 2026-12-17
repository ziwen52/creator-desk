import { join } from 'node:path'
import { app, BrowserWindow, session } from 'electron'
import { systemClock } from '../core/clock'
import { openDatabase, type Db } from '../core/db'
import { getAiSettings, saveAiSettings } from '../core/ai'
import { listAttention } from '../core/flow'
import { startAiRunner, type AiRunner } from './ai-runner'
import { registerAiIpc } from './ipc-ai'
import { startMessaging, type Messaging } from './messaging'
import { startFlowRunner, type FlowRunner } from './flow-runner'
import { registerCreatorsIpc } from './ipc-creators'
import { registerFlowIpc } from './ipc-flow'
import { registerOutboxIpc } from './ipc-outbox'
import { registerSettingsIpc } from './ipc-settings'
import { startOutboxRunner, type OutboxRunner } from './outbox-runner'
import { configureDataDir, dataDir, dbFile } from './paths'
import { registerIpc } from './ipc'
import { createTray, type AppTray } from './tray'
import { initUpdater } from './updater'
import { registerUpdateIpc } from './ipc-update'
import type { UpdateControl } from './update-control'
import { countByStatus } from '../core/outbox'
import { createMainWindow } from './window'
import { IPC } from '../preload/api'
import { attachWhatsAppView, flushWhatsAppStorage } from './whatsapp/view'

configureDataDir() // 必须在 ready 之前

let mainWindow: BrowserWindow | null = null
let tray: AppTray | null = null
let db: Db | null = null
let messaging: Messaging | null = null
let runner: OutboxRunner | null = null
let flow: FlowRunner | null = null
let aiRunner: AiRunner | null = null
let updates: UpdateControl | null = null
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

  const push = (channel: string, data: unknown): void => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, data)
  }
  // 流程引擎先建好：消息同步和发件箱都要把事件交给它
  const flowRunner = startFlowRunner({ db, clock: systemClock, push, show: showWindow, onChange: () => tray?.refresh() })
  flow = flowRunner
  // AI 接在流程引擎上（AiHooks）：新消息先交给流程（建档、推进），再交给 AI
  const ai = startAiRunner({ ctx: flowRunner.ctx, clock: systemClock })
  aiRunner = ai
  messaging = startMessaging(db, systemClock, () => mainWindow, {
    onStored: (msg, capturedBy) => {
      flowRunner.engine.onStored(msg, capturedBy)
      try {
        ai.service.onIncoming(msg, capturedBy)
      } catch (error) {
        console.warn('[ai] 处理新消息出错：', error instanceof Error ? error.message : String(error))
      }
    },
    onPhoneResolved: (chatId, phone) => flowRunner.engine.onPhoneResolved(chatId, phone)
  })
  registerIpc({ db, clock: systemClock, connection: messaging.connection, messageSync: messaging.messageSync })

  const imagesDir = join(dataDir(), 'images')
  const changed = (): void => {
    push(IPC.evtCreatorsChanged, null)
    push(IPC.evtOutboxChanged, null)
  }
  runner = startOutboxRunner({
    db,
    clock: systemClock,
    connection: messaging.connection,
    imagesDir,
    push,
    onStopChange: () => tray?.refresh(),
    onSent: (task) => {
      flowRunner.engine.onSent(task)
      try {
        ai.service.onSent(task)
      } catch (error) {
        console.warn('[ai] 应用草稿建议出错：', error instanceof Error ? error.message : String(error))
      }
    },
    preSendCheck: (task) => ai.service.checkBeforeSend(task)
  })
  registerCreatorsIpc({ db, clock: systemClock, getWindow: () => mainWindow, changed, flow: flowRunner.ctx, forgetAi: (id) => ai.service.forget(id) })
  registerFlowIpc(flowRunner.ctx)
  registerOutboxIpc({ db, clock: systemClock, imagesDir, runner, changed })
  registerSettingsIpc({ db, clock: systemClock, runner, changed })
  registerAiIpc({ db, clock: systemClock, ctx: flowRunner.ctx, ai, onEnabledChange: () => tray?.refresh() })

  mainWindow = createWindowWithTrayBehaviour()
  const r = runner
  tray = createTray({
    open: showWindow,
    quit: quitApp,
    stop: () => r.stop('托盘急停'),
    resume: () => r.resume(),
    isStopped: () => r.isStopped(),
    aiEnabled: () => (db ? getAiSettings(db).enabled : false),
    attentionCount: () => (db ? listAttention(db).length : 0),
    updateReady: () => {
      const s = updates?.state()
      return s && (s.phase === 'ready' || s.phase === 'waiting_send') ? s.version : null
    },
    installUpdate: () => updates?.install(),
    toggleAi: () => {
      if (!db) return
      const on = !getAiSettings(db).enabled
      saveAiSettings(db, systemClock, { enabled: on })
      console.info(`[ai] 托盘：AI 总开关 → ${on ? '开' : '关'}`)
      flowRunner.ctx.onChange?.()
      push(IPC.evtFlowChanged, null)
    }
  })
  const d = db
  const updateView = registerUpdateIpc({ db, clock: systemClock, control: () => updates })
  updates = initUpdater({
    db,
    // 正在发送时不重启：等这条发完
    isSending: () => countByStatus(d).sending > 0,
    onState: () => {
      push(IPC.evtUpdateState, updateView())
      tray?.refresh()
    },
    beforeInstall: () => {
      quitting = true
    }
  })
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
  updates?.dispose()
  updates = null
  tray?.destroy()
  tray = null
  runner?.dispose()
  runner = null
  aiRunner?.dispose()
  aiRunner = null
  flow?.dispose()
  flow = null
  messaging?.stop()
  messaging = null
  db?.close()
  db = null
})

// 窗口全部隐藏时保留托盘常驻，不退出。
app.on('window-all-closed', () => {})
