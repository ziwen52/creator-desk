/**
 * 装配：真实连接 + 消息同步（实时入库、启动和每 30 分钟补抓），并把状态变化推给界面。
 */
import type { BrowserWindow } from 'electron'
import type { Clock } from '../core/clock'
import type { Db } from '../core/db'
import { CATCH_UP_INTERVAL_MS, createMessageSync, type MessageSync, type MessageSyncOptions } from '../core/messages'
import { IPC } from '../preload/api'
import { createRealConnection, type RealConnection } from './whatsapp/real-connection'
import { statusView } from './whatsapp/self-check'

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export interface Messaging {
  connection: RealConnection
  messageSync: MessageSync
  stop(): void
}

export function startMessaging(
  db: Db,
  clock: Clock,
  getWindow: () => BrowserWindow | null,
  /** 新消息入库后、LID 换算出手机号后（交给流程引擎） */
  hooks: Pick<MessageSyncOptions, 'onStored' | 'onPhoneResolved'> = {}
): Messaging {
  const push = (channel: string, data: unknown): void => {
    const win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(channel, data)
  }
  const log = (msg: string, err?: unknown): void => {
    // 只记录状态和错误说明，不记录消息内容和号码
    if (err === undefined) console.info(`[whatsapp] ${msg}`)
    else console.warn(`[whatsapp] ${msg}：${errorText(err)}`)
  }

  const connection = createRealConnection(clock, log)
  connection.onStatus(() => push(IPC.evtConnectionStatus, statusView(connection)))

  const messageSync = createMessageSync({
    db,
    clock,
    connection,
    onChange: () => push(IPC.evtMessagesChanged, null),
    ...hooks,
    onError: (context, error) => log(context, error)
  })
  messageSync.start()

  const runCatchUp = (): void => {
    messageSync
      .catchUp()
      .then((r) => {
        if (!r.skipped) log(`补抓完成：${r.phones} 个号码，新增 ${r.inserted} 条，失败 ${r.errors.length} 个`)
      })
      .catch((error: unknown) => log('补抓失败', error))
  }
  // 启动后：连接变为「已连接」时 messageSync 会自动补抓一次；之后每 30 分钟一次
  const timer = setInterval(runCatchUp, CATCH_UP_INTERVAL_MS)

  return {
    connection,
    messageSync,
    stop() {
      clearInterval(timer)
      messageSync.stop()
    }
  }
}
