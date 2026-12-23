/**
 * v0.6.0：「需要你处理」待办。输出、聊天内容都是虚构的测试文字。
 */
import { describe, expect, it } from 'vitest'
import { discardDraft, sendDraft } from '../../src/core/ai'
import { dismissAlert, listAttention, remindAttention, saveFlowSettings } from '../../src/core/flow'
import { out, setupAi } from '../helpers/ai-setup'
import { MIN } from '../helpers/flow-setup'
import { STAGE } from '../../src/core/stages'

const attention = (s: ReturnType<typeof setupAi>, id: number) => s.alerts(id).filter((a) => a.kind === 'attention')

describe('需要你处理', () => {
  it('needs_human 且 reply 为空、解析失败、被拦截：都产生待办，原因优先用 needs_human_reason', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    s.primary.push(
      { text: out({ reply: null, intent_note: null, needs_human: true, needs_human_reason: '测试：对方问能不能改条款' }) },
      // 0.7.2：没写回复会再要一次；还是没有就只留待办
      { text: out({ reply: null, intent_note: null, needs_human: true }) },
      { text: 'not json' },
      { text: 'still not json' },
      { text: out({ reply: 'see https://unknown.example.test/x' }) }
    )
    const a = s.creator('15558001', { stage: STAGE.talking })
    const b = s.creator('15558002', { stage: STAGE.talking })
    const c = s.creator('15558003', { stage: STAGE.talking })
    s.conn.simulateReply(a.phone, 'can we change the terms? (test)')
    await s.advanceAi(2 * MIN)
    s.conn.simulateReply(b.phone, 'hi (test)')
    await s.advanceAi(2 * MIN)
    s.conn.simulateReply(c.phone, 'link? (test)')
    await s.advanceAi(2 * MIN)
    expect(attention(s, a.id).map((x) => x.body)).toEqual(['测试：对方问能不能改条款'])
    expect(attention(s, b.id)[0]!.body).toContain('调用失败或格式错误')
    expect(attention(s, c.id)[0]!.body).toContain('白名单以外的链接')
    // reply 为空、没有建议：不生成草稿卡片，但有待办
    expect(s.drafts(a.id)).toHaveLength(0)
    // 桌面通知带提示音标记
    expect(s.notices.filter((n) => n.urgent)).toHaveLength(3)
  })

  it('同一位达人只保留一条；发送、丢弃、点「已处理」后消失', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    s.primary.push({ text: out({ needs_human: true, needs_human_reason: '测试：第一件事' }) }, { text: out({ needs_human: true, needs_human_reason: '测试：第二件事' }) })
    const c = s.creator('15558010', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'one (test)')
    await s.advanceAi(2 * MIN)
    s.conn.simulateReply(c.phone, 'two (test)')
    await s.advanceAi(2 * MIN)
    expect(attention(s, c.id).map((x) => x.body)).toEqual(['测试：第二件事'])
    const [d] = s.drafts(c.id)
    sendDraft(s.flowCtx, d!.id, d!.draftText!)
    expect(attention(s, c.id)).toHaveLength(0)

    s.primary.push({ text: out({ needs_human: true, needs_human_reason: '测试：第三件事' }) }, { text: out({ needs_human: true, needs_human_reason: '测试：第四件事' }) })
    s.clock.advance(MIN)
    s.conn.simulateReply(c.phone, 'three (test)')
    await s.advanceAi(2 * MIN)
    expect(attention(s, c.id)).toHaveLength(1)
    discardDraft(s.flowCtx, s.drafts(c.id)[0]!.id)
    expect(attention(s, c.id)).toHaveLength(0)

    s.conn.simulateReply(c.phone, 'four (test)')
    await s.advanceAi(2 * MIN)
    const [open] = attention(s, c.id)
    dismissAlert(s.flowCtx, open!.id)
    expect(attention(s, c.id)).toHaveLength(0)
  })

  it('30 分钟还没处理再提醒一次，最多再提醒 3 次', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    s.primary.push({ text: out({ confidence: 0.2 }) })
    const c = s.creator('15558020', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'hi (test)')
    await s.advanceAi(2 * MIN)
    expect(attention(s, c.id)[0]!.body).toContain('置信度')
    const urgent = () => s.notices.filter((n) => n.urgent).length
    expect(urgent()).toBe(1)
    s.clock.advance(25 * MIN)
    expect(remindAttention(s.flowCtx)).toBe(0)
    for (let i = 0; i < 5; i++) {
      s.clock.advance(30 * MIN)
      remindAttention(s.flowCtx)
    }
    expect(urgent()).toBe(4)
    expect(listAttention(s.db)[0]!.reminders).toBe(3)
  })

  it('再提醒的间隔和次数按设置（跟进与提醒）：10 分钟一次、最多 1 次；0 次 = 不再提醒', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    saveFlowSettings(s.db, s.clock, { attentionRemindMinutes: 10, attentionMaxReminders: 1 })
    s.primary.push({ text: out({ confidence: 0.2 }) })
    const c = s.creator('15558021', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'hi (test)')
    await s.advanceAi(2 * MIN)
    const urgent = () => s.notices.filter((n) => n.urgent).length
    expect(urgent()).toBe(1)
    s.clock.advance(10 * MIN)
    expect(remindAttention(s.flowCtx)).toBe(1)
    s.clock.advance(60 * MIN)
    expect(remindAttention(s.flowCtx)).toBe(0)
    expect(urgent()).toBe(2)

    saveFlowSettings(s.db, s.clock, { attentionMaxReminders: 0 })
    s.primary.push({ text: out({ confidence: 0.2 }) })
    const d = s.creator('15558022', { stage: STAGE.talking })
    s.conn.simulateReply(d.phone, 'hi (test)')
    await s.advanceAi(2 * MIN)
    s.clock.advance(60 * MIN)
    expect(remindAttention(s.flowCtx)).toBe(0)
  })

  it('影子档不产生待办；阶段通知只有内部结果（reply 为空、不需要人工）不当错误、不出草稿', async () => {
    const s = setupAi({ settings: { tierGlobal: 'shadow' } })
    s.primary.push({ text: out({ needs_human: true }) })
    const c = s.creator('15558030', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'hi (test)')
    await s.advanceAi(2 * MIN)
    expect(attention(s, c.id)).toHaveLength(0)

    const t = setupAi({ settings: { tierGlobal: 'draft' } })
    t.primary.push({ text: out({ reply: null, intent_note: null }) })
    const d = t.creator('15558031', { stage: STAGE.prep })
    const { approveItem, markArrived } = await import('../../src/core/flow')
    markArrived(t.flowCtx, d.id, 'video')
    approveItem(t.flowCtx, d.id, 'video')
    await t.advanceAi(2 * MIN)
    const run = t.called(d.id).find((r) => r.trigger === 'stage_notice')!
    expect(run).toMatchObject({ outcome: 'logged', error: null })
    expect(t.drafts(d.id)).toHaveLength(0)
    expect(attention(t, d.id)).toHaveLength(0)
  })
})
