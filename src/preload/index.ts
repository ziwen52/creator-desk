import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type CreatorDeskApi } from './api'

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
    selfCheck: () => ipcRenderer.invoke(IPC.connectionSelfCheck)
  }
}

contextBridge.exposeInMainWorld('api', api)
