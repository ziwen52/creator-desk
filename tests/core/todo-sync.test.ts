/**
 * 0.7.4 待办和清单同步：对应的清单项通过 / 打回 / 跳过，或对应字段被填上，不管从哪里操作，「等我确认的建议」都消失；
 * 显示前再核对一次；启动时清理旧数据；同一类只留最新一条。数据都是虚构的。
 */
import { describe, expect, it } from 'vitest'
import { applyDraftOnly, getRun, openDrafts, sendDraft, settleAiSuggestions, todoView } from '../../src/core/ai'
import { bindCreatorChanges, insertCreator, updateCreators } from '../../src/core/creators'
import { createEventBus } from '../../src/core/events'
import {
  applyAiSuggestion,
  approveItem,
  fieldFilled,
  fillAiFields,
  listHints,
  listOpenAlerts,
  markArrived,
  noReplyNeeded,
  pendingView,
  rejectItem,
  resolvePendingPhone,
  settleSuggestions,
  skipItem,
  subscribeFlow,
  undoLog,
  listLog,
  useHint
} from '../../src/core/flow'
import { STAGE } from '../../src/core/stages'
import { out, setupAi } from '../helpers/ai-setup'
import { HOUR, MIN, setupFlow } from '../helpers/flow-setup'

type S = ReturnType<typeof setupFlow>
const LINK = 'https://shop.example.com/demo'

/** 待办页、助手栏、流程待处理三处看到的一键提示（应当一致） */
function hintsSeen(s: S, id: number): string[] {
  const inTodo = (todoView(s.ctx).people.find((p) => p.creatorId === id)?.items ?? []).flatMap((i) => (i.hint ? [i.hint.key.split(':')[1]!] : []))
  const inBar = listHints(s.ctx, id).map((h) => h.key.split(':')[1]!)
  const inPending = pendingView(s.ctx).alerts.filter((a) => a.creatorId === id && a.kind === 'hint').map((a) => a.key.split(':')[1]!)
  expect(inBar).toEqual(inTodo)
  expect(inPending).toEqual(inTodo)
  return inTodo.sort()
}
/** 还留在表里没关掉的（不只是没显示） */
const stored = (s: S, id: number): number => listOpenAlerts(s.db, id).filter((a) => a.kind === 'hint' || a.key.startsWith('aifield:')).length

function withVideo(phone = '15558001') {
  const s = setupFlow()
  const c = s.creator(phone, { stage: STAGE.prep })
  s.conn.simulateReply(c.phone, '', { type: 'video' })
  expect(hintsSeen(s, c.id)).toEqual(['video'])
  s.clock.advance(MIN)
  return { s, c }
}
function withLink(phone = '15558002') {
  const s = setupFlow()
  const c = s.creator(phone, { stage: STAGE.prep })
  s.conn.simulateReply(c.phone, `here ${LINK}`)
  expect(hintsSeen(s, c.id)).toEqual(['link'])
  s.clock.advance(MIN)
  return { s, c }
}

describe('收到视频 → 验证视频', () => {
  it.each([
    ['直接通过', (s: S, id: number) => approveItem(s.ctx, id, 'video')],
    ['直接跳过', (s: S, id: number) => skipItem(s.ctx, id, 'video', '测试')],
    ['标已收到再通过', (s: S, id: number) => (markArrived(s.ctx, id, 'video'), approveItem(s.ctx, id, 'video'))],
    ['标已收到再打回', (s: S, id: number) => (markArrived(s.ctx, id, 'video'), rejectItem(s.ctx, id, 'video', '看不清'))],
    ['待办里的按钮', (s: S, id: number) => useHint(s.ctx, listHints(s.ctx, id)[0]!.id, 'video')],
    ['AI 建议', (s: S, id: number) => applyAiSuggestion(s.ctx, id, '清单:验证视频', '测试', { evidence: { link: false, video: true } })],
    ['绕过流程直接改资料', (s: S, id: number) => updateCreators(s.db, s.clock, [id], { videoStatus: '通过', videoAt: s.clock.now() })]
  ])('%s：待办、助手栏、待处理都不再显示', (_name, act) => {
    const { s, c } = withVideo()
    act(s, c.id)
    expect(hintsSeen(s, c.id)).toEqual([])
    expect(stored(s, c.id)).toBe(0)
  })

  it('原来就是待审核：打回后提示消失；打回之后再发新视频会重新提示', () => {
    const s = setupFlow()
    const c = s.creator('15558003', { stage: STAGE.prep })
    markArrived(s.ctx, c.id, 'video')
    s.conn.simulateReply(c.phone, '', { type: 'video' })
    expect(hintsSeen(s, c.id)).toEqual(['video'])
    // 同一时刻打回（时钟没走）也要消失
    rejectItem(s.ctx, c.id, 'video', '看不清')
    expect(stored(s, c.id)).toBe(0)
    s.clock.advance(MIN)
    s.conn.simulateReply(c.phone, '', { type: 'video' })
    expect(hintsSeen(s, c.id)).toEqual(['video'])
  })

  it('处理别的清单项、改备注不影响；撤销通过后提示不回来', () => {
    const { s, c } = withVideo()
    approveItem(s.ctx, c.id, 'form')
    updateCreators(s.db, s.clock, [c.id], { note: '测试备注' })
    expect(hintsSeen(s, c.id)).toEqual(['video'])
    approveItem(s.ctx, c.id, 'video')
    undoLog(s.ctx, listLog(s.db, c.id).find((l) => l.to === '验证视频：通过')!.id)
    expect(s.get(c.id).videoStatus).toBe('未收到')
    expect(hintsSeen(s, c.id)).toEqual([])
  })

  it('已经通过 / 跳过之后再来视频：不提示', () => {
    const s = setupFlow()
    for (const [phone, act] of [['15558004', approveItem], ['15558005', (x: S['ctx'], id: number, i: 'video') => skipItem(x, id, i, '测试')]] as const) {
      const c = s.creator(phone, { stage: STAGE.prep })
      act(s.ctx, c.id, 'video')
      s.conn.simulateReply(c.phone, '', { type: 'video' })
      expect(stored(s, c.id)).toBe(0)
    }
  })
})

describe('收到链接 → 亚马逊主页 / TK 账号', () => {
  it.each([
    ['在编辑框里填亚马逊主页', (s: S, id: number) => (updateCreators(s.db, s.clock, [id], { amazonUrl: 'https://shop.example.com/other' }), fieldFilled(s.ctx, id, 'amazon', '手动'))],
    ['在编辑框里填 TK 账号', (s: S, id: number) => updateCreators(s.db, s.clock, [id], { tkAccount: '@demo' })],
    ['AI 提取的资料写入', (s: S, id: number) => fillAiFields(s.ctx, id, { amazonUrl: LINK }, { link: true, video: false })],
    ['直接通过', (s: S, id: number) => approveItem(s.ctx, id, 'amazon')],
    ['跳过', (s: S, id: number) => skipItem(s.ctx, id, 'tk', '测试')],
    ['打回', (s: S, id: number) => (markArrived(s.ctx, id, 'tk'), rejectItem(s.ctx, id, 'tk', '不对'))],
    ['待办里填入', (s: S, id: number) => useHint(s.ctx, listHints(s.ctx, id)[0]!.id, 'tkAccount')]
  ])('%s：链接提示消失', (_name, act) => {
    const { s, c } = withLink()
    act(s, c.id)
    expect(hintsSeen(s, c.id)).toEqual([])
    expect(stored(s, c.id)).toBe(0)
  })

  it('只标了「已收到」、还没填链接：提示留着，还可以一键填入', () => {
    const { s, c } = withLink()
    markArrived(s.ctx, c.id, 'amazon')
    expect(hintsSeen(s, c.id)).toEqual(['link'])
  })
})

describe('AI 提取的资料和现有的不同', () => {
  const setup = () => {
    const s = setupFlow()
    const c = s.creator('15558010', { stage: STAGE.prep, tkAccount: '@old', amazonUrl: 'https://shop.example.com/old' })
    fillAiFields(s.ctx, c.id, { tkAccount: '@new', amazonUrl: LINK }, { link: true, video: false })
    s.clock.advance(MIN)
    const open = () => listOpenAlerts(s.db, c.id).filter((a) => a.key.startsWith('aifield:')).map((a) => a.key.split(':')[1]).sort()
    expect(open()).toEqual(['amazon', 'tk'])
    return { s, c, open }
  }

  it('每个字段一条；改了字段或处理了清单项，只消失对应的那条', () => {
    const { s, c, open } = setup()
    updateCreators(s.db, s.clock, [c.id], { tkAccount: '@new' })
    expect(open()).toEqual(['amazon'])
    approveItem(s.ctx, c.id, 'amazon')
    expect(open()).toEqual([])
  })

  it('同一个字段再提取到不同的，只留最新一条；已经通过的不再提示', () => {
    const { s, c, open } = setup()
    fillAiFields(s.ctx, c.id, { tkAccount: '@newer' })
    expect(open()).toEqual(['amazon', 'tk'])
    expect(listOpenAlerts(s.db, c.id).find((a) => a.key.startsWith('aifield:tk'))!.body).toContain('@newer')
    approveItem(s.ctx, c.id, 'tk')
    s.clock.advance(MIN)
    expect(fillAiFields(s.ctx, c.id, { tkAccount: '@again' }).kept).toHaveLength(1)
    expect(open()).toEqual(['amazon'])
  })
})

describe('同类只留最新一条', () => {
  it('连发两个视频、两条链接：各留最新一条；不同类互不影响', () => {
    const { s, c } = withVideo()
    s.conn.simulateReply(c.phone, '', { type: 'video' })
    s.conn.simulateReply(c.phone, LINK)
    s.conn.simulateReply(c.phone, `${LINK}/2`)
    expect(hintsSeen(s, c.id)).toEqual(['link', 'video'])
    expect(stored(s, c.id)).toBe(2)
    expect(listHints(s.ctx, c.id).find((h) => h.key.startsWith('hint:link'))!.body).toBe(`${LINK}/2`)
  })

  it('合并达人后也只留一条，处理过的不留', () => {
    const s = setupFlow()
    const lid = `${'9'.repeat(15)}@lid`
    s.conn.simulateReply('15558020', 'x')
    const target = s.creator('15558021', { stage: STAGE.prep, videoStatus: '通过' })
    s.db.prepare(`UPDATE creators SET phone = ?, phone_pending = 1 WHERE phone = ?`).run(lid, '15558020')
    const from = s.db.prepare('SELECT id FROM creators WHERE phone = ?').get(lid) as { id: number }
    s.db.prepare(`INSERT INTO flow_alerts (key, creator_id, kind, title, body, created_at) VALUES ('hint:video:m1', ?, 'hint', 't', '', ?)`).run(from.id, s.clock.now())
    resolvePendingPhone(s.ctx, lid, target.phone)
    expect(stored(s, target.id)).toBe(0)
  })
})

describe('以前留下的数据', () => {
  /** 模拟旧版本：改资料时不作废提示 */
  const legacy = (): { s: S; ids: number[] } => {
    const s = setupFlow()
    const ids = ['15558031', '15558032', '15558033', '15558034'].map((p) => s.creator(p, { stage: STAGE.prep }).id)
    const add = (key: string, id: number, body = ''): void =>
      void s.db.prepare(`INSERT INTO flow_alerts (key, creator_id, kind, title, body, created_at) VALUES (?, ?, 'hint', '提示', ?, ?)`).run(key, id, body, s.clock.now())
    add('hint:video:a', ids[0]!)
    add('hint:link:b', ids[1]!, LINK)
    add('hint:video:c1', ids[2]!)
    add('hint:video:c2', ids[2]!)
    add('hint:video:d', ids[3]!)
    s.clock.advance(HOUR)
    const now = s.clock.now()
    s.db.prepare(`UPDATE creators SET video_status = '通过', video_at = ? WHERE id = ?`).run(now, ids[0])
    s.db.prepare(`UPDATE creators SET amazon_url = ?, amazon_status = '待审核', amazon_at = ? WHERE id = ?`).run(LINK, now, ids[1])
    return { s, ids }
  }

  it('没清理之前，显示时已经核对过，不显示过时的', () => {
    const { s, ids } = legacy()
    expect(ids.map((id) => hintsSeen(s, id))).toEqual([[], [], ['video'], ['video']])
    expect(ids.map((id) => stored(s, id))).toEqual([1, 1, 2, 1])
  })

  it('启动清理：过时的和重复的作废，返回条数；再清理一次是 0 条', () => {
    const { s, ids } = legacy()
    expect(settleSuggestions(s.ctx)).toBe(3)
    expect(ids.map((id) => stored(s, id))).toEqual([0, 0, 1, 1])
    expect(settleSuggestions(s.ctx)).toBe(0)
  })
})

describe('AI 草稿里的建议', () => {
  const withDraft = async (reply: string | null) => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const c = s.creator('15558040', { stage: STAGE.prep })
    s.primary.push({ text: out({ reply: reply ?? '', extracted: { tk_account: '@demo_tk' }, suggested_stage: '清单:验证视频', intent_note: null }) })
    s.conn.simulateReply(c.phone, '', { type: 'video' })
    await s.advanceAi(2 * MIN)
    const [draft] = openDrafts(s.db, c.id)
    return { s, c, draft: draft! }
  }
  const statuses = (s: S, runId: number): Record<string, string> => Object.fromEntries(getRun(s.db, runId)!.suggestions.map((x) => [x.id, x.status]))

  it('在清单里处理了：对应的建议作废，草稿文字和其他建议留着', async () => {
    const { s, c, draft } = await withDraft('Thanks (test)')
    expect(statuses(s, draft.id)).toMatchObject({ tk: 'pending', 'stage:清单:验证视频': 'pending' })
    approveItem(s.flowCtx, c.id, 'video')
    expect(statuses(s, draft.id)).toMatchObject({ tk: 'pending', 'stage:清单:验证视频': 'void' })
    updateCreators(s.db, s.clock, [c.id], { tkAccount: '@mine' })
    expect(statuses(s, draft.id).tk).toBe('void')
    const [left] = openDrafts(s.db, c.id)
    expect(left!.draftText).toBe('Thanks (test)')
    sendDraft(s.flowCtx, left!.id, left!.draftText!)
    await s.sendDue()
    expect(s.get(c.id).tkAccount).toBe('@mine')
  })

  it('只有建议的草稿：都处理了就整条作废，待办不再显示', async () => {
    const { s, c, draft } = await withDraft(null)
    s.db.prepare(`UPDATE ai_runs SET draft_text = NULL WHERE id = ?`).run(draft.id)
    noReplyNeeded(s.flowCtx, c.id)
    approveItem(s.flowCtx, c.id, 'video')
    updateCreators(s.db, s.clock, [c.id], { tkAccount: '@mine' })
    expect(openDrafts(s.db, c.id)).toEqual([])
    expect(todoView(s.ctx).people).toEqual([])
  })

  it('点「只应用建议」：建议照常标为已应用，不被自己作废', async () => {
    const { s, c, draft } = await withDraft('Thanks (test)')
    applyDraftOnly(s.flowCtx, draft.id)
    expect(statuses(s, draft.id)).toMatchObject({ tk: 'applied', 'stage:清单:验证视频': 'applied' })
    expect(s.get(c.id)).toMatchObject({ tkAccount: '@demo_tk', videoStatus: '待审核' })
    expect(settleAiSuggestions(s.flowCtx)).toBe(0)
  })
})

it('主进程的接法：资料变化经事件总线到流程引擎', () => {
  const { s, c } = withVideo('15558050')
  const events = createEventBus()
  subscribeFlow(events, s.engine)
  bindCreatorChanges(s.db, (e) => events.emit('creator.changed', e))
  approveItem(s.ctx, c.id, 'video')
  expect(stored(s, c.id)).toBe(0)
  // 接收方出错不影响修改
  const other = insertCreator(s.db, s.clock, { phone: '15558051' })!
  bindCreatorChanges(s.db, () => {
    throw new Error('测试')
  })
  updateCreators(s.db, s.clock, [other.id], { note: '照常保存' })
  expect(s.get(other.id).note).toBe('照常保存')
})
