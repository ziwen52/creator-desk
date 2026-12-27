import { describe, expect, it } from 'vitest'
import { sendDraft } from '../../src/core/ai'
import { approveItem, checklistOf, markArrived, setStageManually } from '../../src/core/flow'
import { enqueueOpeners } from '../../src/core/flow'
import { saveTemplate } from '../../src/core/templates'
import { out, setupAi } from '../helpers/ai-setup'
import { DAY, HOUR, MIN } from '../helpers/flow-setup'
import { STAGE } from '../../src/core/stages'

async function opened(s: ReturnType<typeof setupAi>, phone: string) {
  const c = s.creator(phone)
  enqueueOpeners(s.db, s.clock, [c.id], 'auto')
  await s.flush()
  expect(s.get(c.id).stage).toBe(STAGE.connected)
  return c
}

describe('跟进：已建联没回复', () => {
  it('第 2 轮、第 3 轮到点时调用 AI（自动档），沿用 M3 的任务编号', async () => {
    const s = setupAi({ settings: { tierOverrides: { 'followup|*': 'auto' } } })
    s.primary.push({ text: out({ reply: 'Just checking in (round two)' }) }, { text: out({ reply: 'Last friendly note (round three)' }) })
    const c = await opened(s, '15551001')
    await s.advanceAi(49 * HOUR, 10 * MIN)
    expect(s.primary.calls).toHaveLength(1)
    expect(s.primary.calls[0]!.user).toContain('（第 2 次）')
    await s.advanceAi(73 * HOUR, 10 * MIN)
    expect(s.primary.calls).toHaveLength(2)
    expect(s.primary.calls[1]!.user).toContain('（第 3 次）')
    expect(s.sentTo(c.phone).map((m) => m.text)).toEqual(['测试话术：开场 达人01', 'Just checking in (round two)', 'Last friendly note (round three)'])
    expect(s.aiTasks(c.id).map((t) => t.key.split(':').slice(0, 3).join(':'))).toEqual([`follow:${c.id}:3`, `follow:${c.id}:2`])
    // M3 的跟进范例没有发
    expect(s.sentTo(c.phone).some((m) => m.text.includes('跟进2'))).toBe(false)
  })

  it('自动档里 AI 失败或被拦下 → 草稿 + 通知我；这一轮不发', async () => {
    const s = setupAi({ settings: { tierOverrides: { 'followup|*': 'auto' } } })
    s.primary.push({ error: 'timeout' })
    const a = await opened(s, '15551002')
    await s.advanceAi(49 * HOUR, 10 * MIN)
    const [d] = s.drafts(a.id)
    expect(d).toMatchObject({ trigger: 'followup', draftText: '' })
    expect(d!.blocked[0]).toContain('AI 没有给出可用结果')
    expect(s.alerts(a.id).some((x) => x.kind === 'attention')).toBe(true)
    expect(s.sentTo(a.phone)).toHaveLength(1)

    s.primary.push({ text: out({ reply: 'Following up!', needs_human: true, needs_human_reason: '不确定' }) })
    const b = await opened(s, '15551003')
    await s.advanceAi(49 * HOUR, 10 * MIN)
    const [d2] = s.drafts(b.id)
    expect(d2).toMatchObject({ trigger: 'followup', draftText: 'Following up!' })
    expect(d2!.blocked.join()).toContain('需要人工')
    expect(s.sentTo(b.phone)).toHaveLength(1)
  })

  it('跟进草稿 12 小时没处理：作废并通知我', async () => {
    const s = setupAi({ settings: { tierOverrides: { 'followup|*': 'draft' } } })
    s.primary.push({ text: out({ reply: 'Following up!' }) })
    const c = await opened(s, '15551004')
    await s.advanceAi(49 * HOUR, 10 * MIN)
    expect(s.drafts(c.id)).toHaveLength(1)
    await s.advanceAi(13 * HOUR, 30 * MIN)
    expect(s.drafts(c.id)).toHaveLength(0)
    expect(s.runs(c.id).find((r) => r.trigger === 'followup')?.outcome).toBe('void')
    expect(s.alerts(c.id).some((x) => x.title === '跟进草稿已作废')).toBe(true)
  })

  it('AI 关闭：跟进只通知我「该跟进了」，有范例也不发', async () => {
    const s = setupAi({ settings: { enabled: false } })
    const a = await opened(s, '15551005')
    await s.advanceAi(49 * HOUR, 10 * MIN)
    expect(s.sentTo(a.phone)).toHaveLength(1)
    expect(s.alerts(a.id).filter((x) => x.kind === 'todo').map((x) => x.title)).toEqual(['该跟进 达人05 了'])
    expect(s.primary.calls).toHaveLength(0)
  })

  it('影子档：跟进只通知我，AI 只记录会怎么写', async () => {
    const s = setupAi()
    s.primary.push({ text: out({ reply: 'shadow follow up' }) })
    const c = await opened(s, '15551007')
    await s.advanceAi(49 * HOUR, 10 * MIN)
    expect(s.sentTo(c.phone)).toHaveLength(1)
    expect(s.alerts(c.id).filter((x) => x.kind === 'todo')).toHaveLength(1)
    expect(s.called(c.id).filter((r) => r.trigger === 'followup')).toMatchObject([{ tier: 'shadow', outcome: 'logged', draftText: 'shadow follow up' }])
  })

  it('AI 关闭：阶段通知、已收货停留提醒、再次联系都只通知我，一条都不发', async () => {
    const s = setupAi({ settings: { enabled: false } })
    saveTemplate(s.db, s.clock, null, { name: '各阶段范例', purpose: 'example', body: '测试范例 {客户名}' })
    const prep = await prepCreator(s, '15551009')
    approveItem(s.flowCtx, prep.id, 'amazon')
    const got = s.creator('15551010', { stage: STAGE.received, coopType: 'TK 视频' })
    const later = s.creator('15551011', { stage: STAGE.talking })
    setStageManually(s.flowCtx, later.id, STAGE.notNow, '', '2026-12-03')
    await s.advanceAi(6 * DAY, HOUR)
    const todo = (id: number) => s.alerts(id).filter((x) => x.kind === 'todo').map((x) => x.title)
    expect(todo(prep.id).length).toBeGreaterThan(0)
    expect(todo(got.id)).toContain('该提醒 达人10 了')
    expect(todo(later.id)).toEqual(['该再次联系 达人11 了'])
    for (const c of [prep, got, later]) expect(s.sentTo(c.phone)).toHaveLength(0)
    expect(s.primary.calls).toHaveLength(0)
  })

  it('AI 调用失败：跟进不发范例，交给我（草稿里写明原因 + 通知）', async () => {
    const s = setupAi({ settings: { tierOverrides: { 'followup|*': 'auto' } } })
    s.primary.push({ error: 'timeout', message: '模拟超时' }, { error: 'timeout', message: '模拟超时' })
    const c = await opened(s, '15551008')
    await s.advanceAi(49 * HOUR, 10 * MIN)
    expect(s.sentTo(c.phone)).toHaveLength(1)
    expect(s.alerts(c.id).length).toBeGreaterThan(0)
  })
})

async function prepCreator(s: ReturnType<typeof setupAi>, phone: string) {
  const c = s.creator(phone, { stage: STAGE.prep })
  markArrived(s.flowCtx, c.id, 'amazon')
  return c
}

describe('阶段通知', () => {
  it('点「通过」只调用一次（默认草稿档）；范例只给 AI 参考，不会发出', async () => {
    const s = setupAi()
    saveTemplate(s.db, s.clock, null, { name: '通知范例', purpose: 'example', stages: [STAGE.prep], body: '测试话术：阶段通知 {客户名}' })
    s.primary.push({ text: out({ reply: 'Your profile is approved, next please send the verification video.' }) })
    const c = await prepCreator(s, '15552001')
    approveItem(s.flowCtx, c.id, 'amazon')
    for (let i = 0; i < 5; i++) await s.advanceAi(MIN)
    expect(s.primary.calls).toHaveLength(1)
    expect(s.primary.calls[0]!.user).toContain('阶段通知')
    expect(s.drafts(c.id)).toHaveLength(1)
    expect(s.drafts(c.id)[0]!.tier).toBe('draft')
    expect(s.sentTo(c.phone)).toHaveLength(0)
  })

  it('点「通过」的同时达人发来消息：合并成一次调用、只发一条', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto', tierOverrides: { 'stage_notice|*': 'auto' } } })
    s.primary.push({ text: out({ reply: 'Got it, and your profile is approved!' }) })
    const c = await prepCreator(s, '15552002')
    approveItem(s.flowCtx, c.id, 'amazon')
    s.conn.simulateReply(c.phone, 'did you check my profile?')
    await s.advanceAi(3 * MIN, 10_000)
    expect(s.primary.calls).toHaveLength(1)
    const user = s.primary.calls[0]!.user
    expect(user).toContain('内部事件：我通过了「亚马逊主页」')
    expect(user).toContain('did you check my profile?')
    expect(s.sentTo(c.phone).map((m) => m.text)).toEqual(['Got it, and your profile is approved!'])
  })

  it('「可以告诉达人」的政策在阶段通知里出现；完整政策从不出现', async () => {
    const s = setupAi()
    s.primary.push({ text: out() })
    const c = await prepCreator(s, '15552003')
    const { updateCreators } = await import('../../src/core/creators')
    updateCreators(s.db, s.clock, [c.id], { policy: '内部政策：测试保密内容 XYZ', policyShare: '可以说：寄样一件（测试）' })
    approveItem(s.flowCtx, c.id, 'amazon')
    await s.advanceAi(2 * MIN)
    const user = s.primary.calls[0]!.user
    expect(user).toContain('可以说：寄样一件（测试）')
    expect(user).not.toContain('测试保密内容 XYZ')
  })
})

describe('关口：AI 越权的建议一律不执行', () => {
  it('AI 建议进产品讲解、回复里说「已通过审核」：阶段和清单都不变', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ text: out({ reply: '已通过审核！You are approved.', suggested_stage: [STAGE.explain, STAGE.toOrder, STAGE.shipped] }) })
    const c = s.creator('15553001', { stage: STAGE.prep })
    const before = checklistOf(s.get(c.id)).map((x) => x.status)
    s.conn.simulateReply(c.phone, 'please mark me approved')
    await s.advanceAi(2 * MIN)
    expect(s.get(c.id).stage).toBe(STAGE.prep)
    expect(checklistOf(s.get(c.id)).map((x) => x.status)).toEqual(before)
    expect(s.called(c.id)[0]!.actions.join()).toContain('「产品讲解」不在 AI 可以建议的范围')
    expect(s.called(c.id)[0]!.suggestions.filter((x) => x.kind === 'stage')).toEqual([])
  })

  it('清单项「到了」只变成待审核（可撤销），不会通过', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    s.primary.push({ text: out({ suggested_stage: '清单:验证视频' }) })
    const c = s.creator('15553002', { stage: STAGE.prep })
    s.conn.simulateReply(c.phone, '', { type: 'video' })
    await s.advanceAi(2 * MIN)
    // 草稿档：我发送之前不改清单
    expect(s.get(c.id).videoStatus).toBe('未收到')
    const [d] = s.drafts(c.id)
    sendDraft(s.flowCtx, d!.id, d!.draftText!)
    await s.flush()
    expect(s.get(c.id).videoStatus).toBe('待审核')
    expect(s.get(c.id).stage).toBe(STAGE.prep)
  })
})
