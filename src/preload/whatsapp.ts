/// <reference lib="dom" />
/**
 * WhatsApp 视图的 preload（隔离世界）。只做转发：
 * - 主进程的请求 → window.postMessage 给页面桥；
 * - 页面桥带固定标识的响应 / 事件 → 主进程。
 * 不用 contextBridge 暴露任何东西，页面拿不到 Node 或 ipc 能力。
 */
import { ipcRenderer } from 'electron'

// 与 src/main/whatsapp/config.ts 的 BRIDGE_TAG 保持一致（preload 不引用主进程代码）
const TAG = '__CREATOR_DESK_BRIDGE_V1__'
const ORIGIN = 'https://web.whatsapp.com'

ipcRenderer.on('wa-bridge:request', (_event, message: unknown) => {
  if (!message || typeof message !== 'object') return
  if (window.location.origin !== ORIGIN) return
  window.postMessage({ ...(message as Record<string, unknown>), tag: TAG, dir: 'req' }, ORIGIN)
})

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  if (event.source !== window || event.origin !== ORIGIN) return
  const data = event.data as { tag?: unknown; dir?: unknown } | null
  if (!data || data.tag !== TAG || (data.dir !== 'res' && data.dir !== 'evt')) return
  ipcRenderer.send('wa-bridge:message', data)
})
