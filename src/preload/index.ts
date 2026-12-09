import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type ConnectionStatusView, type CreatorDeskApi } from './api'

/** 订阅主进程推送；回调只拿到数据，拿不到 event / ipcRenderer。 */
function listen<T>(channel: string, cb: (data: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, data: T): void => cb(data)
  ipcRenderer.on(channel, handler)
  return () => void ipcRenderer.removeListener(channel, handler)
}

// 只暴露白名单函数，不暴露 ipcRenderer 本身。
const api: CreatorDeskApi = {
  app: {
    info: () => ipcRenderer.invoke(IPC.appInfo)
  },
  settings: {
    get: (key) => ipcRenderer.invoke(IPC.settingsGet, key),
    set: (key, value) => ipcRenderer.invoke(IPC.settingsSet, key, value)
  },
  whatsapp: {
    setBounds: (bounds) => ipcRenderer.invoke(IPC.whatsappSetBounds, bounds)
  },
  connection: {
    status: () => ipcRenderer.invoke(IPC.connectionStatus),
    selfCheck: () => ipcRenderer.invoke(IPC.connectionSelfCheck),
    onStatus: (cb) => listen<ConnectionStatusView>(IPC.evtConnectionStatus, cb)
  },
  messages: {
    conversations: () => ipcRenderer.invoke(IPC.messagesConversations),
    list: (key) => ipcRenderer.invoke(IPC.messagesList, key),
    catchUp: () => ipcRenderer.invoke(IPC.messagesCatchUp),
    onChanged: (cb) => listen<null>(IPC.evtMessagesChanged, () => cb())
  }
}

contextBridge.exposeInMainWorld('api', api)
