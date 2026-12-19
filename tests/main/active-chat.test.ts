/** 当前打开的对话：事件可用时用事件，不可用 / 没跟上时每秒轮询；群聊、陌生号码只报告类型。号码一律虚构。 */
import { describe, expect, it } from 'vitest'
import { BRIDGE_TAG } from '../../src/main/whatsapp/config'
import { installActiveChatWatch, type ActiveChatHost } from '../../src/main/whatsapp/active-chat'

const injected = new Function(`return (${installActiveChatWatch.toString()})`)() as typeof installActiveChatWatch
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

function makeHost(opts: { noEvent?: boolean } = {}) {
  const posted: Record<string, unknown>[] = []
  const timers = new Map<number, { cb: () => void; ms: number }>()
  let seq = 0
  let active: string | null = null
  let onActive: ((chat: unknown) => void) | null = null
  const host: ActiveChatHost = {
    WPP: {
      isReady: true,
      on: (name: string, cb: (...a: unknown[]) => void) => {
        if (opts.noEvent) throw new Error('unknown event')
        if (name === 'chat.active_chat') onActive = cb
      },
      chat: { getActiveChat: () => (active ? { id: { _serialized: active } } : undefined) },
      contact: { getPnLidEntry: async () => ({ phoneNumber: { _serialized: '15550009@c.us' } }) }
    },
    location: { origin: 'https://web.whatsapp.com' },
    postMessage: (m) => posted.push(m as Record<string, unknown>),
    setInterval: (cb, ms) => (timers.set(++seq, { cb, ms }), seq),
    clearInterval: (id) => void timers.delete(id as number)
  }
  injected(host, BRIDGE_TAG)
  const run = (ms: number): void => [...timers.values()].filter((t) => t.ms === ms).forEach((t) => t.cb())
  run(500) // WPP 已就绪
  const events = () => posted.map((p) => p['data'] as { chatId: string | null; kind: string; phone: string | null; mode: string })
  return {
    events,
    open: async (id: string | null, fire = true) => {
      active = id
      if (fire) onActive?.(id ? { id: { _serialized: id } } : null)
      await flush()
    },
    run,
    hasPoller: () => [...timers.values()].some((t) => t.ms === 1000)
  }
}

describe('当前打开的对话', () => {
  it('用切换事件：个人对话带号码，LID 换算号码，群聊只报类型', async () => {
    const h = makeHost()
    await h.open('15550001@c.us')
    await h.open('8877@lid')
    await h.open('123-456@g.us')
    expect(h.events().slice(-3)).toEqual([
      { chatId: '15550001@c.us', kind: 'personal', phone: '15550001', mode: 'event' },
      { chatId: '8877@lid', kind: 'personal', phone: '15550009', mode: 'event' },
      { chatId: '123-456@g.us', kind: 'group', phone: null, mode: 'event' }
    ])
    expect(h.hasPoller()).toBe(false)
  })

  it('同一个对话不重复报告', async () => {
    const h = makeHost()
    await h.open('15550001@c.us')
    await h.open('15550001@c.us')
    expect(h.events().filter((e) => e.chatId === '15550001@c.us')).toHaveLength(1)
  })

  it('订阅事件失败：改成每秒轮询', async () => {
    const h = makeHost({ noEvent: true })
    expect(h.hasPoller()).toBe(true)
    await h.open('15550002@c.us', false)
    h.run(1000)
    await flush()
    expect(h.events().at(-1)).toEqual({ chatId: '15550002@c.us', kind: 'personal', phone: '15550002', mode: 'poll' })
  })

  it('自检：事件没跟上（连续两次和当前对话不一致）就改成轮询', async () => {
    const h = makeHost()
    await h.open('15550003@c.us', false)
    h.run(5000)
    h.run(5000)
    await flush()
    expect(h.hasPoller()).toBe(true)
    expect(h.events().at(-1)).toMatchObject({ chatId: '15550003@c.us', mode: 'poll' })
  })
})

describe('WhatsApp 主题', () => {
  it('读 body 的 dark class，变化时才报告；只读，不改页面', async () => {
    const { installThemeWatch } = await import('../../src/main/whatsapp/page-theme')
    const run = new Function(`return (${installThemeWatch.toString()})`)() as typeof installThemeWatch
    const classes = new Set<string>(['dark'])
    const posted: unknown[] = []
    let observed: (() => void) | null = null
    let tick: (() => void) | null = null
    const holder = { classList: { contains: (n: string) => classes.has(n) } }
    run(
      {
        location: { origin: 'https://web.whatsapp.com' },
        postMessage: (m) => posted.push((m as { data: unknown }).data),
        document: { body: holder, documentElement: { classList: { contains: () => false } } },
        MutationObserver: class {
          constructor(cb: () => void) {
            observed = cb
          }
          observe(): void {}
        },
        setInterval: (cb) => ((tick = cb), 1)
      },
      BRIDGE_TAG
    )
    classes.delete('dark')
    ;(observed as (() => void) | null)?.()
    ;(tick as (() => void) | null)?.()
    expect(posted).toEqual([{ theme: 'dark' }, { theme: 'light' }])
  })
})
