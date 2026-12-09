import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import {
  ConnectionError,
  createFakeConnection,
  deriveStatus,
  isPersonalChat,
  normalizePhone,
  phoneFromChatId,
  type RawConnectionSnapshot,
  type WaMessage
} from '../../src/core/connection'

// 测试号码一律虚构（短于 10 位，避开敏感信息检查）
const PHONE = '15550001'
const OTHER = '15550002'

const ready: RawConnectionSnapshot = {
  page: 'loaded',
  pageError: null,
  wppReady: true,
  missing: [],
  authenticated: true,
  streamMode: 'MAIN',
  streamInfo: 'NORMAL'
}

describe('连接状态推导', () => {
  it('MAIN + NORMAL 为已连接', () => {
    expect(deriveStatus(ready).status).toBe('connected')
  })

  it('TOS_BLOCK / SMB_TOS_BLOCK 为被封禁', () => {
    expect(deriveStatus({ ...ready, streamMode: 'TOS_BLOCK' })).toEqual({ status: 'banned', detail: 'TOS_BLOCK' })
    expect(deriveStatus({ ...ready, streamMode: 'SMB_TOS_BLOCK' }).status).toBe('banned')
  })

  it('缺少函数或事件时为不可用，优先于其他状态', () => {
    const info = deriveStatus({ ...ready, missing: ['WPP.chat.sendTextMessage'], streamMode: 'TOS_BLOCK' })
    expect(info.status).toBe('unavailable')
    expect(info.detail).toContain('WPP.chat.sendTextMessage')
  })

  it('二维码 / 未认证为未登录；同步中为登录中；离线、冲突为断开', () => {
    expect(deriveStatus({ ...ready, streamMode: 'QR' }).status).toBe('logged_out')
    expect(deriveStatus({ ...ready, authenticated: false, streamMode: null }).status).toBe('logged_out')
    expect(deriveStatus({ ...ready, streamMode: 'SYNCING' }).status).toBe('logging_in')
    expect(deriveStatus({ ...ready, streamMode: 'CONFLICT' }).status).toBe('disconnected')
    expect(deriveStatus({ ...ready, streamInfo: 'OFFLINE' }).status).toBe('disconnected')
    expect(deriveStatus({ ...ready, page: 'failed', pageError: 'x' }).status).toBe('disconnected')
  })

  it('WPP 未就绪或还没自检时为登录中', () => {
    expect(deriveStatus({ ...ready, wppReady: false }).status).toBe('logging_in')
    expect(deriveStatus({ ...ready, missing: null }).status).toBe('logging_in')
  })
})

describe('号码', () => {
  it('整理号码并拒绝明显错误的输入', () => {
    expect(normalizePhone('+1 555-0001')).toBe('15550001')
    expect(() => normalizePhone('abc')).toThrow(ConnectionError)
  })

  it('只认单聊；@c.us 能直接看出号码，@lid 不能', () => {
    expect(isPersonalChat(`${PHONE}@c.us`)).toBe(true)
    expect(isPersonalChat('9988@lid')).toBe(true)
    expect(isPersonalChat('1234-5678@g.us')).toBe(false)
    expect(isPersonalChat('status@broadcast')).toBe(false)
    expect(phoneFromChatId(`${PHONE}@c.us`)).toBe(PHONE)
    expect(phoneFromChatId('9988@lid')).toBeNull()
  })
})

describe('FakeConnection 模拟器', () => {
  it('达人回复触发 onIncoming，手动发送触发 onOutgoing', () => {
    const fake = createFakeConnection(createManualClock(1000))
    fake.addContact(PHONE)
    const incoming: WaMessage[] = []
    const outgoing: WaMessage[] = []
    fake.onIncoming((m) => incoming.push(m))
    fake.onOutgoing((m) => outgoing.push(m))
    fake.simulateReply(PHONE, '你好')
    fake.simulateManualSend(PHONE, '手动消息')
    expect(incoming).toHaveLength(1)
    expect(incoming[0]).toMatchObject({ direction: 'in', phone: PHONE, text: '你好', at: 1000 })
    expect(outgoing[0]).toMatchObject({ direction: 'out', text: '手动消息' })
  })

  it('号码无效时发送失败，checkNumber 返回未注册', async () => {
    const fake = createFakeConnection(createManualClock())
    await expect(fake.sendText(OTHER, 'hi')).rejects.toMatchObject({ code: 'NOT_REGISTERED' })
    expect(await fake.checkNumber(OTHER)).toBe('not_registered')
    fake.addContact(OTHER)
    expect(await fake.checkNumber(OTHER)).toBe('registered')
  })

  it('已读不回：消息已读但没有回复', async () => {
    const fake = createFakeConnection(createManualClock())
    fake.addContact(PHONE, { readNoReply: true })
    const incoming: WaMessage[] = []
    fake.onIncoming((m) => incoming.push(m))
    const sent = await fake.sendText(PHONE, '开场白')
    expect(fake.isRead(sent.id)).toBe(true)
    expect(incoming).toHaveLength(0)
  })

  it('断开和被封禁时不能发送，状态变化会通知', async () => {
    const fake = createFakeConnection(createManualClock())
    fake.addContact(PHONE)
    const statuses: string[] = []
    fake.onStatus((s) => statuses.push(s.status))
    fake.disconnect()
    await expect(fake.sendText(PHONE, 'hi')).rejects.toMatchObject({ code: 'NOT_CONNECTED' })
    fake.ban()
    await expect(fake.sendText(PHONE, 'hi')).rejects.toMatchObject({ code: 'BANNED' })
    expect(statuses).toEqual(['disconnected', 'banned'])
  })

  it('只有 LID 的联系人：消息不带手机号，可换算或换算失败', async () => {
    const fake = createFakeConnection(createManualClock())
    fake.addContact(PHONE, { lid: '9988@lid' })
    const msg = fake.simulateReply(PHONE, 'hi')
    expect(msg).toMatchObject({ chatId: '9988@lid', phone: null })
    expect(await fake.resolvePhone('9988@lid')).toBe(PHONE)
    fake.setLidResolvable(PHONE, false)
    expect(await fake.resolvePhone('9988@lid')).toBeNull()
  })

  it('取消订阅后不再收到事件', () => {
    const fake = createFakeConnection(createManualClock())
    fake.addContact(PHONE)
    const seen: WaMessage[] = []
    const off = fake.onIncoming((m) => seen.push(m))
    off()
    fake.simulateReply(PHONE, 'hi')
    expect(seen).toHaveLength(0)
  })
})
