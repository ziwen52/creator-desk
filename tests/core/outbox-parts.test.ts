/**
 * 0.7.0 发送结果要真实：文字和每张图片分别记录状态，各自拿到 WhatsApp 消息 ID 才算发出；
 * 图片失败显示「部分失败」、只补发失败的图片；没发出去（ack < 1）的消息留在聊天记录里也不算已发。
 */
import { describe, expect, it } from 'vitest'
import { enqueue, getTask, requeueTask } from '../../src/core/outbox'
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
