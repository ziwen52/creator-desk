import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { createFakeConnection } from '../../src/core/connection'
import { upsertCreator } from '../../src/core/creators'
import { openDatabase } from '../../src/core/db'
import {
  createMessageSync,
  getMessageByWaId,
  isSystemMessageType,
  listConversations,
  listMessages,
  phoneLookupAttempts,
  recordSent
} from '../../src/core/messages'

const PHONE = '15550001'
const PHONE_B = '15550002'
const LID = '9988@lid'

function setup(status: 'connected' | 'logged_out' = 'connected') {
  const clock = createManualClock(Date.UTC(2026, 0, 1))
  const { db } = openDatabase({ file: ':memory:', clock })
  const conn = createFakeConnection(clock, status)
  let changes = 0
  const errors: string[] = []
  const sync = createMessageSync({
    db,
    clock,
    connection: conn,
    onChange: () => changes++,
    onError: (ctx) => errors.push(ctx)
  })
  sync.start()
  return { clock, db, conn, sync, errors, changes: () => changes }
}

const count = (db: ReturnType<typeof setup>['db']): number =>
  (db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n

/** 让排队的微任务和 Promise 跑完 */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('消息入库', () => {
  it('收到的消息入库，来源为达人', () => {
    const { db, conn, changes } = setup()
    conn.addContact(PHONE)
    const msg = conn.simulateReply(PHONE, '收到样品了')
    const stored = getMessageByWaId(db, msg.id)
    expect(stored).toMatchObject({ phone: PHONE, direction: 'in', body: '收到样品了', source: 'incoming', capturedBy: 'live' })
    expect(changes()).toBe(1)
  })

  it('同一条消息重复收到（实时事件重复、补抓再拉到）只存一条', async () => {
    const { db, conn, sync } = setup()
    conn.addContact(PHONE)
    const msg = conn.simulateReply(PHONE, 'hi')
    conn.emit(msg)
    conn.emit({ ...msg, text: '内容不同但 ID 相同' })
    expect(count(db)).toBe(1)
    expect((await sync.catchUp()).inserted).toBe(0)
    expect(count(db)).toBe(1)
    expect(getMessageByWaId(db, msg.id)).toMatchObject({ body: 'hi', capturedBy: 'live' })
  })

  it('我在手机上手动发的消息被标成「手动」', () => {
    const { db, conn } = setup()
    conn.addContact(PHONE)
    const msg = conn.simulateManualSend(PHONE, '我手动发的')
    expect(getMessageByWaId(db, msg.id)).toMatchObject({ direction: 'out', source: 'manual' })
  })

  it('应用发送：事件先到被记成手动，发送结果到达后改为应用发送并带上话术和任务编号', async () => {
    const { db, conn, clock } = setup()
    conn.addContact(PHONE)
    conn.outgoingEventTiming = 'before'
    const result = await conn.sendText(PHONE, '开场白')
    expect(getMessageByWaId(db, result.id)?.source).toBe('manual')
    expect(recordSent(db, clock, { result, phone: PHONE, text: '开场白', templateId: 3, outboxTaskId: 7 })).toBe('upgraded')
    expect(getMessageByWaId(db, result.id)).toMatchObject({ source: 'app', templateId: 3, outboxTaskId: 7 })
    expect(count(db)).toBe(1)
  })

  it('应用发送：发送结果先到、事件后到，仍然是应用发送', async () => {
    const { db, conn, clock } = setup()
    conn.addContact(PHONE)
    conn.outgoingEventTiming = 'after'
    const result = await conn.sendText(PHONE, '开场白')
    expect(recordSent(db, clock, { result, phone: PHONE, text: '开场白', outboxTaskId: 1 })).toBe('inserted')
    await flush()
    expect(getMessageByWaId(db, result.id)).toMatchObject({ source: 'app', capturedBy: 'send', outboxTaskId: 1 })
    expect(count(db)).toBe(1)
  })

  it('系统提示类消息不入库（实时和补抓都一样）', async () => {
    const { db, conn, clock, sync } = setup()
    upsertCreator(db, clock, PHONE)
    conn.addContact(PHONE)
    const base = { chatId: `${PHONE}@c.us`, phone: PHONE, direction: 'in' as const, at: 1, text: '', mediaFileName: null }
    conn.emit({ ...base, id: 'S1', type: 'e2e_notification' })
    conn.emit({ ...base, id: 'S2', type: 'notification_template' })
    conn.emit({ ...base, id: 'S3', type: 'gp2' })
    conn.emit({ ...base, id: 'R1', type: 'image' })
    expect(count(db)).toBe(1)
    expect(isSystemMessageType('call_log')).toBe(true)
    expect(isSystemMessageType('chat')).toBe(false)
    expect(isSystemMessageType('ptt')).toBe(false)
    await sync.catchUp()
    expect(count(db)).toBe(1)
  })

  it('群聊和广播消息不入库', () => {
    const { db, conn } = setup()
    const base = { phone: null, direction: 'in' as const, at: 1, type: 'chat', text: 'x', mediaFileName: null }
    conn.emit({ ...base, id: 'G1', chatId: '1234-5678@g.us' })
    conn.emit({ ...base, id: 'B1', chatId: 'status@broadcast' })
    expect(count(db)).toBe(0)
  })
})

describe('LID（只有隐藏号码标识）', () => {
  it('只有 LID 时先入库（手机号为空），随后换算出手机号', async () => {
    const { db, conn } = setup()
    conn.addContact(PHONE, { lid: LID })
    const msg = conn.simulateReply(PHONE, '来自 LID')
    expect(getMessageByWaId(db, msg.id)).toMatchObject({ chatId: LID })
    await flush()
    expect(getMessageByWaId(db, msg.id)?.phone).toBe(PHONE)
    expect(listConversations(db)[0]).toMatchObject({ key: PHONE, phone: PHONE, chatId: LID })
  })

  it('换算失败时消息不丢，记下失败次数，以后补算', async () => {
    const { db, conn, sync } = setup()
    conn.addContact(PHONE, { lid: LID, lidResolvable: false })
    const msg = conn.simulateReply(PHONE, '号码隐藏')
    await flush()
    expect(getMessageByWaId(db, msg.id)).toMatchObject({ phone: null, body: '号码隐藏' })
    expect(phoneLookupAttempts(db, LID)).toBe(1)
    expect(listConversations(db)[0]).toMatchObject({ key: LID, phone: null })
    expect(listMessages(db, LID)).toHaveLength(1)

    expect(await sync.resolvePendingPhones()).toEqual({ resolved: 0, unresolved: 1 })
    expect(phoneLookupAttempts(db, LID)).toBe(2)

    conn.setLidResolvable(PHONE, true)
    expect(await sync.resolvePendingPhones()).toEqual({ resolved: 1, unresolved: 0 })
    expect(getMessageByWaId(db, msg.id)?.phone).toBe(PHONE)
  })
})

describe('补抓', () => {
  it('对数据库里的达人拉取最近消息补入库，已有的不重复', async () => {
    const { db, conn, clock, sync } = setup()
    upsertCreator(db, clock, PHONE, '测试达人')
    conn.addContact(PHONE)
    conn.addOfflineMessage(PHONE, 'out', '应用没运行时我手动发的')
    clock.advance(1000)
    conn.addOfflineMessage(PHONE, 'in', '应用没运行时达人回的')
    clock.advance(1000)
    const live = conn.simulateReply(PHONE, '实时收到的')

    const r = await sync.catchUp()
    expect(r).toMatchObject({ skipped: false, phones: 1, inserted: 2, errors: [] })
    const list = listMessages(db, PHONE)
    expect(list.map((m) => [m.body, m.source, m.capturedBy])).toEqual([
      ['应用没运行时我手动发的', 'manual', 'catchup'],
      ['应用没运行时达人回的', 'incoming', 'catchup'],
      ['实时收到的', 'incoming', 'live']
    ])
    expect(getMessageByWaId(db, live.id)?.capturedBy).toBe('live')
    expect((await sync.catchUp()).inserted).toBe(0)
    expect(listConversations(db)[0]?.name).toBe('测试达人')
  })

  it('有消息记录但不在达人表的号码也会补抓', async () => {
    const { conn, sync } = setup()
    conn.addContact(PHONE_B)
    conn.simulateReply(PHONE_B, 'hi')
    conn.addOfflineMessage(PHONE_B, 'in', '漏掉的')
    expect((await sync.catchUp()).inserted).toBe(1)
  })

  it('只有 LID 的对话，补抓按号码拉取时直接记上手机号', async () => {
    const { db, conn, clock, sync } = setup()
    upsertCreator(db, clock, PHONE)
    conn.addContact(PHONE, { lid: LID, lidResolvable: false })
    const m = conn.addOfflineMessage(PHONE, 'in', 'LID 消息')
    await sync.catchUp()
    expect(getMessageByWaId(db, m.id)).toMatchObject({ chatId: LID, phone: PHONE })
  })

  it('未连接时跳过；连上后自动补抓一次', async () => {
    const { db, conn, clock, sync } = setup('logged_out')
    upsertCreator(db, clock, PHONE)
    conn.addContact(PHONE)
    conn.addOfflineMessage(PHONE, 'in', '离线消息')
    expect((await sync.catchUp()).skipped).toBe(true)
    conn.setStatus('connected')
    await flush()
    expect(listMessages(db, PHONE)).toHaveLength(1)
  })

  it('单个号码出错不影响其他号码', async () => {
    const { db, conn, clock, sync } = setup()
    upsertCreator(db, clock, PHONE)
    upsertCreator(db, clock, 'bad')
    conn.addContact(PHONE)
    conn.addOfflineMessage(PHONE, 'in', 'ok')
    const r = await sync.catchUp()
    expect(r.inserted).toBe(1)
    expect(r.errors.map((e) => e.phone)).toEqual(['bad'])
  })

  it('并发调用复用同一次补抓', async () => {
    const { sync } = setup()
    const [a, b] = [sync.catchUp(), sync.catchUp()]
    expect(a).toBe(b)
    await a
  })
})
