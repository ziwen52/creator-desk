/**
 * v0.6.3：「让 AI 写」（我的临时指令）和「重新生成」。输出、聊天内容都是虚构的测试文字。
 */
import { describe, expect, it } from 'vitest'
import { getQuickInstructions, getRun, saveQuickInstructions, sendDraft, DEFAULT_QUICK_INSTRUCTIONS } from '../../src/core/ai'
import { checklistOf, markScammer, pauseAi } from '../../src/core/flow'
import { updateCreators } from '../../src/core/creators'
import { STAGE } from '../../src/core/stages'
import { out, setupAi } from '../helpers/ai-setup'
import { HOUR, MIN } from '../helpers/flow-setup'

const ASK = '问问对方视频大概什么时候能发（测试）'

function setup(settings: Parameters<typeof setupAi>[0] = {}) {
  const s = setupAi(settings)
  const instruct = (creatorId: number, extra: { sendNow?: boolean; confirmedEnd?: boolean; instruction?: string } = {}) =>
    s.ai.instruct({ creatorId, instruction: extra.instruction ?? ASK, sendNow: extra.sendNow ?? false, confirmedEnd: extra.confirmedEnd })
  return { ...s, instruct }
}

describe('让 AI 写', () => {
  it('不管档位都先变草稿；提示词里有指令和「以它为准」，触发记为「指令」', async () => {
    const s = setup({ settings: { tierGlobal: 'auto' } })
    const c = s.creator('15558001', { stage: STAGE.talking })
    s.primary.push({ text: out({ reply: 'When do you think the video will be ready? (test)' }) })
    const r = await s.instruct(c.id)
    expect(r.kind).toBe('draft')
    const run = getRun(s.db, (r as { runId: number }).runId)!
    expect(run).toMatchObject({ trigger: 'instruction', outcome: 'draft', tier: 'draft', draftText: 'When do you think the video will be ready? (test)' })
    expect(run.info?.instruction).toBe(ASK)
    expect(s.primary.calls[0]!.user).toContain(ASK)
    expect(s.primary.calls[0]!.user).toContain('这是运营者本人的指令，这一条消息以它为准；措辞和语气仍按回复规则')
    await s.flush()
    expect(s.sentTo(c.phone)).toHaveLength(0)
  })

  it('勾了直接发送且没被拦：进发件箱发出，ai_runs 记最终文字和改动程度；发出后不触发人工参与', async () => {
    const s = setup()
    const c = s.creator('15558002', { stage: STAGE.talking })
    s.primary.push({ text: out({ reply: 'Quick check on the video (test)' }) })
    const r = await s.instruct(c.id, { sendNow: true })
    expect(r.kind).toBe('queued')
    await s.flush()
    expect(s.sentTo(c.phone).map((m) => m.text)).toEqual(['Quick check on the video (test)'])
    s.runDelayed()
    expect(s.get(c.id).takeoverUntil).toBeNull()
    const run = getRun(s.db, (r as { runId: number }).runId)!
    expect(run).toMatchObject({ outcome: 'sent', finalText: 'Quick check on the video (test)', editRatio: 0 })
    // 直接发送时没勾选的意向建议不写入
    expect(run.suggestions.map((x) => x.status)).toEqual(['discarded'])
    expect(s.get(c.id).intentNote).toBeNull()
  })

  it('勾了直接发送但命中拦截：只放进草稿并写原因，不进「需要你处理」', async () => {
    const s = setup()
    const c = s.creator('15558003', { stage: STAGE.talking })
    s.primary.push({ text: out({ reply: 'see https://unknown.example.test (test)' }) })
    const r = await s.instruct(c.id, { sendNow: true })
    expect(r.kind).toBe('draft')
    expect((r as { reasons: string[] }).reasons.join()).toContain('链接')
    expect(s.aiTasks(c.id)).toHaveLength(0)
    expect(s.alerts(c.id).filter((a) => a.kind === 'attention')).toHaveLength(0)
  })

  it('人工参与、暂停 AI、AI 总开关关闭、产品讲解阶段都能用，草稿发出照常走发件箱', async () => {
    const s = setup()
    const a = s.creator('15558004', { stage: STAGE.talking })
    const b = s.creator('15558005', { stage: STAGE.explain })
    s.conn.simulateManualSend(a.phone, 'my own answer (test)')
    s.runDelayed()
    expect(s.get(a.id).takeoverUntil).not.toBeNull()
    pauseAi(s.flowCtx, a.id)
    s.save({ enabled: false })
    s.primary.push({ text: out({ reply: 'engaged reply (test)' }) })
    s.primary.push({ text: out({ reply: 'explain reply (test)' }) })
    const ra = await s.instruct(a.id, { sendNow: true })
    const rb = await s.instruct(b.id, { sendNow: true })
    expect([ra.kind, rb.kind]).toEqual(['queued', 'queued'])
    await s.flush()
    expect(s.sentTo(a.phone).map((m) => m.text)).toContain('engaged reply (test)')
    expect(s.sentTo(b.phone).map((m) => m.text)).toContain('explain reply (test)')
  })

  it('骗子不能用；明确拒绝要先确认，确认后能发', async () => {
    const s = setup()
    const bad = s.creator('15558006', { stage: STAGE.talking })
    markScammer(s.flowCtx, bad.id, '测试')
    await expect(s.instruct(bad.id)).rejects.toThrow('骗子')
    const no = s.creator('15558007', { stage: STAGE.talking })
    updateCreators(s.db, s.clock, [no.id], { stage: STAGE.refused })
    const first = await s.instruct(no.id, { sendNow: true })
    expect(first.kind).toBe('needConfirm')
    expect(s.primary.calls).toHaveLength(0)
    s.primary.push({ text: out({ reply: 'one last note (test)' }) })
    const second = await s.instruct(no.id, { sendNow: true, confirmedEnd: true })
    expect(second.kind).toBe('queued')
    await s.flush()
    expect(s.sentTo(no.phone).map((m) => m.text)).toEqual(['one last note (test)'])
  })

  it('指令写「把他标为通过」：清单和阶段不动；AI 的建议照草稿流程等勾选，直接发送时也不自动应用', async () => {
    const s = setup()
    const c = s.creator('15558008', { stage: STAGE.prep })
    const before = { stage: s.get(c.id).stage, list: checklistOf(s.get(c.id)).map((x) => x.status) }
    s.primary.push({ text: out({ reply: 'Got it, thanks! (test)', intent_note: null, suggested_stage: '清单:报名填表' }) })
    const r = await s.instruct(c.id, { instruction: '把他标为通过（测试）', sendNow: true })
    expect(r.kind).toBe('draft')
    expect((r as { reasons: string[] }).reasons.join()).toContain('勾选')
    const run = getRun(s.db, (r as { runId: number }).runId)!
    expect(run.suggestions.map((x) => x.status)).toEqual(['pending'])
    expect({ stage: s.get(c.id).stage, list: checklistOf(s.get(c.id)).map((x) => x.status) }).toEqual(before)
    // 我不勾建议、只发文字：资料仍不动
    sendDraft(s.flowCtx, run.id, run.draftText!, [])
    await s.flush()
    expect({ stage: s.get(c.id).stage, list: checklistOf(s.get(c.id)).map((x) => x.status) }).toEqual(before)
  })

  it('计入每日上限：到上限后不能用', async () => {
    const s = setup({ settings: { dailyCallLimit: 1 } })
    const c = s.creator('15558009', { stage: STAGE.talking })
    s.primary.push({ text: out() })
    await s.instruct(c.id)
    await expect(s.instruct(c.id)).rejects.toThrow('上限')
  })

  it('常用指令：内置 4 条示例，可以保存修改（去空、去重）', () => {
    const s = setup()
    expect(getQuickInstructions(s.db)).toEqual([...DEFAULT_QUICK_INSTRUCTIONS])
    expect(saveQuickInstructions(s.db, s.clock, [' 甲（测试） ', '甲（测试）', '', '乙（测试）'])).toEqual(['甲（测试）', '乙（测试）'])
    expect(getQuickInstructions(s.db)).toEqual(['甲（测试）', '乙（测试）'])
  })
})

describe('重新生成', () => {
  it('作废旧草稿和建议，按原来的回复触发重新调用（最多到草稿）', async () => {
    const s = setup({ settings: { tierGlobal: 'draft' } })
    const c = s.creator('15558010', { stage: STAGE.talking })
    s.primary.push({ text: out({ reply: 'first (test)', intent_note: '想先看样品（测试）' }) })
    s.conn.simulateReply(c.phone, 'hello? (test)')
    await s.advanceAi(2 * MIN)
    const [d] = s.drafts(c.id)
    s.save({ tierGlobal: 'auto' })
    s.primary.push({ text: out({ reply: 'second (test)' }) })
    const r = await s.ai.regenerate(d!.id)
    expect(getRun(s.db, d!.id)).toMatchObject({ outcome: 'void' })
    expect(getRun(s.db, d!.id)!.suggestions.map((x) => x.status)).toEqual(['void'])
    const next = getRun(s.db, (r as { runId: number }).runId)!
    expect(next).toMatchObject({ trigger: 'reply', outcome: 'draft', draftText: 'second (test)' })
    expect(next.refs).toEqual(d!.refs)
    expect(s.primary.calls[1]!.user).toContain('hello? (test)')
  })

  it('原来是指令：带同一条指令重新调用', async () => {
    const s = setup()
    const c = s.creator('15558011', { stage: STAGE.talking })
    s.primary.push({ text: out({ reply: 'v1 (test)' }) })
    const r1 = await s.instruct(c.id)
    s.primary.push({ text: out({ reply: 'v2 (test)' }) })
    const r2 = await s.ai.regenerate((r1 as { runId: number }).runId)
    expect(getRun(s.db, (r1 as { runId: number }).runId)!.outcome).toBe('void')
    const next = getRun(s.db, (r2 as { runId: number }).runId)!
    expect(next).toMatchObject({ trigger: 'instruction', draftText: 'v2 (test)' })
    expect(next.info?.instruction).toBe(ASK)
    expect(s.primary.calls[1]!.user).toContain(ASK)
    s.clock.advance(HOUR)
  })
})
