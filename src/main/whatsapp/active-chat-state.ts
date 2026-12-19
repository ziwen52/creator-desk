/**
 * 主进程这一侧的「当前打开的对话」：收页面桥的 activeChat 事件（zod 校验，页面内容不可信），记下最新一条，通知界面。
 * 只读：助手栏据此切到对应的达人，不从 WhatsApp 页面里抓任何文字。
 */
import { z } from 'zod'
import type { ActiveChatView } from '../../contract'
import type { BridgeClient } from './bridge-client'

const activeChatSchema = z.object({
  chatId: z.string().max(200).nullable(),
  kind: z.enum(['none', 'personal', 'group', 'other']),
  phone: z.string().regex(/^\d{5,20}$/).nullable(),
  mode: z.enum(['event', 'poll', 'unavailable'])
})

const themeSchema = z.object({ theme: z.enum(['dark', 'light']) })
let theme: 'dark' | 'light' | null = null
const themeListeners = new Set<(t: 'dark' | 'light') => void>()

/** WhatsApp 当前的主题；null = 还不知道（界面跟随系统主题） */
export const pageTheme = (): 'dark' | 'light' | null => theme

export function onPageTheme(cb: (t: 'dark' | 'light') => void): () => void {
  themeListeners.add(cb)
  return () => void themeListeners.delete(cb)
}

let current: ActiveChatView = { chatId: null, kind: 'none', phone: null, mode: null }
const listeners = new Set<(v: ActiveChatView) => void>()

export const activeChat = (): ActiveChatView => current

export function onActiveChat(cb: (v: ActiveChatView) => void): () => void {
  listeners.add(cb)
  return () => void listeners.delete(cb)
}

function set(v: ActiveChatView): void {
  current = v
  listeners.forEach((cb) => cb(v))
}

/** 视图创建时绑定一次 */
export function bindActiveChat(client: BridgeClient): void {
  client.on('activeChat', (data) => {
    const r = activeChatSchema.safeParse(data)
    if (r.success) set(r.data)
  })
  client.on('theme', (data) => {
    const r = themeSchema.safeParse(data)
    if (!r.success || r.data.theme === theme) return
    theme = r.data.theme
    themeListeners.forEach((cb) => cb(r.data.theme))
  })
}

/** 页面重新加载：先清空（WPP 就绪后会重新报告） */
export function resetActiveChat(): void {
  set({ chatId: null, kind: 'none', phone: null, mode: current.mode })
}
