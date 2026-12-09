import { app, ipcMain } from 'electron'
import { z } from 'zod'
import type { Clock } from '../core/clock'
import { getSchemaVersion, getSetting, setSetting, settingKeySchema, type Db } from '../core/db'
import { listConversations, listMessages, type MessageSync } from '../core/messages'
import { IPC, type AppInfo } from '../preload/api'
import { dataDir, dbFile } from './paths'
import type { RealConnection } from './whatsapp/real-connection'
import { runSelfCheck, statusView } from './whatsapp/self-check'
import { setWhatsAppViewBounds } from './whatsapp/view'

const pixel = z.number().int().min(0).max(20_000)
const viewBoundsSchema = z.object({ x: pixel, y: pixel, width: pixel, height: pixel }).nullable()
const conversationKeySchema = z.string().min(1).max(200)

export interface IpcDeps {
  db: Db
  clock: Clock
  connection: RealConnection
  messageSync: MessageSync
}

/** 所有来自界面的参数都先用 zod 校验，不信任渲染进程。 */
export function registerIpc({ db, clock, connection, messageSync }: IpcDeps): void {
  ipcMain.handle(IPC.appInfo, (): AppInfo => ({
    version: app.getVersion(),
    isDev: !app.isPackaged,
    dataDir: dataDir(),
    dbFile: dbFile(),
    schemaVersion: getSchemaVersion(db)
  }))

  ipcMain.handle(IPC.settingsGet, (_e, key: unknown) => getSetting(db, settingKeySchema.parse(key)))

  ipcMain.handle(IPC.settingsSet, (_e, key: unknown, value: unknown) => {
    const parsedValue = z.json().parse(value)
    setSetting(db, clock, settingKeySchema.parse(key), parsedValue)
  })

  ipcMain.handle(IPC.whatsappSetBounds, (_e, bounds: unknown) => {
    setWhatsAppViewBounds(viewBoundsSchema.parse(bounds))
  })

  ipcMain.handle(IPC.connectionStatus, () => statusView(connection))
  ipcMain.handle(IPC.connectionSelfCheck, () => runSelfCheck(connection, clock.now()))

  ipcMain.handle(IPC.messagesConversations, () => listConversations(db))
  ipcMain.handle(IPC.messagesList, (_e, key: unknown) => listMessages(db, conversationKeySchema.parse(key)))
  ipcMain.handle(IPC.messagesCatchUp, () => messageSync.catchUp())
}
