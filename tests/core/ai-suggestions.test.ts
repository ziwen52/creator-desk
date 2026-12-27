/**
 * v0.6.0：AI 的判断先保存为「建议」，我确认前不写入资料。
 * 输出、聊天内容都是虚构的测试文字。
 */
import { describe, expect, it } from 'vitest'
import { applyDraftOnly, discardDraft, getRun, sendDraft } from '../../src/core/ai'
import { checklistOf, listLog, pauseAi, setStageManually, undoLog } from '../../src/core/flow'
import { cancelTask, getTaskByKey } from '../../src/core/outbox'
import { out, setupAi } from '../helpers/ai-setup'
import { MIN } from '../helpers/flow-setup'
import { STAGE } from '../../src/core/stages'

/** 一条带全部种类建议的输出 */
const rich = () =>
  out({
    reply: 'Thanks, got your info! (test)',
    intent_note: '愿意合作（测试）',
    extracted: { tk_account: '@test.creator_v6', amazon_profile_url: 'https://www.amazon.com/shop/testcreatorv6' },
    suggested_stage: ['清单:亚马逊主页', '清单:验证视频']
  })

async function draftFor(s: ReturnType<typeof setupAi>, phone: string) {
  s.primary.push({ text: rich() })
  const c = s.creator(phone, { stage: STAGE.prep })
  sendProof(s, c.phone)
  await s.advanceAi(2 * MIN)
  const [d] = s.drafts(c.id)
  expect(d).toBeDefined()
  return { c, d: d! }
}

/** 对方真的发来链接和视频（0.7.2：建议「清单：亚马逊主页 / 验证视频」要有对应类型的消息才能应用） */
function sendProof(s: ReturnType<typeof setupAi>, phone: string) {
  s.conn.simulateReply(phone, 'https://www.amazon.com/shop/testcreatorv6 (test)')
  s.conn.simulateReply(phone, '', { type: 'video' })
}

const snapshot = (s: ReturnType<typeof setupAi>, id: number) => {
  const c = s.get(id)
  return { stage: c.stage, intentNote: c.intentNote, tkAccount: c.tkAccount, amazonUrl: c.amazonUrl, checklist: checklistOf(c).map((x) => x.status), recontactOn: c.recontactOn }
}

describe('草稿档：建议确认前不写入资料', () => {
  it('不点发送：资料、阶段、清单都不变；草稿上每条建议一个（默认勾上的）选项', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const before = (() => {
      const c = s.creator('15556001', { stage: STAGE.prep })
      return { id: c.id, snap: snapshot(s, c.id) }
    })()
    s.primary.push({ text: rich() })
    sendProof(s, s.get(before.id).phone)
    await s.advanceAi(10 * MIN)
    expect(snapshot(s, before.id)).toEqual(before.snap)
    const [d] = s.drafts(before.id)
    expect(d!.suggestions.map((x) => [x.id, x.status])).toEqual([
      ['intent', 'pending'],
      ['tk', 'pending'],
      ['amazon', 'pending'],
      ['stage:清单:亚马逊主页', 'pending'],
      ['stage:清单:验证视频', 'pending']
    ])
    expect(listLog(s.db, before.id, 20).filter((l) => l.kind !== 'stage')).toHaveLength(0)
  })

  it('点发送后要等文字真的发出才应用，而且只应用勾选的', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const { c, d } = await draftFor(s, '15556002')
    sendDraft(s.flowCtx, d.id, d.draftText!, ['intent', 'stage:清单:验证视频'])
    // 还在发件箱里：不改
    expect(s.get(c.id).intentNote).toBeNull()
    expect(getRun(s.db, d.id)!.suggestions.filter((x) => x.status === 'queued').map((x) => x.id)).toEqual(['intent', 'stage:清单:验证视频'])
    await s.flush()
    expect(s.sentTo(c.phone).map((m) => m.text)).toEqual(['Thanks, got your info! (test)'])
    const after = s.get(c.id)
    expect(after.intentNote).toBe('愿意合作（测试）')
    expect(after.videoStatus).toBe('待审核')
    // 没勾选的不改
    expect(after.tkAccount).toBeNull()
    expect(after.amazonUrl).toBeNull()
    expect(after).toMatchObject({ amazonStatus: '未收到', tkStatus: '未收到' })
    const sug = getRun(s.db, d.id)!.suggestions
    expect(sug.find((x) => x.id === 'tk')!.status).toBe('discarded')
    expect(sug.find((x) => x.id === 'intent')!.status).toBe('applied')
  })

  it('丢弃：不改任何资料', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const { c, d } = await draftFor(s, '15556003')
    const snap = snapshot(s, c.id)
    discardDraft(s.flowCtx, d.id)
    await s.advanceAi(5 * MIN)
    expect(snapshot(s, c.id)).toEqual(snap)
    expect(getRun(s.db, d.id)!.suggestions.every((x) => x.status === 'discarded')).toBe(true)
    expect(s.sentTo(c.phone)).toHaveLength(0)
  })

  it('只应用建议，不回复：只改不发；每一项写变化记录、可撤销', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const { c, d } = await draftFor(s, '15556004')
    applyDraftOnly(s.flowCtx, d.id, ['tk', 'stage:清单:亚马逊主页'])
    await s.advanceAi(5 * MIN)
    expect(s.sentTo(c.phone)).toHaveLength(0)
    expect(s.aiTasks(c.id)).toHaveLength(0)
    expect(s.get(c.id)).toMatchObject({ tkAccount: '@test.creator_v6', tkAccountAi: true, amazonStatus: '待审核', tkStatus: '待审核', intentNote: null, videoStatus: '未收到' })
    expect(getRun(s.db, d.id)!.outcome).toBe('applied')
    const log = listLog(s.db, c.id, 20).filter((l) => l.kind === 'checklist')
    // 写入 TK 账号、TK 那一项待审核、亚马逊那一项待审核
    expect(log.length).toBe(3)
    for (const l of log) expect(l.undoable).toBe(true)
    undoLog(s.flowCtx, log.find((l) => l.to === '亚马逊主页：待审核')!.id)
    expect(s.get(c.id)).toMatchObject({ amazonStatus: '未收到', tkStatus: '待审核' })
  })

  it('应用前重新检查：阶段已经变了的建议跳过并说明', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft', mergeWaitSec: 60 } })
    const { c, d } = await draftFor(s, '15556005')
    setStageManually(s.flowCtx, c.id, STAGE.notNow, '测试：我改了阶段')
    applyDraftOnly(s.flowCtx, d.id, ['stage:清单:验证视频'])
    const sug = getRun(s.db, d.id)!.suggestions.find((x) => x.id === 'stage:清单:验证视频')!
    expect(sug.status).toBe('skipped')
    expect(sug.note).toContain(STAGE.prep)
    expect(s.get(c.id).videoStatus).toBe('未收到')
  })

  it('0.7.0：沟通中的清单建议，草稿确认（发出）后才生效：变待审核并进入合作准备中', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft', mergeWaitSec: 60 } })
    s.primary.push({ text: out({ reply: 'Thanks! (test)', suggested_stage: ['清单:验证视频'] }) })
    const c = s.creator('15556031', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'here is my video (test)', { type: 'video' })
    await s.advanceAi(2 * MIN)
    const [d] = s.drafts(c.id)
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.talking, videoStatus: '未收到' })
    sendDraft(s.flowCtx, d!.id, d!.draftText!)
    await s.advanceAi(2 * MIN)
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.prep, videoStatus: '待审核' })
  })

  it('reply 为空但有建议：草稿档显示一张只有建议的卡片', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    s.primary.push({ text: out({ reply: null, suggested_stage: STAGE.received, intent_note: null }) })
    const c = s.creator('15556006', { stage: STAGE.shipped })
    s.conn.simulateReply(c.phone, 'arrived (test)')
    await s.advanceAi(2 * MIN)
    const [d] = s.drafts(c.id)
    expect(d).toMatchObject({ draftText: null, outcome: 'draft' })
    expect(d!.suggestions.map((x) => x.value)).toEqual([STAGE.received])
    expect(s.get(c.id).stage).toBe(STAGE.shipped)
    applyDraftOnly(s.flowCtx, d!.id, ['stage:已收货'])
    expect(s.get(c.id).stage).toBe(STAGE.received)
  })

  it('对方又来新消息使草稿作废：未应用的建议一起作废；已点发送还没发出的也作废', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const { c, d } = await draftFor(s, '15556007')
    s.primary.push({ text: out({ reply: 'second (test)', intent_note: null }) })
    s.conn.simulateReply(c.phone, 'one more thing (test)')
    expect(getRun(s.db, d.id)!.outcome).toBe('void')
    expect(getRun(s.db, d.id)!.suggestions.every((x) => x.status === 'void')).toBe(true)

  })

  it('已点发送、文字还没发出时对方又来消息：发件箱取消这条，勾选的建议一起作废', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const { c, d } = await draftFor(s, '15556008')
    sendDraft(s.flowCtx, d.id, d.draftText!)
    s.primary.push({ text: out({ reply: 'later (test)', intent_note: null }) })
    s.clock.advance(1000)
    s.conn.simulateReply(c.phone, 'wait (test)')
    expect(getRun(s.db, d.id)!.suggestions.every((x) => x.status === 'void')).toBe(true)
    await s.flush()
    expect(s.sentTo(c.phone)).toHaveLength(0)
    expect(s.get(c.id)).toMatchObject({ intentNote: null, tkAccount: null, amazonStatus: '未收到' })
  })
})

describe('0.7.2：没有对应类型的消息，建议只记录、不应用', () => {
  it('对方只发文字：亚马逊主页、视频和阶段都不动，AI 记录写明原因', async () => {
    for (const tier of ['draft', 'auto'] as const) {
      const s = setupAi({ settings: { tierGlobal: tier } })
      s.primary.push({ text: rich() })
      const c = s.creator('15556041', { stage: STAGE.talking })
      s.conn.simulateReply(c.phone, 'I already sent my profile and video (test)')
      await s.advanceAi(2 * MIN)
      if (tier === 'draft') {
        const [d] = s.drafts(c.id)
        expect(d!.suggestions.map((x) => x.id)).toEqual(['intent', 'tk'])
        sendDraft(s.flowCtx, d!.id, d!.draftText!)
      }
      await s.flush()
      expect(s.sentTo(c.phone)).toHaveLength(1)
      expect(s.get(c.id)).toMatchObject({ stage: STAGE.talking, amazonStatus: '未收到', videoStatus: '未收到', amazonUrl: null })
      const actions = s.called(c.id)[0]!.actions.join()
      expect(actions).toContain('没有链接')
      expect(actions).toContain('没有视频')
    }
  })

  it('对方只发了链接：只有亚马逊主页能应用；以前发过的视频不算', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const c = s.creator('15556042', { stage: STAGE.talking })
    s.primary.push({ text: out({ intent_note: null }) }, { text: rich() })
    s.conn.simulateReply(c.phone, '', { type: 'video' })
    await s.advanceAi(3 * MIN)
    s.conn.simulateReply(c.phone, 'www.amazon.com/shop/testcreatorv6 (test)')
    await s.advanceAi(3 * MIN)
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.prep, amazonStatus: '待审核', videoStatus: '未收到' })
  })
})

describe('自动档：只有没问题的才应用，而且要等消息真正发出', () => {
  it('needs_human、低置信度、被拦截：不应用建议，整条转草稿', async () => {
    const cases = [
      out({ suggested_stage: STAGE.received, needs_human: true, needs_human_reason: '测试：需要确认' }),
      out({ suggested_stage: STAGE.received, confidence: 0.3 }),
      out({ suggested_stage: STAGE.received, reply: 'see https://unknown.example.test/x' })
    ]
    for (const [i, text] of cases.entries()) {
      const s = setupAi({ settings: { tierGlobal: 'auto' } })
      s.primary.push({ text })
      const c = s.creator(`1555610${i}`, { stage: STAGE.shipped })
      s.conn.simulateReply(c.phone, 'arrived (test)')
      await s.advanceAi(2 * MIN)
      expect(s.get(c.id).stage).toBe(STAGE.shipped)
      expect(s.sentTo(c.phone)).toHaveLength(0)
      const [d] = s.drafts(c.id)
      expect(d!.suggestions.map((x) => x.status)).toEqual(['pending', 'pending'])
    }
  })

  it('没问题：自动发出并应用', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ text: out({ suggested_stage: STAGE.received }) })
    const c = s.creator('15556110', { stage: STAGE.shipped })
    s.conn.simulateReply(c.phone, 'arrived (test)')
    await s.advanceAi(2 * MIN)
    expect(s.get(c.id).stage).toBe(STAGE.received)
    expect(s.sentTo(c.phone)).toHaveLength(1)
  })

  /** 自动档排队、还没发出：只跑 AI，不让发件箱发 */
  async function queuedAuto(s: ReturnType<typeof setupAi>, phone: string) {
    s.primary.push({ text: rich() })
    const c = s.creator(phone, { stage: STAGE.prep })
    const before = snapshot(s, c.id)
    sendProof(s, c.phone)
    s.clock.advance(2 * MIN)
    s.engine.tick()
    await s.ai.tick()
    const [run] = s.called(c.id)
    expect(run!.outcome).toBe('queued')
    return { c, before, run: run! }
  }

  it('排队后、发出前：资料不变；发出后才应用', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto', mergeWaitSec: 60 } })
    const { c, before, run } = await queuedAuto(s, '15556120')
    expect(snapshot(s, c.id)).toEqual(before)
    expect(getRun(s.db, run.id)!.suggestions.every((x) => x.status === 'queued')).toBe(true)
    await s.advanceAi(2 * MIN)
    expect(s.sentTo(c.phone)).toHaveLength(1)
    expect(s.get(c.id).intentNote).toBe('愿意合作（测试）')
    expect(getRun(s.db, run.id)!.suggestions.map((x) => x.status)).toEqual(['applied', 'applied', 'applied', 'applied', 'applied'])
  })

  it('排队后被新消息取消：资料、阶段、清单都不变，AI 记录写明原因', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const { c, before, run } = await queuedAuto(s, '15556121')
    s.clock.advance(1000)
    s.primary.push({ text: out({ reply: null, intent_note: null }) })
    s.conn.simulateReply(c.phone, 'wait, one more thing (test)')
    await s.advanceAi(3 * MIN)
    expect(s.sentTo(c.phone)).toHaveLength(0)
    expect(snapshot(s, c.id)).toEqual(before)
    const r = getRun(s.db, run.id)!
    expect(r.suggestions.every((x) => x.status === 'void')).toBe(true)
    expect(r.actions.join()).toContain('没有发出')
  })

  it('排队后被发件箱取消（暂停 AI、安全阀等）：建议不应用，记录写明取消原因', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const { c, before, run } = await queuedAuto(s, '15556122')
    pauseAi(s.flowCtx, c.id)
    await s.advanceAi(2 * MIN)
    expect(getTaskByKey(s.db, run.taskKey!)!.status).toBe('cancelled')
    await s.ai.tick() // 下一次检查（应用里每 5 秒）核对被取消的任务
    expect(s.sentTo(c.phone)).toHaveLength(0)
    const after = snapshot(s, c.id)
    expect(after).toEqual(before)
    const r = getRun(s.db, run.id)!
    expect(r.suggestions.every((x) => x.status === 'void')).toBe(true)
    expect(r.actions.join()).toContain('AI 已暂停')

    // 其他原因取消（如安全阀）：同样不应用
    const s2 = setupAi({ settings: { tierGlobal: 'auto' } })
    const q = await queuedAuto(s2, '15556123')
    const t = getTaskByKey(s2.db, q.run.taskKey!)!
    cancelTask(s2.db, s2.clock, t.id, '测试：安全阀急停')
    await s2.ai.tick()
    expect(snapshot(s2, q.c.id)).toEqual(q.before)
    expect(getRun(s2.db, q.run.id)!.actions.join()).toContain('测试：安全阀急停')
  })

  it('AI 建议明确拒绝：自动档也不自动发，转草稿等我确认', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ text: out({ suggested_stage: STAGE.refused }) })
    const c = s.creator('15556124', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'no thanks (test)')
    await s.advanceAi(2 * MIN)
    expect(s.sentTo(c.phone)).toHaveLength(0)
    expect(s.get(c.id).stage).toBe(STAGE.talking)
    expect(s.drafts(c.id)[0]!.suggestions.every((x) => x.status === 'pending')).toBe(true)
  })

  it('影子档：只记录', async () => {
    const s = setupAi({ settings: { tierGlobal: 'shadow' } })
    s.primary.push({ text: out({ suggested_stage: STAGE.received }) })
    const c = s.creator('15556111', { stage: STAGE.shipped })
    s.conn.simulateReply(c.phone, 'arrived (test)')
    await s.advanceAi(2 * MIN)
    expect(s.get(c.id).stage).toBe(STAGE.shipped)
    expect(s.called(c.id)[0]!.suggestions.map((x) => x.status)).toEqual(['shadow', 'shadow'])
  })
})
