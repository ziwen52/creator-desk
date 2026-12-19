/**
 * 当前打开的对话：在 WhatsApp Web 主世界里运行（紧跟页面桥注入），只读，不做任何操作。
 * 先用 WPP.on('chat.active_chat')（wa-js 4.8.6 已核对）；订阅失败、或者自检发现事件没跟上（每 5 秒拿
 * WPP.chat.getActiveChat() 对一次）就改成每秒轮询一次。变化时发 activeChat 事件：对话标识、类型、号码、监听方式。
 *
 * installActiveChatWatch 通过 Function.prototype.toString 注入页面，函数体必须自包含（同 page-bridge.ts）。
 */

export type ActiveChatMode = 'event' | 'poll' | 'unavailable'

export interface ActiveChatHost {
  WPP?: { isReady?: boolean; on?: (event: string, cb: (...args: unknown[]) => void) => unknown; chat?: Record<string, unknown>; contact?: Record<string, unknown> }
  __creatorDeskActiveChat?: boolean
  location: { origin: string }
  postMessage(message: unknown, targetOrigin: string): void
  setInterval(cb: () => void, ms: number): unknown
  clearInterval(id: unknown): void
}

export function installActiveChatWatch(w: ActiveChatHost, tag: string): void {
  if (w.__creatorDeskActiveChat) return
  w.__creatorDeskActiveChat = true

  let mode: ActiveChatMode = 'event'
  let last: string | null | undefined
  let poller: unknown = null
  const idString = (x: unknown): string => {
    if (!x) return ''
    if (typeof x === 'string') return x
    const s = (x as { _serialized?: unknown })._serialized
    return typeof s === 'string' ? s : ''
  }
  const activeId = (): string | null => {
    const f = w.WPP?.chat?.['getActiveChat']
    if (typeof f !== 'function') return null
    try {
      const chat = (f as () => { id?: unknown } | null | undefined).call(w.WPP?.chat)
      return idString(chat?.id) || null
    } catch {
      return null
    }
  }
  const phoneOf = async (chatId: string): Promise<string | null> => {
    const direct = /^(\d+)@c\.us$/.exec(chatId)
    if (direct) return direct[1] ?? null
    if (!/@lid$/.test(chatId)) return null
    const f = w.WPP?.contact?.['getPnLidEntry']
    if (typeof f !== 'function') return null
    try {
      const entry = (await (f as (id: string) => Promise<{ phoneNumber?: unknown } | null>).call(w.WPP?.contact, chatId)) ?? null
      const pn = idString(entry?.phoneNumber)
      return pn ? (pn.split('@')[0] ?? null) : null
    } catch {
      return null
    }
  }
  const report = (chatId: string | null): void => {
    if (chatId === last) return
    last = chatId
    const kind = !chatId ? 'none' : /@g\.us$/.test(chatId) ? 'group' : /@(c\.us|lid)$/.test(chatId) ? 'personal' : 'other'
    void phoneOf(chatId ?? '').then((phone) => {
      if (last !== chatId) return // 已经又切换了
      w.postMessage({ tag, dir: 'evt', event: 'activeChat', data: { chatId, kind, phone, mode } }, w.location.origin)
    })
  }
  const startPolling = (): void => {
    if (poller !== null) return
    mode = typeof w.WPP?.chat?.['getActiveChat'] === 'function' ? 'poll' : 'unavailable'
    if (mode === 'poll') poller = w.setInterval(() => report(activeId()), 1000)
    last = undefined
    report(activeId())
  }

  const start = (): void => {
    try {
      if (typeof w.WPP?.on !== 'function') throw new Error('没有 WPP.on')
      w.WPP.on('chat.active_chat', (chat: unknown) => report(idString((chat as { id?: unknown } | null)?.id) || null))
    } catch {
      return startPolling()
    }
    report(activeId())
    // 自检：事件没跟上（和 getActiveChat 不一致两次）就改成轮询
    let misses = 0
    const check = w.setInterval(() => {
      if (poller !== null) return w.clearInterval(check)
      const id = activeId()
      misses = id !== last ? misses + 1 : 0
      if (misses >= 2) {
        w.clearInterval(check)
        startPolling()
      }
    }, 5000)
  }

  const wait = w.setInterval(() => {
    if (w.WPP?.isReady) {
      w.clearInterval(wait)
      start()
    }
  }, 500)
}
