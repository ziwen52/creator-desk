import { describe, expect, it } from 'vitest'
import { BRIDGE_REQUIREMENTS, BRIDGE_TAG } from '../../src/main/whatsapp/config'
import { installPageBridge, type BridgeHost } from '../../src/main/whatsapp/page-bridge'

// 号码一律虚构
const PHONE = '15550001'
const LID = '9988@lid'

type Listener = (...args: unknown[]) => void

/** 按注入页面时的方式（源码字符串）重建函数，确认它不依赖外部变量 */
const injected = new Function(`return (${installPageBridge.toString()})`)() as typeof installPageBridge

function makeHost(overrides: { lidPhone?: string | null; omit?: string[]; realTimers?: boolean; chat?: Record<string, (...a: unknown[]) => unknown> } = {}) {
  const posted: Record<string, unknown>[] = []
  const listeners = new Map<string, Listener[]>()
  let onMessage: ((e: { source: unknown; data: unknown }) => void) | null = null
  let tick: (() => void) | null = null
  const calls: { fn: string; args: unknown[] }[] = []
  const rec = (fn: string, impl: (...a: unknown[]) => unknown) => (...args: unknown[]) => {
    calls.push({ fn, args })
    return impl(...args)
  }
  const wpp: Record<string, Record<string, unknown> | unknown> = {
    isReady: true,
    version: '4.8.6',
    on: (name: string, cb: Listener) => listeners.set(name, [...(listeners.get(name) ?? []), cb]),
    chat: {
      sendTextMessage: rec('sendTextMessage', async () => ({ id: { _serialized: 'true_x_1' }, ack: 1 })),
      sendFileMessage: rec('sendFileMessage', async () => ({ id: { _serialized: 'true_x_2' }, ack: 1 })),
      getMessages: rec('getMessages', async () => [
        { id: { _serialized: 'm1', fromMe: false, remote: LID }, t: 100, type: 'chat', body: '你好' },
        { id: { _serialized: 'm2', fromMe: true, remote: LID }, t: 200, type: 'image', body: 'base64…', caption: '图', filename: 'a.jpg' }
      ]),
      // 图片：small 3 字节；big 声明 11MB（不该下载）
      getMessageById: rec('getMessageById', async (id: unknown) => ({ size: id === 'big' ? 11 * 1024 * 1024 : 3 })),
      downloadMedia: rec('downloadMedia', async () => ({ size: 3, type: 'image/png', arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer })),
      ...Object.fromEntries(Object.entries(overrides.chat ?? {}).map(([k, f]) => [k, rec(k, f)]))
    },
    contact: {
      queryExists: rec('queryExists', async (id: unknown) => (String(id).startsWith(PHONE) ? { wid: { _serialized: `${PHONE}@c.us` } } : null)),
      getPnLidEntry: rec('getPnLidEntry', async () => {
        if (overrides.lidPhone === null) throw new Error('not found')
        return { phoneNumber: { _serialized: `${overrides.lidPhone ?? PHONE}@c.us` } }
      })
    },
    conn: {
      getStreamData: () => ({ mode: 'MAIN', info: 'NORMAL' }),
      isAuthenticated: () => true
    }
  }
  for (const path of overrides.omit ?? []) {
    const [, ns, fn] = path.split('.')
    delete (wpp[ns!] as Record<string, unknown>)[fn!]
  }
  const host: BridgeHost = {
    WPP: wpp as BridgeHost['WPP'],
    location: { origin: 'https://web.whatsapp.com' },
    postMessage: (m) => posted.push(m as Record<string, unknown>),
    addEventListener: (_t, cb) => (onMessage = cb),
    setInterval: (cb) => {
      // 第一个定时器是等 WPP 就绪；之后的（等 ack）马上到点
      if (tick && overrides.realTimers) return setTimeout(cb, 0)
      return (tick = cb), 1
    },
    clearInterval: () => {},
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    Blob: class {
      constructor(readonly parts: Uint8Array[], readonly options: { type: string }) {}
    } as unknown as BridgeHost['Blob'],
    document: { title: 'WhatsApp' }
  }
  injected(host, BRIDGE_TAG, BRIDGE_REQUIREMENTS)
  ;(tick as (() => void) | null)?.() // WPP 已就绪：订阅事件（tick 在回调里赋值，TS 推断不出来）

  let seq = 0
  const request = async (method: string, params: Record<string, unknown> = {}) => {
    const id = ++seq
    onMessage!({ source: host, data: { tag: BRIDGE_TAG, dir: 'req', id, method, params } })
    for (let i = 0; i < 20; i++) {
      const res = posted.find((p) => p['dir'] === 'res' && p['id'] === id)
      if (res) return res
      await new Promise((r) => setTimeout(r, 0))
    }
    throw new Error('没有响应')
  }
  const fire = (name: string, ...args: unknown[]) => listeners.get(name)?.forEach((cb) => cb(...args))
  const events = (name: string) => posted.filter((p) => p['dir'] === 'evt' && p['event'] === name).map((p) => p['data'])
  const flush = () => new Promise((r) => setTimeout(r, 0))
  return { host, posted, request, fire, events, calls, flush, send: (data: unknown, source: unknown = host) => onMessage!({ source, data }) }
}

describe('页面桥', () => {
  it('函数和事件齐全时 missing 为空，并订阅了全部事件', async () => {
    const h = makeHost()
    const res = await h.request('status')
    expect(res).toMatchObject({ ok: true })
    const status = res['result'] as { missing: string[]; subscribed: boolean; events: Record<string, unknown>; streamMode: string; editEvents: boolean }
    expect(status.missing).toEqual([])
    expect(status.subscribed).toBe(true)
    // 必需的事件 + 可选的「编辑消息」
    expect(Object.keys(status.events).sort()).toEqual([...BRIDGE_REQUIREMENTS.events, 'chat.msg_edited'].sort())
    expect(status.editEvents).toBe(true)
    expect(status.streamMode).toBe('MAIN')
  })

  it('缺少要用的函数时报告出来', async () => {
    const h = makeHost({ omit: ['WPP.contact.getPnLidEntry', 'WPP.chat.sendFileMessage'] })
    const status = (await h.request('status'))['result'] as { missing: string[] }
    expect(status.missing).toEqual(['WPP.chat.sendFileMessage', 'WPP.contact.getPnLidEntry'])
  })

  it('新消息事件：只有 LID 时换算出手机号；自己发出的方向为 out', async () => {
    const h = makeHost()
    h.fire('chat.new_message', { id: { _serialized: 'a1', fromMe: false, remote: LID }, t: 1700, type: 'chat', body: 'hi' })
    h.fire('chat.new_message', { id: { _serialized: 'a2', fromMe: true, remote: `${PHONE}@c.us` }, t: 1800, type: 'chat', body: '手机上发的' })
    await h.flush()
    // LID 换算是异步的，顺序可能不同
    const byId = (h.events('message') as { id: string }[]).sort((a, b) => a.id.localeCompare(b.id))
    expect(byId).toEqual([
      { id: 'a1', chatId: LID, phone: PHONE, direction: 'in', at: 1_700_000, type: 'chat', text: 'hi', mediaFileName: null, ack: null, edited: false },
      { id: 'a2', chatId: `${PHONE}@c.us`, phone: PHONE, direction: 'out', at: 1_800_000, type: 'chat', text: '手机上发的', mediaFileName: null, ack: null, edited: false }
    ])
    const status = (await h.request('status'))['result'] as { events: Record<string, { count: number; fromMe: number }> }
    expect(status.events['chat.new_message']).toMatchObject({ count: 2, fromMe: 1 })
  })

  it('LID 换算失败时手机号为 null，消息照样转发', async () => {
    const h = makeHost({ lidPhone: null })
    h.fire('chat.new_message', { id: { _serialized: 'a1', fromMe: false, remote: LID }, t: 1, type: 'chat', body: 'x' })
    await h.flush()
    expect(h.events('message')[0]).toMatchObject({ id: 'a1', chatId: LID, phone: null })
  })

  it('群聊、广播消息不转发', async () => {
    const h = makeHost()
    h.fire('chat.new_message', { id: { _serialized: 'g', fromMe: false, remote: '1-2@g.us' }, t: 1, type: 'chat', body: 'x' })
    h.fire('chat.new_message', { id: { _serialized: 's', fromMe: false, remote: 'status@broadcast' }, t: 1, type: 'chat', body: 'x' })
    await h.flush()
    expect(h.events('message')).toEqual([])
  })

  it('系统提示（加密提示、商家提示等）不转发，单独计数', async () => {
    const h = makeHost()
    // 实测：新开对话时 WhatsApp 会插入 e2e_notification 和 notification_template 两条
    h.fire('chat.new_message', { id: { _serialized: 's1', fromMe: false, remote: LID }, t: 1, type: 'e2e_notification', body: '' })
    h.fire('chat.new_message', { id: { _serialized: 's2', fromMe: false, remote: LID }, t: 1, type: 'notification_template', body: '' })
    h.fire('chat.new_message', { id: { _serialized: 'r1', fromMe: false, remote: LID }, t: 2, type: 'image', caption: '' })
    h.fire('chat.new_message', { id: { _serialized: 'r2', fromMe: false, remote: LID }, t: 3, type: 'chat', body: 'Hello' })
    await h.flush()
    expect((h.events('message') as { id: string }[]).map((m) => m.id).sort()).toEqual(['r1', 'r2'])
    const status = (await h.request('status'))['result'] as { events: Record<string, { count: number; system: number }> }
    expect(status.events['chat.new_message']).toMatchObject({ count: 4, system: 2 })
  })

  it('连接状态变化时推送 stream 事件', () => {
    const h = makeHost()
    h.fire('conn.stream_mode_changed', 'TOS_BLOCK')
    expect(h.events('stream').at(-1)).toEqual({ mode: 'MAIN', info: 'NORMAL', authenticated: true })
  })

  it('发文字时关闭链接预览和自动已读，未注册的号码返回 NOT_REGISTERED', async () => {
    const h = makeHost()
    expect((await h.request('sendText', { phone: PHONE, text: '你好' }))['result']).toMatchObject({ id: 'true_x_1', ack: 1, result: null, mediaStage: null })
    expect(h.calls.find((c) => c.fn === 'sendTextMessage')?.args).toEqual([
      `${PHONE}@c.us`,
      '你好',
      { linkPreview: false, markIsRead: false, waitForAck: true }
    ])
    expect((await h.request('sendText', { phone: '15559999', text: 'x' }))['result']).toEqual({ error: 'NOT_REGISTERED' })
    expect((await h.request('checkNumber', { phone: '15559999' }))['result']).toBe('not_registered')
  })

  it('发图片：返回时还在上传（ack 0）就继续等，直到 WhatsApp 确认已发出；过程写进 trace', async () => {
    const seen = [{ ack: 0, stage: 'UPLOADING' }, { ack: 0, stage: 'UPLOADING' }, { ack: 1, stage: 'RESOLVED' }]
    let i = 0
    const h = makeHost({
      realTimers: true,
      chat: {
        sendFileMessage: async () => ({ id: { _serialized: 'true_x_2' }, ack: 0 }),
        getMessageById: async () => {
          const s = seen[Math.min(i++, seen.length - 1)]!
          return { ack: s.ack, mediaData: { mediaStage: s.stage } }
        }
      }
    })
    const r = (await h.request('sendImage', { phone: PHONE, base64: 'AQID', mimetype: 'image/png', filename: 'a.png', caption: '' }))['result'] as Record<string, unknown>
    expect(r).toMatchObject({ id: 'true_x_2', ack: 1, mediaStage: 'RESOLVED' })
    expect(i).toBe(3)
    expect((r['trace'] as string[]).join()).toContain('UPLOADING')
  })

  it('发图片：上传失败马上返回失败，不等到超时', async () => {
    const h = makeHost({
      realTimers: true,
      chat: { sendFileMessage: async () => ({ id: { _serialized: 'true_x_2' }, ack: 0 }), getMessageById: async () => ({ ack: 0, mediaData: { mediaStage: 'ERROR_UNKNOWN' } }) }
    })
    const r = (await h.request('sendImage', { phone: PHONE, base64: 'AQID', mimetype: 'image/png', filename: 'a.png', caption: '' }))['result']
    expect(r).toMatchObject({ ack: 0, mediaStage: 'ERROR_UNKNOWN' })
  })

  it('读消息：按号码拉取的消息直接带上手机号，图片只取说明文字', async () => {
    const h = makeHost({ lidPhone: null })
    const list = (await h.request('getMessages', { phone: PHONE, limit: 50 }))['result'] as Record<string, unknown>[]
    expect(list.map((m) => [m['id'], m['phone'], m['direction'], m['text'], m['mediaFileName']])).toEqual([
      ['m1', PHONE, 'in', '你好', null],
      ['m2', PHONE, 'out', '图', 'a.jpg']
    ])
  })

  it('下载图片：返回 base64；先看大小，超过上限不下载；没有下载函数时报不可用', async () => {
    const h = makeHost()
    const ok = (await h.request('downloadMedia', { id: 'small', maxBytes: 10 * 1024 * 1024 }))['result']
    expect(ok).toEqual({ base64: Buffer.from([1, 2, 3]).toString('base64'), mimetype: 'image/png' })
    const big = (await h.request('downloadMedia', { id: 'big', maxBytes: 10 * 1024 * 1024 }))['result']
    expect(big).toEqual({ error: 'too_large', size: 11 * 1024 * 1024 })
    expect(h.calls.filter((c) => c.fn === 'downloadMedia')).toHaveLength(1)
    expect(((await h.request('status'))['result'] as { mediaDownload: boolean }).mediaDownload).toBe(true)
    const none = makeHost({ omit: ['WPP.chat.downloadMedia'] })
    expect((await none.request('downloadMedia', { id: 'small', maxBytes: 100 }))['result']).toMatchObject({ error: 'unavailable' })
    expect(((await none.request('status'))['result'] as { mediaDownload: boolean }).mediaDownload).toBe(false)
  })

  it('只处理带固定标识、来自本页面的请求', async () => {
    const h = makeHost()
    const before = h.posted.length
    h.send({ dir: 'req', id: 1, method: 'status' })
    h.send({ tag: 'OTHER', dir: 'req', id: 2, method: 'status' })
    h.send({ tag: BRIDGE_TAG, dir: 'req', id: 3, method: 'status' }, {})
    await h.flush()
    expect(h.posted.length).toBe(before)
    expect((await h.request('nope'))).toMatchObject({ ok: false, error: '未知方法：nope' })
  })
})
