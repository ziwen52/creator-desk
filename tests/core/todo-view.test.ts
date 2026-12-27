/** 0.7.3 待办页：一人一行、按重要程度分组、每种操作之后列表立刻变、通知不进主列表。数据都是虚构的。 */
import { describe, expect, it } from 'vitest'
import { applyDraftOnly, discardDraft, noReply, openDrafts, sendDraft, todoView } from '../../src/core/ai'
import { updateCreators } from '../../src/core/creators'
import {
  acknowledgeAllNotices,
  approveItem,
  dismissAlert,
  explain,
  listHints,
  markArrived,
  markFeedback,
  markReceived,
  markVideoPublished,
  needsAttention,
  notifyMe,
  rejectItem,
  remindSnoozed,
  snoozeCreator,
  useHint
} from '../../src/core/flow'
import { STAGE } from '../../src/core/stages'
import { out, setupAi } from '../helpers/ai-setup'
import { DAY, HOUR, MIN, setupFlow } from '../helpers/flow-setup'

type S = ReturnType<typeof setupFlow>
const kindsOf = (s: S, id: number): string[] => todoView(s.ctx).people.find((p) => p.creatorId === id)?.items.map((i) => i.kind) ?? []

/** 一位达人同时有四类事：需要你处理、草稿、两项审核、新回复、提醒 */
async function busy() {
  const s = setupAi({ settings: { tierGlobal: 'draft' } })
  const c = s.creator('15559001', { stage: STAGE.prep })
  s.primary.push({ text: out({ reply: 'Thanks, noted (test).' }) })
  s.conn.simulateReply(c.phone, 'here you go\nsecond line')
  await s.advanceAi(2 * MIN)
  markArrived(s.flowCtx, c.id, 'amazon')
  markArrived(s.flowCtx, c.id, 'tk')
  notifyMe(s.flowCtx, { key: 'test:todo', creatorId: c.id, kind: 'todo', title: `${c.name}：该看一下了`, body: '说明' })
  needsAttention(s.flowCtx, c.id, '测试：对方问了金额')
  return { s, c, draft: openDrafts(s.db, c.id)[0]! }
}

describe('一人一行', () => {
  it('同一位达人有多件事只有一行，按重要程度排，各自带自己的操作编号', async () => {
    const { s, c, draft } = await busy()
    const { people } = todoView(s.ctx)
    expect(people).toHaveLength(1)
    expect(people[0]).toMatchObject({ creatorId: c.id, name: c.name, stage: STAGE.prep })
    const items = people[0]!.items
    expect(items.map((i) => i.kind)).toEqual(['attention', 'draft', 'review', 'review', 'reply', 'reminder'])
    expect(items[0]).toMatchObject({ text: '测试：对方问了金额', alertId: expect.any(Number) })
    expect(items[1]).toMatchObject({ draftId: draft.id, text: 'Thanks, noted (test).' })
    expect(items.slice(2, 4).map((i) => [i.item, i.text])).toEqual([['amazon', '亚马逊主页待审核'], ['tk', 'TK 账号待审核']])
    expect(items[4]!.text).toBe('here you go second line')
    expect(items[5]!.text).toBe('该看一下了')
  })

  it('按最重要的事分组，同组里等得久的在前', () => {
    const s = setupFlow()
    const [a, b, c, d] = ['15559011', '15559012', '15559013', '15559014'].map((p) => s.creator(p, { stage: STAGE.talking }))
    s.conn.simulateReply(a!.phone, 'first')
    s.clock.advance(MIN)
    s.conn.simulateReply(b!.phone, 'second')
    s.clock.advance(MIN)
    markArrived(s.ctx, c!.id, 'form')
    s.clock.advance(MIN)
    needsAttention(s.ctx, d!.id, '测试')
    expect(todoView(s.ctx).people.map((p) => p.creatorId)).toEqual([d!.id, c!.id, a!.id, b!.id])
  })

  it('没有文字的消息写明类型', () => {
    const s = setupFlow()
    const c = s.creator('15559015', { stage: STAGE.explain })
    s.conn.simulateReply(c.phone, '', { type: 'image' })
    expect(todoView(s.ctx).people[0]!.items[0]!.text).toBe('发来一张图片')
  })
})

describe('处理完一件，列表立刻变', () => {
  it('发送草稿：草稿、需要你处理、新回复马上消失（不用等真的发出）；没发出去新回复会回来', async () => {
    const { s, c, draft } = await busy()
    sendDraft(s.flowCtx, draft.id, draft.draftText!)
    expect(kindsOf(s, c.id)).toEqual(['review', 'review', 'reminder'])
    s.db.prepare(`UPDATE outbox SET status = 'failed'`).run()
    expect(kindsOf(s, c.id)).toEqual(['review', 'review', 'reply', 'reminder'])
  })

  it('通过、打回清单项：只去掉那一项', async () => {
    const { s, c } = await busy()
    approveItem(s.ctx, c.id, 'amazon')
    expect(todoView(s.ctx).people[0]!.items.filter((i) => i.kind === 'review').map((i) => i.item)).toEqual(['tk'])
    rejectItem(s.ctx, c.id, 'tk', '账号打不开')
    expect(kindsOf(s, c.id)).not.toContain('review')
  })

  it('知道了：只去掉那一条提醒', async () => {
    const { s, c } = await busy()
    dismissAlert(s.ctx, todoView(s.ctx).people[0]!.items.at(-1)!.alertId!)
    expect(kindsOf(s, c.id)).toEqual(['attention', 'draft', 'review', 'review', 'reply'])
  })

  it('不用回复：丢弃草稿，清掉需要你处理、新回复、提醒；等审核的留着；对方再发消息照常出现', async () => {
    const { s, c, draft } = await busy()
    noReply(s.flowCtx, c.id)
    expect(kindsOf(s, c.id)).toEqual(['review', 'review'])
    expect(s.runs(c.id).find((r) => r.id === draft.id)!.outcome).toBe('discarded')
    s.clock.advance(MIN)
    s.conn.simulateReply(c.phone, 'one more')
    expect(kindsOf(s, c.id)).toContain('reply')
  })

  it('丢弃草稿、只应用建议：草稿和需要你处理消失，新回复还在', async () => {
    const one = await busy()
    discardDraft(one.s.flowCtx, one.draft.id)
    expect(kindsOf(one.s, one.c.id)).toEqual(['review', 'review', 'reply', 'reminder'])
    const two = await busy()
    applyDraftOnly(two.s.flowCtx, two.draft.id, [])
    expect(kindsOf(two.s, two.c.id)).toEqual(['review', 'review', 'reply', 'reminder'])
  })

  it('稍后：移到「稍后提醒」，事还在；到点回到列表', async () => {
    const { s, c } = await busy()
    const until = snoozeCreator(s.ctx, c.id, '1h')
    let v = todoView(s.ctx)
    expect(v.people).toEqual([])
    expect(v.snoozed).toMatchObject([{ creatorId: c.id, snoozeUntil: until }])
    expect(v.snoozed[0]!.items).toHaveLength(6)
    s.clock.advance(HOUR + MIN)
    remindSnoozed(s.flowCtx)
    v = todoView(s.ctx)
    expect(v.people.map((p) => p.creatorId)).toEqual([c.id])
    expect(v.snoozed).toEqual([])
  })

  it('一键提示：用掉后变成等你审核', () => {
    const s = setupFlow()
    const c = s.creator('15559016', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, '', { type: 'video' })
    const p = todoView(s.ctx).people[0]!
    expect(p.items.map((i) => i.kind)).toEqual(['reply', 'reminder'])
    expect(p.items[1]).toMatchObject({ text: '收到视频 → 设为验证视频？', hint: { kind: 'hint' } })
    useHint(s.ctx, listHints(s.ctx, c.id)[0]!.id, 'video')
    expect(kindsOf(s, c.id)).toEqual(['review', 'reply'])
  })
})

describe('通知', () => {
  it('不进主列表；达人在主列表里就不单独通知；「全部知道了」只清通知', () => {
    const s = setupFlow()
    s.conn.addContact('15559021')
    s.conn.simulateReply('15559021', 'hello, I want to collaborate')
    expect(todoView(s.ctx)).toMatchObject({ people: [{ items: [{ kind: 'reply' }] }], notices: [] })
    const c = s.creator('15559022', { stage: STAGE.talking })
    notifyMe(s.ctx, { key: 'test:a', creatorId: c.id, title: '测试通知', body: '' })
    notifyMe(s.ctx, { key: 'test:b', creatorId: null, title: '系统提示', body: '' })
    const v = todoView(s.ctx)
    expect(v.people).toHaveLength(1)
    expect(v.notices.map((a) => a.title).sort()).toEqual(['测试通知', '系统提示'])
    acknowledgeAllNotices(s.ctx)
    expect(todoView(s.ctx)).toMatchObject({ people: [{ items: [{ kind: 'reply' }] }], notices: [], oldNotices: [] })
  })
})

describe('我点完按钮的提示', () => {
  it('AI 没接手时，点「通过」的提示进通知，不让这位达人留在列表里', () => {
    const s = setupFlow()
    const c = s.creator('15559023', { stage: STAGE.prep })
    markArrived(s.ctx, c.id, 'video')
    approveItem(s.ctx, c.id, 'video')
    const v = todoView(s.ctx)
    expect(v.people).toEqual([])
    expect(v.notices.map((a) => a.title)).toEqual([expect.stringContaining('我通过了「验证视频」')])
  })
})

describe('合作类型未定', () => {
  it('收货后不走任何分支，只提醒我选；选了提醒消失、按所选的类型继续', async () => {
    const s = setupFlow()
    const c = s.creator('15559031', { stage: STAGE.shipped })
    expect(c.coopType).toBe('未定')
    markReceived(s.ctx, c.id)
    const coop = () => todoView(s.ctx).people.find((p) => p.creatorId === c.id)?.items.find((i) => i.coopType)
    expect(coop()).toMatchObject({ kind: 'reminder', text: '请选合作类型' })
    expect(explain(s.ctx, c.id)).toMatchObject({ next: null, blockers: ['合作类型未定'] })
    await s.advance(20 * DAY, 6 * HOUR)
    expect(s.tasksFor(c.id)).toHaveLength(0)
    expect(s.alertsFor(c.id).filter((a) => a.title.startsWith('该'))).toHaveLength(0)
    expect(() => markVideoPublished(s.ctx, c.id, '')).toThrow('请先选合作类型')
    expect(() => markFeedback(s.ctx, c.id, '')).toThrow('请先选合作类型')

    updateCreators(s.db, s.clock, [c.id], { coopType: '私下反馈' })
    expect(coop()).toBeUndefined()
    expect(explain(s.ctx, c.id).next).not.toBeNull()
    expect(() => markVideoPublished(s.ctx, c.id, '')).toThrow('私下反馈')
    markFeedback(s.ctx, c.id, '')
    expect(s.get(c.id).stage).toBe(STAGE.feedback)
  })

  it('发给 AI 的内容写「合作类型：未定」，不假设要拍视频，也没有收货后的分支', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const c = s.creator('15559032', { stage: STAGE.received })
    s.primary.push({ text: out() })
    s.conn.simulateReply(c.phone, 'what is next? (test)')
    await s.advanceAi(2 * MIN)
    const user = s.primary.calls[0]!.user
    expect(user).toContain('合作类型：未定')
    expect(user).toContain('不要假设对方要拍视频')
    expect(user).not.toContain('合作类型：TK 视频')
    expect(user).not.toContain('对方说视频发了')
  })
})
