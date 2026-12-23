/**
 * v0.6.0：人工参与（我手动发消息后 AI 只写草稿）、暂停 AI（只能我点）、模型返回后和发送前的检查。
 * 输出、聊天内容都是虚构的测试文字。
 */
import { describe, expect, it } from 'vitest'
import { getRun, sendDraft } from '../../src/core/ai'
import { updateCreators } from '../../src/core/creators'
import { endTakeover, pauseAi, saveFlowSettings } from '../../src/core/flow'
import { enqueue, listTasks } from '../../src/core/outbox'
import { out, setupAi } from '../helpers/ai-setup'
import { HOUR, MIN } from '../helpers/flow-setup'
import { STAGE } from '../../src/core/stages'

const SEC = 1000

/** 我在手机上手动回复，并执行 20 秒后的「是不是手动发的」检查 */
function manualReply(s: ReturnType<typeof setupAi>, phone: string, text = 'my own answer (test)') {
  s.conn.simulateManualSend(phone, text)
  s.runDelayed()
}

describe('人工参与', () => {
  it('我手动发消息后对方再来消息：照常调用 AI，只生成草稿、不自动发', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const c = s.creator('15557001', { stage: STAGE.talking })
    manualReply(s, c.phone)
    expect(s.get(c.id).takeoverUntil! - s.clock.now()).toBe(24 * HOUR)
    s.clock.advance(MIN)
    s.primary.push({ text: out({ suggested_stage: '清单:验证视频' }) })
    s.conn.simulateReply(c.phone, 'ok, what next? (test)', { type: 'video' })
    await s.advanceAi(2 * MIN)
    expect(s.primary.calls).toHaveLength(1)
    const [d] = s.drafts(c.id)
    expect(d).toMatchObject({ outcome: 'draft', tier: 'draft' })
    expect(d!.actions.join()).toContain('人工参与中')
    expect(s.sentTo(c.phone).filter((m) => m.text !== 'my own answer (test)')).toHaveLength(0)
    // 不自动应用建议
    expect(s.get(c.id).stage).toBe(STAGE.talking)
    // 我确认过的草稿照常发（人工参与不拦）
    sendDraft(s.flowCtx, d!.id, d!.draftText!)
    await s.flush()
    expect(s.sentTo(c.phone).map((m) => m.text)).toContain('Thanks for your message! (test reply)')
    expect(s.get(c.id).stage).toBe(STAGE.prep)
  })

  it('我手动发消息时：这位达人未发送的 AI 草稿和在途的 AI 任务作废，「需要你处理」消失', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    s.primary.push({ text: out({ needs_human: true, needs_human_reason: '测试：问了价格' }) })
    const c = s.creator('15557002', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'how much? (test)')
    await s.advanceAi(2 * MIN)
    const [d] = s.drafts(c.id)
    expect(s.alerts(c.id).filter((a) => a.kind === 'attention')).toHaveLength(1)
    enqueue(s.db, s.clock, { key: `ai:999`, creatorId: c.id, phone: c.phone, scheduledAt: s.clock.now() + HOUR, body: 'queued ai (test)', source: 'AI' })
    manualReply(s, c.phone)
    expect(getRun(s.db, d!.id)!.outcome).toBe('void')
    expect(s.drafts(c.id)).toHaveLength(0)
    expect(listTasks(s.db).find((t) => t.key === 'ai:999')!.status).toBe('cancelled')
    expect(s.alerts(c.id).filter((a) => a.kind === 'attention')).toHaveLength(0)
  })

  it('调用期间我手动回复了：这次结果作废、不重来', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ hold: true })
    const c = s.creator('15557003', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'question (test)')
    s.clock.advance(61 * SEC)
    const first = s.ai.tick()
    await Promise.resolve()
    expect(s.primary.pending).toBe(1)
    manualReply(s, c.phone)
    s.primary.release({ text: out({ reply: 'stale (test)' }) })
    await first
    await s.advanceAi(5 * MIN)
    expect(s.primary.calls).toHaveLength(1)
    expect(s.runs(c.id).at(-1)).toMatchObject({ outcome: 'void' })
    expect(s.runs(c.id).at(-1)!.error).toContain('我手动回复了')
    expect(s.sentTo(c.phone)).toEqual([])
  })

  it('到期回到全局档位；设置成「直到我点恢复自动」时一直人工参与', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const c = s.creator('15557004', { stage: STAGE.talking })
    manualReply(s, c.phone)
    s.clock.advance(24 * HOUR + MIN)
    s.primary.push({ text: out({ reply: 'auto again (test)' }) })
    s.conn.simulateReply(c.phone, 'back (test)')
    await s.advanceAi(2 * MIN)
    expect(s.sentTo(c.phone).map((m) => m.text)).toContain('auto again (test)')

    saveFlowSettings(s.db, s.clock, { takeoverForever: true })
    const d = s.creator('15557005', { stage: STAGE.talking })
    manualReply(s, d.phone)
    s.clock.advance(30 * 24 * HOUR)
    s.primary.push({ text: out({ reply: 'still draft (test)' }) })
    s.conn.simulateReply(d.phone, 'hello again (test)')
    await s.advanceAi(2 * MIN)
    expect(s.drafts(d.id)).toHaveLength(1)
    endTakeover(s.flowCtx, d.id)
    expect(s.get(d.id).takeoverUntil! <= s.clock.now()).toBe(true)
  })

  it('迁移：已有的人工接管记录就是人工参与，到期时间不变', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const until = s.clock.now() + 5 * HOUR
    const c = s.creator('15557006', { stage: STAGE.talking, takeoverUntil: until })
    s.primary.push({ text: out() })
    s.conn.simulateReply(c.phone, 'hi (test)')
    await s.advanceAi(2 * MIN)
    expect(s.get(c.id).takeoverUntil).toBe(until)
    expect(s.primary.calls).toHaveLength(1)
    expect(s.drafts(c.id)).toHaveLength(1)
  })
})

describe('暂停 AI', () => {
  it('完全不调用；消息照常收、照常进「达人有新回复」；恢复后照常', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const c = s.creator('15557010', { stage: STAGE.talking })
    pauseAi(s.flowCtx, c.id)
    s.conn.simulateReply(c.phone, 'anyone? (test)')
    await s.advanceAi(5 * MIN)
    expect(s.primary.calls).toHaveLength(0)
    const { pendingReplies } = await import('../../src/core/flow')
    expect(pendingReplies(s.flowCtx).map((r) => r.creatorId)).toContain(c.id)
    endTakeover(s.flowCtx, c.id)
    expect(s.get(c.id).aiPaused).toBe(false)
    s.clock.advance(MIN)
    s.primary.push({ text: out() })
    s.conn.simulateReply(c.phone, 'hello? (test)')
    await s.advanceAi(2 * MIN)
    expect(s.primary.calls).toHaveLength(1)
  })
})

describe('模型返回后和发送前各检查一次', () => {
  it('模型返回前关掉 AI：旧任务不发，记录原因', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ hold: true })
    const c = s.creator('15557020', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'q (test)')
    s.clock.advance(61 * SEC)
    const first = s.ai.tick()
    await Promise.resolve()
    s.save({ enabled: false })
    s.primary.release({ text: out() })
    await first
    await s.flush()
    expect(s.sentTo(c.phone)).toHaveLength(0)
    expect(s.runs(c.id).at(-1)).toMatchObject({ outcome: 'void' })
    expect(s.runs(c.id).at(-1)!.error).toContain('AI 总开关已关闭')
  })

  it('模型返回前对方又来消息：旧结果作废重来，只发新的', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ hold: true }, { text: out({ reply: 'fresh (test)' }) })
    const c = s.creator('15557021', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'one (test)')
    s.clock.advance(61 * SEC)
    const first = s.ai.tick()
    await Promise.resolve()
    s.conn.simulateReply(c.phone, 'two (test)')
    s.primary.release({ text: out({ reply: 'stale (test)' }) })
    await first
    await s.advanceAi(3 * MIN, 10 * SEC)
    expect(s.sentTo(c.phone).map((m) => m.text)).toEqual(['fresh (test)'])
  })

  it('发送前：AI 的自动任务在关掉 AI、暂停 AI、人工参与时不发', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const a = s.creator('15557022', { stage: STAGE.talking })
    const b = s.creator('15557023', { stage: STAGE.talking })
    const e = s.creator('15557024', { stage: STAGE.talking })
    const add = (c: { id: number; phone: string }, n: number) =>
      enqueue(s.db, s.clock, { key: `ai:${900 + n}`, creatorId: c.id, phone: c.phone, scheduledAt: s.clock.now(), body: `queued (test ${n})`, source: 'AI' })!
    updateCreators(s.db, s.clock, [b.id], { aiPaused: true })
    const t2 = add(b, 2)
    updateCreators(s.db, s.clock, [e.id], { takeoverUntil: s.clock.now() + HOUR })
    const t3 = add(e, 3)
    await s.flush()
    s.save({ enabled: false })
    const t1 = add(a, 1)
    await s.flush()
    const reason = (id: number) => listTasks(s.db).find((t) => t.id === id)!.reason ?? ''
    expect(reason(t1.id)).toContain('AI 总开关已关闭')
    expect(reason(t2.id)).toContain('AI 已暂停')
    expect(reason(t3.id)).toContain('人工参与')
    expect(s.conn.sent).toHaveLength(0)
  })
})
