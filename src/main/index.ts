import { join } from 'node:path'
import { app, BrowserWindow, session } from 'electron'
import { systemClock } from '../core/clock'
import { bindCreatorChanges } from '../core/creators'
import { openDatabase, type Db } from '../core/db'
import { getAiSettings, saveAiSettings, settleAiSuggestions, subscribeAi } from '../core/ai'
import { createEventBus } from '../core/events'
import { listAttention, migrateNotRegistered, settleSuggestions, subscribeFlow } from '../core/flow'
import { startAiRunner, type AiRunner } from './ai-runner'
import { startMessaging, type Messaging } from './messaging'
import { startFlowRunner, type FlowRunner } from './flow-runner'
import { startOutboxRunner, type OutboxRunner } from './outbox-runner'
import { configureDataDir, dataDir, dbFile } from './paths'
import { registerAllIpc } from './ipc'
import { pushTo } from './ipc/handle'
import { createTray, type AppTray } from './tray'
import { initUpdater } from './updater'
import type { UpdateControl } from './update-control'
import { countByStatus } from '../core/outbox'
import { createMainWindow } from './window'
import { installLogBuffer } from './log-buffer'
import { contract } from '../contract'
import { attachWhatsAppView, flushWhatsAppStorage } from './whatsapp/view'
import { onActiveChat, onPageTheme } from './whatsapp/active-chat-state'

installLogBuffer() // 记下运行日志，「关于与诊断 → 导出日志」用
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

  const push = pushTo(() => mainWindow?.webContents ?? null)
  // 下层（消息同步、发件箱）只发事件；上层按顺序订阅：流程引擎先（建档、推进），AI 后
  const events = createEventBus()
  const flowRunner = startFlowRunner({ db, clock: systemClock, push, show: showWindow, onChange: () => tray?.refresh() })
  flow = flowRunner
  subscribeFlow(events, flowRunner.engine)
  // AI 接在流程引擎上（AiHooks）
  // 对方发来的图片（跟 AI 记录保留天数一致，到期清理）
  const mediaDir = join(dataDir(), 'media')
  const ai = startAiRunner({ ctx: flowRunner.ctx, clock: systemClock, mediaDir, push })
  aiRunner = ai
  subscribeAi(events, ai.service)
  // 达人资料的所有修改都从 creators 的一个出口发出，待办据此作废过时的建议；启动时把以前留下的清理一次
  bindCreatorChanges(db, (e) => events.emit('creator.changed', e))
  const stale = settleSuggestions(flowRunner.ctx) + settleAiSuggestions(flowRunner.ctx)
  console.info(`[flow] 启动清理：${stale} 条已经处理过或重复的待确认建议`)
  const moved = migrateNotRegistered(flowRunner.ctx)
  if (moved) console.info(`[flow] 升级整理：${moved.marked} 位以前因号码未注册发送失败的达人改为「未注册」，${moved.needCheck} 位可能缺了 +1，放进「需要你处理」`)
  messaging = startMessaging(db, systemClock, () => mainWindow, {
    onStored: (msg, capturedBy) => events.emit('message.stored', { msg, capturedBy }),
    onPhoneResolved: (chatId, phone) => events.emit('phone.resolved', { chatId, phone }),
    onEdited: (msg, capturedBy) => events.emit('message.edited', { msg, capturedBy }),
    media: { dir: mediaDir, onReady: (msg) => events.emit('media.ready', { msg }) }
  })

  // WhatsApp 里切换对话：助手栏跟着切到这位达人
  onActiveChat((v) => push(contract.whatsapp.onActiveChat, v))
  onPageTheme((t) => push(contract.whatsapp.onTheme, t))

  const imagesDir = join(dataDir(), 'images')
  const changed = (): void => {
    push(contract.creators.onChanged, undefined)
    push(contract.outbox.onChanged, undefined)
  }
  runner = startOutboxRunner({
    db,
    clock: systemClock,
    connection: messaging.connection,
    imagesDir,
    push,
    onStopChange: () => tray?.refresh(),
    onSent: (task) => events.emit('outbox.sent', { task }),
    onNotRegistered: (task) => events.emit('outbox.not_registered', { task }),
    preSendCheck: (task) => ai.service.checkBeforeSend(task)
  })
  const updateView = registerAllIpc({
    db,
    clock: systemClock,
    imagesDir,
    mediaDir,
    getWindow: () => mainWindow,
    changed,
    messaging,
    runner,
    flow: flowRunner.ctx,
    ai,
    onAiEnabledChange: () => tray?.refresh(),
    updates: () => updates
  })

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
      push(contract.flow.onChanged, undefined)
    }
  })
  const d = db
  updates = initUpdater({
    db,
    // 正在发送时不重启：等这条发完
    isSending: () => countByStatus(d).sending > 0,
    onState: () => {
      push(contract.onUpdateState, updateView())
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
