import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { contract } from '../contract'
import { isDef, type ContractTree } from '../contract/define'
import type { CreatorDeskApi } from './api'

/** 订阅主进程推送；回调只拿到数据，拿不到 event / ipcRenderer。没有数据的推送（「变了」）回调不带参数。 */
function listen(channel: string, cb: (data?: unknown) => void): () => void {
  const handler = (_e: IpcRendererEvent, data: unknown): void => (data === undefined || data === null ? cb() : cb(data))
  ipcRenderer.on(channel, handler)
  return () => void ipcRenderer.removeListener(channel, handler)
}

/** 按契约生成 api：调用 → ipcRenderer.invoke（只转发契约里的参数个数），推送 → 订阅 */
function build(tree: ContractTree): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(tree)) {
    if (!isDef(value)) out[key] = build(value)
    else if (value.kind === 'call') {
      const { channel, arity } = value
      out[key] = (...args: unknown[]) => ipcRenderer.invoke(channel, ...args.slice(0, arity))
    } else {
      const { channel } = value
      out[key] = (cb: (data?: unknown) => void) => listen(channel, cb)
    }
  }
  return out
}

// 只暴露契约里的函数，不暴露 ipcRenderer 本身。
const api = build(contract) as unknown as CreatorDeskApi

contextBridge.exposeInMainWorld('api', api)
