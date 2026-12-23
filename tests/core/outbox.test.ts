import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { createFakeConnection } from '../../src/core/connection'
import { getCreator, updateCreators, upsertCreator } from '../../src/core/creators'
import { openDatabase } from '../../src/core/db'
import { getMessageByWaId, listMessages } from '../../src/core/messages'
import { enqueueOpeners } from '../../src/core/flow'
import { awaitingConfirm, cancelTask, confirmTask, createOutbox, enqueue, getTask, listTasks, NOT_REGISTERED_REASON, requeueTask, waitingTasks, type Notice, type OutboxTask, type TickOutcome } from '../../src/core/outbox'
import { emergencyStop, getSafetyState, resume, saveSafetyConfig } from '../../src/core/safety'
import { saveTemplate } from '../../src/core/templates'
import { STAGE } from '../../src/core/stages'

/** 本地时间 2026-12-09 hh:mm */
const at = (h: number, m = 0, day = 9) => new Date(2026, 11, day, h, m).getTime()
const IMG_A = 'a'.repeat(32) + '.png'
const IMG_B = 'b'.repeat(32) + '.png'

function setup(options: { start?: number; onNeedConfirm?: (t: OutboxTask) => void } = {}) {
  const clock = createManualClock(options.start ?? at(10))
  const { db } = openDatabase({ file: ':memory:', clock })
  const conn = createFakeConnection(clock)
  const notices: Notice[] = []
  saveSafetyConfig(db, clock, { minIntervalSec: 60, maxIntervalSec: 60, dailyLimit: 50, perCreatorDailyAuto: 5 })
  const make = () => {
    const ob = createOutbox({ db, clock, connection: conn, imagesDir: 'images', random: () => 0, notify: (n) => notices.push(n), onNeedConfirm: options.onNeedConfirm })
    ob.start()
    return ob
  }
  const outbox = make()
  const creator = (phone: string) => {
    conn.addContact(phone)
    return upsertCreator(db, clock, phone, `达人${phone.slice(-2)}`)
  }
  const add = (phone: string, key = `follow:${phone}:2`, extra: Partial<Parameters<typeof enqueue>[2]> = {}) =>
    enqueue(db, clock, { key, phone, scheduledAt: clock.now(), body: `hello ${phone}`, source: '测试', ...extra })
  /** 连续 tick，每次之间时间前进 step，返回每次的结果 */
  const run = async (times: number, step = 61_000, ob = outbox) => {
    const out: TickOutcome[] = []
    for (let i = 0; i < times; i++) {
      out.push((await ob.tick()).outcome)
      clock.advance(step)
    }
    return out
  }
  return { clock, db, conn, notices, outbox, make, creator, add, run }
}

describe('发件箱：不重复发', () => {
  it('编号重复直接忽略；同一任务只发一次', async () => {
    const { conn, creator, add, run } = setup()
    creator('15550001')
    expect(add('15550001')).not.toBeNull()
    expect(add('15550001')).toBeNull()
    expect(await run(4)).toEqual(['recovered', 'sent', 'idle', 'idle'])
    expect(add('15550001')).toBeNull()
    await run(2)
    expect(conn.sent).toHaveLength(1)
  })

  it('同时 tick：只有一个在处理，另一个返回 busy', async () => {
    const { creator, add, outbox, conn } = setup()
    creator('15550001')
    add('15550001')
    await outbox.tick()
    const [a, b] = await Promise.all([outbox.tick(), outbox.tick()])
    expect([a.outcome, b.outcome].sort()).toEqual(['busy', 'sent'])
    expect(conn.sent).toHaveLength(1)
  })

  it('发出的消息记为「应用发送」，关联任务编号', async () => {
    const { db, creator, add, run, conn } = setup()
    creator('15550001')
    const task = add('15550001')!
    await run(2)
    const stored = getMessageByWaId(db, conn.sent[0]!.id)
    expect(stored).toMatchObject({ source: 'app', outboxTaskId: task.id, body: 'hello 15550001' })
    expect(getTask(db, task.id)).toMatchObject({ status: 'sent', attempts: 1, partsSent: 1 })
  })
})

describe('发件箱：崩溃恢复', () => {
  it('「发送中」的任务：聊天记录里已发出 → 标成已发，不重发', async () => {
    const { db, clock, conn, creator, add, make, run } = setup()
    creator('15550001')
    const task = add('15550001')!
    db.prepare(`UPDATE outbox SET status = 'sending', sending_at = ?, attempts = 1 WHERE id = ?`).run(clock.now(), task.id)
    clock.advance(1000)
    conn.addOfflineMessage('15550001', 'out', 'hello 15550001')
    const fresh = make()
    expect(await run(3, 61_000, fresh)).toEqual(['recovered', 'idle', 'idle'])
    expect(conn.sent).toHaveLength(0)
    expect(getTask(db, task.id)!.status).toBe('sent')
    expect(listMessages(db, '15550001')[0]).toMatchObject({ source: 'app', outboxTaskId: task.id })
  })

  it('「发送中」的任务：聊天记录里没有 → 重新排队再发', async () => {
    const { db, clock, conn, creator, add, make, run } = setup()
    creator('15550001')
    const task = add('15550001')!
    db.prepare(`UPDATE outbox SET status = 'sending', sending_at = ?, attempts = 1 WHERE id = ?`).run(clock.now(), task.id)
    expect(await run(2, 61_000, make())).toEqual(['recovered', 'sent'])
    expect(conn.sent).toHaveLength(1)
    expect(getTask(db, task.id)).toMatchObject({ status: 'sent', attempts: 2 })
  })

  it('多部分发了一半：从没发的那部分继续（文字和第一张图已在聊天记录里）', async () => {
    const { db, clock, conn, creator, add, make, run } = setup()
    creator('15550001')
    const task = add('15550001', 'other:img', { images: [IMG_A, IMG_B], body: '看图' })!
    db.prepare(`UPDATE outbox SET status = 'sending', sending_at = ?, attempts = 1 WHERE id = ?`).run(clock.now(), task.id)
    conn.addOfflineMessage('15550001', 'out', '看图')
    conn.addOfflineMessage('15550001', 'out', '').type = 'image'
    expect(await run(2, 61_000, make())).toEqual(['recovered', 'sent'])
    expect(conn.sent.map((m) => [m.type, m.mediaFileName])).toEqual([['image', IMG_B]])
    expect(getTask(db, task.id)!.parts.map((p) => p.status)).toEqual(['sent', 'sent', 'sent'])
  })

  it('发送结果不确定（POSSIBLY_SENT）：先核对聊天记录再决定', async () => {
    const { db, conn, creator, add, run } = setup()
    creator('15550001')
    const task = add('15550001')!
    conn.failNextSend('POSSIBLY_SENT')
    expect(await run(4)).toEqual(['recovered', 'uncertain', 'recovered', 'sent'])
    expect(conn.sent).toHaveLength(1)
    expect(getTask(db, task.id)!.status).toBe('sent')
  })

  it('连接断开时不处理任务，也不取消', async () => {
    const { db, conn, creator, add, run } = setup()
    creator('15550001')
    const task = add('15550001')!
    conn.disconnect()
    expect(await run(2)).toEqual(['not_connected', 'not_connected'])
    expect(getTask(db, task.id)!.status).toBe('pending')
  })

  it('暂时性失败重试，超过 3 次标为失败', async () => {
    const { db, conn, creator, add, outbox, clock } = setup()
    creator('15550001')
    const task = add('15550001')!
    await outbox.tick()
    for (let i = 0; i < 3; i++) {
      conn.failNextSend('SEND_FAILED')
      await outbox.tick()
      clock.advance(60 * 60_000)
    }
    expect(getTask(db, task.id)).toMatchObject({ status: 'failed', attempts: 3 })
    expect(requeueTask(db, clock, task.id)).toBe(true)
    expect((await outbox.tick()).outcome).toBe('sent')
  })
})

describe('发件箱：实时检查', () => {
  it('对方在任务创建之后回复过 → 取消；创建之前的回复不影响', async () => {
    const { db, clock, conn, creator, add, run } = setup()
    creator('15550001')
    creator('15550002')
    conn.simulateReply('15550002', '之前的消息')
    clock.advance(1000)
    const a = add('15550001')!
    const b = add('15550002')!
    clock.advance(1000)
    conn.simulateReply('15550001', 'hi!')
    await run(4)
    expect(getTask(db, a.id)).toMatchObject({ status: 'cancelled', reason: '对方在这条任务创建之后发过消息' })
    expect(getTask(db, b.id)!.status).toBe('sent')
    expect(conn.sent.map((m) => m.text)).toEqual(['hello 15550002'])
  })

  it('黑名单、人工参与中（没经我确认的）、来自历史数据 → 取消并写原因', async () => {
    const { db, clock, creator, add, run, conn } = setup()
    const ids = ['15550001', '15550002', '15550003'].map((p) => creator(p).id)
    updateCreators(db, clock, [ids[0]!], { blacklisted: true })
    updateCreators(db, clock, [ids[1]!], { takeoverUntil: clock.now() + 3_600_000 })
    updateCreators(db, clock, [ids[2]!], { fromHistory: true })
    const tasks = ['15550001', '15550002', '15550003'].map((p, i) => add(p, `follow:${ids[i]}:2`, { creatorId: ids[i]! })!)
    await run(5)
    expect(tasks.map((t) => getTask(db, t.id)!.reason)).toEqual([
      '达人在黑名单里',
      '人工参与中：只发我确认过的消息',
      '来自历史数据的达人，「纳入自动流程」后才自动发消息'
    ])
    expect(conn.sent).toHaveLength(0)
  })

  it('过期太久（72 小时）的任务不补发：已取消并通知', async () => {
    const { db, clock, conn, creator, add, run, notices } = setup()
    creator('15550001')
    const task = add('15550001')!
    conn.disconnect()
    clock.advance(73 * 3_600_000)
    conn.setStatus('connected')
    await run(3)
    expect(getTask(db, task.id)).toMatchObject({ status: 'cancelled' })
    expect(getTask(db, task.id)!.reason).toContain('过期未发')
    expect(notices.map((n) => n.title)).toContain('发件箱：1 条任务过期未发')
    expect(conn.sent).toHaveLength(0)
  })
})

describe('发件箱 + 安全阀', () => {
  it('每日上限：发满后等到第二天', async () => {
    const { db, clock, conn, creator, add, run } = setup()
    saveSafetyConfig(db, clock, { dailyLimit: 3 })
    for (let i = 1; i <= 5; i++) add(creator(`1555000${i}`).phone)
    expect(await run(6)).toEqual(['recovered', 'sent', 'sent', 'sent', 'waiting', 'waiting'])
    expect(conn.sent).toHaveLength(3)
    clock.set(at(9, 0, 10))
    await run(3)
    expect(conn.sent).toHaveLength(5)
  })

  it('时间段：时间段外不发，到点再发', async () => {
    const { clock, conn, creator, add, outbox } = setup({ start: at(22) })
    add(creator('15550001').phone)
    await outbox.tick()
    expect(await outbox.tick()).toMatchObject({ outcome: 'waiting', retryAt: at(9, 0, 10) })
    clock.set(at(9, 0, 10))
    expect((await outbox.tick()).outcome).toBe('sent')
    expect(conn.sent).toHaveLength(1)
  })

  it('预热：第一天最多 10 条', async () => {
    const { db, clock, conn, creator, add, run } = setup()
    saveSafetyConfig(db, clock, { dailyLimit: 40, warmupEnabled: true })
    for (let i = 10; i < 25; i++) add(creator(`155500${i}`).phone)
    await run(20)
    expect(conn.sent).toHaveLength(10)
  })

  it('随机间隔：两条之间至少隔最小间隔', async () => {
    const { creator, add, run, conn } = setup()
    add(creator('15550001').phone)
    add(creator('15550002').phone)
    expect(await run(4, 30_000)).toEqual(['recovered', 'sent', 'waiting', 'sent'])
    expect(conn.sent[1]!.at - conn.sent[0]!.at).toBeGreaterThanOrEqual(60_000)
  })

  it('被封禁：急停，恢复后继续', async () => {
    const { db, clock, conn, creator, add, outbox, notices } = setup()
    add(creator('15550001').phone)
    await outbox.tick()
    conn.ban()
    expect(getSafetyState(db).stopped).toBe(true)
    expect(notices.map((n) => n.title)).toContain('已急停：WhatsApp 账号被封禁')
    conn.setStatus('connected')
    expect((await outbox.tick()).outcome).toBe('stopped')
    resume(db, clock)
    expect((await outbox.tick()).outcome).toBe('sent')
  })

  it('发送时被封禁：任务退回待发并急停', async () => {
    const { db, conn, creator, add, outbox } = setup()
    const task = add(creator('15550001').phone)!
    await outbox.tick()
    conn.failNextSend('BANNED')
    expect((await outbox.tick()).outcome).toBe('stopped')
    expect(getTask(db, task.id)!.status).toBe('pending')
    expect(getSafetyState(db)).toMatchObject({ stopped: true, stopReason: 'WhatsApp 账号被封禁' })
  })

  it('手动急停', async () => {
    const { db, clock, creator, add, outbox } = setup()
    add(creator('15550001').phone)
    emergencyStop(db, clock, '手动急停')
    await outbox.tick()
    expect(await outbox.tick()).toMatchObject({ outcome: 'stopped', reason: '已急停：手动急停' })
  })
})

describe('开场白', () => {
  it('为勾选的达人加开场白任务：跳过黑名单、历史数据、已联系过的；发出后阶段改为已建联', async () => {
    const { db, clock, conn, creator, run } = setup()
    saveTemplate(db, clock, null, { name: '开场', purpose: 'opener', body: 'Hi {客户名}!' })
    const [a, b, c, d] = ['15550001', '15550002', '15550003', '15550004'].map((p) => creator(p))
    updateCreators(db, clock, [b!.id], { blacklisted: true })
    updateCreators(db, clock, [c!.id], { fromHistory: true })
    updateCreators(db, clock, [d!.id], { stage: STAGE.connected })
    const r = enqueueOpeners(db, clock, [a!.id, b!.id, c!.id, d!.id], 'auto')
    expect(r.added).toBe(1)
    expect(r.skipped.map((s) => s.reason)).toEqual(['在黑名单里', '来自历史数据（先「纳入自动流程」）', '已经联系过（已建联）'])
    expect(enqueueOpeners(db, clock, [a!.id], 'auto')).toMatchObject({ added: 0, existing: 1 })
    expect(listTasks(db)[0]).toMatchObject({ key: `open:${a!.id}:${a!.createdAt.toString(36)}`, body: 'Hi 达人01!', source: '开场白' })
    await run(2)
    expect(conn.sent.map((m) => m.text)).toEqual(['Hi 达人01!'])
    expect(getCreator(db, a!.id)!.stage).toBe(STAGE.connected)
  })

  it('号码没注册 WhatsApp：标为失败，计入失败率', async () => {
    const { db, clock, run } = setup()
    saveTemplate(db, clock, null, { name: '开场', purpose: 'opener', body: 'Hi' })
    const c = upsertCreator(db, clock, '15550009')
    enqueueOpeners(db, clock, [c.id], 'auto')
    await run(2)
    expect(listTasks(db)[0]).toMatchObject({ status: 'failed', reason: NOT_REGISTERED_REASON })
  })

  it('0.7.2 不在发送时间段时点了「确认发送」：不发，任务上写明原因和什么时候发；到点自动发出并清掉原因', async () => {
    const { db, clock, conn, creator, add, outbox } = setup({ start: at(21, 24) })
    creator('15550001')
    const a = add('15550001', 'manual:9', { mode: 'manual', images: [IMG_A] })!
    await outbox.tick()
    confirmTask(db, clock, a.id)
    expect((await outbox.tick()).outcome).toBe('waiting')
    const t = getTask(db, a.id)!
    expect(t.status).toBe('pending')
    expect(t.reason).toContain('不在允许发送的时间段')
    expect(t.reason).toContain('12/10')
    expect(waitingTasks(db, clock.now()).map((x) => x.id)).toEqual([a.id])
    clock.advance(12 * 3_600_000)
    expect((await outbox.tick()).outcome).toBe('sent')
    expect(getTask(db, a.id)).toMatchObject({ status: 'sent', reason: null })
    expect(conn.sent.map((m) => m.type)).toEqual(['chat', 'image'])
  })

  it('0.7.2 开场白用完每日上限后，我确认的图片也要等：写明是每日上限；调高上限后马上能发', async () => {
    const { db, clock, conn, creator, add, outbox, run } = setup()
    saveSafetyConfig(db, clock, { dailyLimit: 2 })
    for (const p of ['15550001', '15550002', '15550003']) creator(p)
    add('15550001', 'open:1')
    add('15550002', 'open:2')
    await run(3)
    expect(conn.sent).toHaveLength(2)
    const t = add('15550003', 'manual:9', { mode: 'manual', body: '', images: [IMG_A] })!
    confirmTask(db, clock, t.id)
    await outbox.tick()
    expect(getTask(db, t.id)).toMatchObject({ status: 'pending', reason: expect.stringContaining('达到每日上限 2') })
    saveSafetyConfig(db, clock, { dailyLimit: 5 })
    await outbox.tick()
    expect(getTask(db, t.id)).toMatchObject({ status: 'sent', reason: null })
  })

  it('0.7.2 因每人每天上限顺延到明天的任务，打开「不限」后马上能发', async () => {
    const { db, clock, conn, creator, add, run } = setup()
    saveSafetyConfig(db, clock, { perCreatorDailyAuto: 1 })
    creator('15550001')
    add('15550001', 'manual:1')
    const t = add('15550001', 'manual:2')!
    await run(3)
    expect(getTask(db, t.id)).toMatchObject({ status: 'pending', nextTryAt: expect.any(Number) })
    saveSafetyConfig(db, clock, { perCreatorUnlimited: true })
    await run(1)
    expect(getTask(db, t.id)!.status).toBe('sent')
    expect(conn.sent).toHaveLength(2)
  })

  it('0.7.2 人工确认：提醒我一次，我点「确认发送」后由软件发出文字和图片；不占住别的任务；「不发了」取消', async () => {
    const asked: string[] = []
    const { db, clock, conn, creator, add, outbox, run } = setup({ onNeedConfirm: (t) => asked.push(t.phone) })
    creator('15550001')
    creator('15550002')
    creator('15550003')
    const a = add('15550001', 'manual:1', { mode: 'manual', images: [IMG_A] })!
    const b = add('15550002', 'manual:2', { mode: 'manual' })!
    add('15550003')
    // 等确认的不发，全自动的照常发
    expect(await run(4)).toEqual(['recovered', 'sent', 'idle', 'idle'])
    expect(asked).toEqual(['15550001', '15550002'])
    expect(awaitingConfirm(db, clock.now()).map((t) => t.id)).toEqual([a.id, b.id])
    // 我在 WhatsApp 里手动发了别的：不能把任务（尤其是图片）当成已发
    conn.simulateManualSend('15550001', 'something else (test)')
    expect(getTask(db, a.id)!.status).toBe('pending')

    expect(confirmTask(db, clock, a.id)).toBe(true)
    expect(confirmTask(db, clock, a.id)).toBe(false)
    expect((await outbox.tick()).outcome).toBe('sent')
    expect(conn.sent.filter((m) => m.phone === '15550001').map((m) => [m.type, m.mediaFileName])).toEqual([['chat', null], ['image', IMG_A]])
    expect(getTask(db, a.id)).toMatchObject({ status: 'sent', parts: [{ status: 'sent' }, { status: 'sent' }] })

    cancelTask(db, clock, b.id, '我取消了')
    clock.advance(120_000)
    await run(2)
    expect(getTask(db, b.id)!.status).toBe('cancelled')
    expect(conn.sent.filter((m) => m.phone === '15550002')).toHaveLength(0)
  })
})
