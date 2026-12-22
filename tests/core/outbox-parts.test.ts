/**
 * 0.7.0 发送结果要真实：文字和每张图片分别记录状态，各自拿到 WhatsApp 消息 ID 才算发出；
 * 图片失败显示「部分失败」、只补发失败的图片；没发出去（ack < 1）的消息留在聊天记录里也不算已发。
 */
import { describe, expect, it } from 'vitest'
import { ATTEMPT_WINDOW_MS, enqueue, getTask, ownsMessage, requeueTask } from '../../src/core/outbox'
import { listMessages } from '../../src/core/messages'
import { MIN, setupFlow } from '../helpers/flow-setup'

const IMG_A = `${'a'.repeat(32)}.png`
const IMG_B = `${'b'.repeat(32)}.png`

function setup() {
  const f = setupFlow({ templates: false })
  const c = f.creator('15550101')
  const task = enqueue(f.db, f.clock, { key: `manual:${c.id}:t`, creatorId: c.id, phone: c.phone, scheduledAt: f.clock.now(), body: '测试产品介绍', images: [IMG_A, IMG_B], source: '手动选素材' })!
  return { ...f, c, task }
}

describe('文字和每张图片分别记录状态', () => {
  it('先发文字、再一张一张发图片（不带说明），每部分记下自己的消息 ID', async () => {
    const { conn, db, task, flush } = setup()
    await flush()
    expect(conn.sent.map((m) => [m.type, m.text])).toEqual([['chat', '测试产品介绍'], ['image', ''], ['image', '']])
    const t = getTask(db, task.id)!
    expect(t.status).toBe('sent')
    expect(t.parts.map((p) => [p.type, p.status])).toEqual([['text', 'sent'], ['image', 'sent'], ['image', 'sent']])
    expect(t.parts.map((p) => p.waId)).toEqual(conn.sent.map((m) => m.id))
    expect(listMessages(db, task.phone).filter((m) => m.source === 'app')).toHaveLength(3)
  })

  it('图片发送失败：任务「部分失败」写原因；重新发送只补发失败的图片，不重发文字', async () => {
    const { conn, db, task, clock, flush, outbox } = setup()
    await outbox.tick() // 启动后第一次先核对「发送中」
    // 文字发出后，第一张图片连续失败 3 次（每次重试前时间快进过重试间隔）
    for (let i = 0; i < 3; i++) {
      if (i > 0) clock.advance(16 * MIN)
      conn.failNextSend('SEND_FAILED', { after: i === 0 ? 1 : 0 })
      await flush(1)
    }
    const t = getTask(db, task.id)!
    expect(t.status).toBe('failed')
    expect(t.reason).toContain('部分失败')
    expect(t.reason).toContain('图片 1')
    expect(t.parts.map((p) => p.status)).toEqual(['sent', 'failed', 'pending'])
    expect(conn.sent.filter((m) => m.type === 'chat')).toHaveLength(1)

    expect(requeueTask(db, clock, task.id)).toBe(true)
    await flush()
    expect(getTask(db, task.id)!.status).toBe('sent')
    expect(conn.sent.map((m) => m.type)).toEqual(['chat', 'image', 'image'])
  })

  it('发送结果不确定时核对聊天记录：没发出去的图片（ack = -1，留在聊天里）不算已发，重新发', async () => {
    const { conn, db, task, clock, flush, outbox } = setup()
    await outbox.tick() // 启动后第一次先核对「发送中」
    // 文字发出，第一张图片「上传失败」：聊天记录里留下一条 ack = -1 的图片
    conn.failNextSend('POSSIBLY_SENT', { leaveUnconfirmed: true, after: 1 })
    expect((await outbox.tick()).outcome).toBe('uncertain')
    clock.advance(31_000)
    expect((await outbox.tick()).outcome).toBe('recovered')
    const t = getTask(db, task.id)!
    expect(t.status).toBe('pending')
    expect(t.parts.map((p) => p.status)).toEqual(['sent', 'pending', 'pending'])
    await flush()
    expect(getTask(db, task.id)!.status).toBe('sent')
    expect(conn.sent.map((m) => m.type)).toEqual(['chat', 'image', 'image'])
  })

  it('以前的任务（没有分部分记录）按 parts_sent 补出来', () => {
    const { db, task } = setup()
    db.prepare('UPDATE outbox SET parts = NULL, parts_sent = 1 WHERE id = ?').run(task.id)
    expect(getTask(db, task.id)!.parts.map((p) => p.status)).toEqual(['sent', 'pending', 'pending'])
  })
})

describe('0.7.2：ack 没到「已发出」不算已发，也不重复发', () => {
  /** 第一张图片返回「结果不确定」，聊天里留下一条 ack 由测试控制的消息 */
  async function uploading() {
    const f = setup()
    await f.outbox.tick()
    f.conn.failNextSend('POSSIBLY_SENT', { leaveUnconfirmed: true, after: 1 })
    expect((await f.outbox.tick()).outcome).toBe('uncertain')
    const local = (await f.conn.getMessages(f.task.phone, 20)).find((m) => m.type === 'image')!
    local.ack = 0
    return { ...f, local }
  }

  it('还在上传：等着，不重发；后来确认发出了就接着发下一张', async () => {
    const { db, task, conn, clock, outbox, flush, local } = await uploading()
    clock.advance(31_000)
    expect((await outbox.tick()).outcome).toBe('uncertain')
    expect(getTask(db, task.id)!.status).toBe('sending')
    expect(conn.sent.filter((m) => m.type === 'image')).toHaveLength(0)
    local.ack = 1
    await flush()
    const t = getTask(db, task.id)!
    expect(t.status).toBe('sent')
    expect(t.parts[1]!.waId).toBe(local.id)
    // 只补发了第二张
    expect(conn.sent.filter((m) => m.type === 'image').map((m) => m.mediaFileName)).toEqual([IMG_B])
  })

  it('一直没确认：标为部分失败并写明原因，不算已发、不自动重发', async () => {
    const { db, task, conn, clock, outbox } = await uploading()
    clock.advance(4 * MIN)
    await outbox.tick()
    const t = getTask(db, task.id)!
    expect(t.status).toBe('failed')
    expect(t.reason).toContain('没有确认「已发出」')
    expect(conn.sent.filter((m) => m.type === 'image')).toHaveLength(0)
  })
})

describe('发送失败的图片留下的消息事件：不算手动发送', () => {
  it('图片上传失败时 WhatsApp 为本地消息触发的事件：按任务记下的消息 ID 认成本应用发送，不进人工参与', async () => {
    const { conn, db, task, c, flush, outbox, runDelayed, get } = setup()
    await outbox.tick()
    conn.failNextSend('SEND_FAILED', { leaveUnconfirmed: true, after: 1 })
    await flush(1)
    runDelayed()
    const local = listMessages(db, c.phone).filter((m) => m.type === 'image')
    expect(local).toHaveLength(1)
    expect(local[0]!.source).toBe('app')
    expect(get(c.id).takeoverUntil).toBeNull()
    expect(getTask(db, task.id)!.parts[1]!.attempts).toEqual([local[0]!.waId])
  })

  it('没有消息 ID 时按时间窗口认：没发出的那一部分刚开始发送、类型一致；窗口外或类型不同的算手动', () => {
    const parts = [
      { type: 'text' as const, text: '测试产品介绍', name: null, status: 'sent' as const, waId: 'A1', reason: null, triedAt: 1000 },
      { type: 'image' as const, text: '', name: IMG_A, status: 'failed' as const, waId: null, reason: 'x', triedAt: 5000 }
    ]
    expect(ownsMessage(parts, { waId: 'B2', at: 6000, type: 'image', text: '' })).toBe(true)
    expect(ownsMessage(parts, { waId: 'B3', at: 5000 + ATTEMPT_WINDOW_MS + 1, type: 'image', text: '' })).toBe(false)
    expect(ownsMessage(parts, { waId: 'B4', at: 6000, type: 'chat', text: '我手动打的字' })).toBe(false)
    expect(ownsMessage(parts, { waId: 'A1', at: 999_999, type: 'chat', text: '' })).toBe(true)
  })

  it('我自己在 WhatsApp 里手动发的照常进入人工参与', async () => {
    const { conn, c, flush, runDelayed, get } = setup()
    await flush()
    conn.simulateManualSend(c.phone, '我手动打的字')
    runDelayed()
    expect(get(c.id).takeoverUntil).not.toBeNull()
  })
})
