/**
 * M3.1 合作清单：一个阶段（合作准备中）+ 五项清单。
 * 软件不理解消息内容；「已收到」由我点，通过 / 打回 / 跳过 / 进入产品讲解只能由我操作。
 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { getCreator, listCreators, updateCreators } from '../../src/core/creators'
import { builtinMigrations, openDatabase } from '../../src/core/db'
import {
  approveItem,
  checklistOf,
  enterExplain,
  evaluateCreator,
  explain,
  fillAiFields,
  fieldFilled,
  listLog,
  markArrived,
  pendingReviews,
  rejectItem,
  setPolicy,
  skipItem,
  type ReceivedItem
} from '../../src/core/flow'
import { listTasks } from '../../src/core/outbox'
import { listTemplates } from '../../src/core/templates'
import { DAY, HOUR, MIN, setupFlow } from '../helpers/flow-setup'
import { createTestDir } from '../helpers/test-dir'
import { STAGE } from '../../src/core/stages'

const statuses = (c: ReturnType<ReturnType<typeof setupFlow>['get']>) => checklistOf(c).map((s) => s.status)

/** 把一项走完：已收到 → 通过 */
function finish(s: ReturnType<typeof setupFlow>, id: number, item: ReceivedItem | 'policy'): void {
  if (item === 'policy') setPolicy(s.ctx, id, '示例政策：寄样 1 件，发布 1 条带 #ad 的视频')
  else {
    markArrived(s.ctx, id, item)
    approveItem(s.ctx, id, item)
  }
}

describe('合作清单：顺序不限，只由我通过', () => {
  it('不同完成顺序结果一致；五项完成只通知「可以进入产品讲解」，不会自动进入', () => {
    const orders: (ReceivedItem | 'policy')[][] = [
      ['amazon', 'tk', 'policy', 'video', 'form'],
      ['form', 'video', 'policy', 'tk', 'amazon'],
      ['video', 'amazon', 'form', 'tk', 'policy']
    ]
    const results = orders.map((order, i) => {
      const s = setupFlow()
      const c = s.creator(`1555050${i}`, { stage: STAGE.prep })
      for (const item of order) finish(s, c.id, item)
      const after = s.get(c.id)
      // AI 关闭：点通过后的阶段通知只提醒我（todo），软件不发范例
      return { stage: after.stage, statuses: statuses(after), alerts: [...new Set(s.alertsFor(c.id).map((a) => a.kind))].sort(), sent: s.sentTo(c.phone).length }
    })
    expect(results[0]).toEqual({ stage: STAGE.prep, statuses: ['通过', '通过', '已定', '通过', '通过'], alerts: ['ready', 'todo'], sent: 0 })
    expect(results[1]).toEqual(results[0])
    expect(results[2]).toEqual(results[0])
  })

  it('「已收到」只改成待审核 / 待核对；不点通过永远不会变成通过；可以撤销', async () => {
    const s = setupFlow()
    const c = s.creator('15550510', { stage: STAGE.prep })
    s.conn.simulateReply(c.phone, 'https://www.amazon.com/shop/sample.x')
    s.conn.simulateReply(c.phone, '', { type: 'video', mediaFileName: 'clip.mp4' })
    expect(statuses(s.get(c.id))).toEqual(['未收到', '未收到', '未定', '未收到', '未填'])
    markArrived(s.ctx, c.id, 'amazon')
    markArrived(s.ctx, c.id, 'video')
    markArrived(s.ctx, c.id, 'form')
    expect(statuses(s.get(c.id))).toEqual(['待审核', '未收到', '未定', '待审核', '待核对'])
    await s.advance(10 * DAY, HOUR)
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.prep, amazonStatus: '待审核', videoStatus: '待审核', formStatus: '待核对' })
    expect(() => markArrived(s.ctx, c.id, 'video')).toThrow()

    const log = listLog(s.db, c.id, 10).find((l) => l.kind === 'checklist' && l.reason.includes('报名填表'))!
    expect(log).toMatchObject({ undoable: true, auto: false })
    const { undoLog } = await import('../../src/core/flow')
    undoLog(s.ctx, log.id)
    expect(s.get(c.id).formStatus).toBe('未填')
  })

  it('0.7.0：未收到可以直接通过；沟通中通过一项自动进入合作准备中；其他阶段也能操作', () => {
    const s = setupFlow()
    const c = s.creator('15550521', { stage: STAGE.talking })
    approveItem(s.ctx, c.id, 'video')
    expect(s.get(c.id)).toMatchObject({ videoStatus: '通过', stage: STAGE.prep })
    const d = s.creator('15550522', { stage: STAGE.shipped })
    markArrived(s.ctx, d.id, 'form')
    rejectItem(s.ctx, d.id, 'form', '店铺名填错')
    skipItem(s.ctx, d.id, 'amazon', '老合作')
    expect(s.get(d.id)).toMatchObject({ stage: STAGE.shipped, formStatus: '未填', amazonStatus: '跳过' })
  })

  it('0.7.3：亚马逊主页 / TK 账号被填上，只有对应那一项从未收到变待审核；已经处理过的不动', () => {
    const s = setupFlow()
    const c = s.creator('15550523', { stage: STAGE.talking })
    expect(fieldFilled(s.ctx, c.id, 'tk', '手动')).toBeNull()
    updateCreators(s.db, s.clock, [c.id], { tkAccount: '@demo_creator' })
    expect(fieldFilled(s.ctx, c.id, 'amazon', '手动')).toBeNull()
    expect(fieldFilled(s.ctx, c.id, 'tk', '手动')).toMatchObject({ tkStatus: '待审核', amazonStatus: '未收到' })
    approveItem(s.ctx, c.id, 'tk')
    expect(fieldFilled(s.ctx, c.id, 'tk', '手动')).toBeNull()
    updateCreators(s.db, s.clock, [c.id], { amazonUrl: 'https://www.amazon.com/shop/demo' })
    expect(fieldFilled(s.ctx, c.id, 'amazon', '手动')).toMatchObject({ tkStatus: '通过', amazonStatus: '待审核' })
    const d = s.creator('15550524', { stage: STAGE.talking })
    fillAiFields(s.ctx, d.id, { amazonUrl: 'https://www.amazon.com/shop/demo2' }, { link: true, video: false })
    expect(s.get(d.id)).toMatchObject({ amazonStatus: '待审核', tkStatus: '未收到' })
  })

  it('0.7.3：亚马逊主页和 TK 账号分别通过、打回，互不影响', () => {
    const s = setupFlow()
    const c = s.creator('15550525', { stage: STAGE.prep, amazonUrl: 'https://www.amazon.com/shop/demo3', tkAccount: '@demo3' })
    markArrived(s.ctx, c.id, 'amazon')
    markArrived(s.ctx, c.id, 'tk')
    approveItem(s.ctx, c.id, 'amazon')
    expect(s.get(c.id)).toMatchObject({ amazonStatus: '通过', tkStatus: '待审核' })
    expect(pendingReviews(s.ctx).map((r) => r.item)).toEqual(['tk'])
    rejectItem(s.ctx, c.id, 'tk', '账号打不开')
    expect(s.get(c.id)).toMatchObject({ amazonStatus: '通过', amazonNote: null, tkStatus: '未收到', tkNote: '打回：账号打不开' })
    expect(listCreators(s.db, { checklist: 'tk_review' })).toHaveLength(0)
  })

  it('打回：回到未收到，记录原因；没有原因不能打回', () => {
    const s = setupFlow()
    const c = s.creator('15550511', { stage: STAGE.prep })
    markArrived(s.ctx, c.id, 'video')
    expect(() => rejectItem(s.ctx, c.id, 'video', '  ')).toThrow()
    rejectItem(s.ctx, c.id, 'video', '没有带 #ad 披露')
    const after = s.get(c.id)
    expect(after).toMatchObject({ videoStatus: '未收到', videoNote: '打回：没有带 #ad 披露' })
    expect(listLog(s.db, c.id, 3)[0]).toMatchObject({ kind: 'checklist', reason: expect.stringContaining('没有带 #ad 披露') })
    expect(explain(s.ctx, c.id).checklist.find((x) => x.item === 'video')).toMatchObject({ status: '未收到', note: '打回：没有带 #ad 披露' })
    markArrived(s.ctx, c.id, 'form')
    rejectItem(s.ctx, c.id, 'form', '店铺名填错')
    expect(s.get(c.id)).toMatchObject({ formStatus: '未填', formNote: '打回：店铺名填错' })
  })

  it('跳过（要写原因）算处理完；有未处理的项要确认才能进入产品讲解；进入后取消提醒、可撤销', () => {
    const s = setupFlow()
    const c = s.creator('15550512', { stage: STAGE.prep })
    finish(s, c.id, 'amazon')
    finish(s, c.id, 'tk')
    finish(s, c.id, 'policy')
    expect(() => skipItem(s.ctx, c.id, 'form', '')).toThrow()
    skipItem(s.ctx, c.id, 'form', '老合作达人，不用填')
    skipItem(s.ctx, c.id, 'video', '已经看过主页视频')
    expect(s.get(c.id)).toMatchObject({ formStatus: '跳过', formNote: '跳过：老合作达人，不用填' })
    enterExplain(s.ctx, c.id, false)
    expect(s.get(c.id).stage).toBe(STAGE.explain)

    const d = s.creator('15550513', { stage: STAGE.prep })
    markArrived(s.ctx, d.id, 'video')
    expect(() => enterExplain(s.ctx, d.id, false)).toThrow(/亚马逊主页（未收到）.*TK 账号（未收到）.*合作政策（未定）.*验证视频（待审核）.*报名填表（未填）/)
    expect(s.get(d.id).stage).toBe(STAGE.prep)
    enterExplain(s.ctx, d.id, true)
    expect(s.get(d.id).stage).toBe(STAGE.explain)
    expect(pendingReviews(s.ctx).some((r) => r.creatorId === d.id)).toBe(false)
    const log = listLog(s.db, d.id, 3).find((l) => l.to === STAGE.explain)!
    expect(log).toMatchObject({ auto: false, undoable: true })
  })
})

describe('等你审核与超时', () => {
  it('按清单项列出，一个达人可以有几项，按等待时间排（久的在前）', () => {
    const s = setupFlow()
    const a = s.creator('15550520', { stage: STAGE.prep })
    const b = s.creator('15550521', { stage: STAGE.prep })
    markArrived(s.ctx, a.id, 'video')
    s.clock.advance(30 * MIN)
    markArrived(s.ctx, b.id, 'form')
    s.clock.advance(30 * MIN)
    markArrived(s.ctx, a.id, 'amazon')
    const list = pendingReviews(s.ctx)
    expect(list.map((r) => [r.creatorId, r.label + r.status])).toEqual([
      [a.id, '验证视频待审核'],
      [b.id, '报名填表待核对'],
      [a.id, '亚马逊主页待审核']
    ])
    expect(list[0]!.waitingMs).toBe(HOUR)
    expect(listCreators(s.db, { checklist: 'video_review' }).map((c) => c.id)).toEqual([a.id])
    expect(listCreators(s.db, { checklist: 'any_review' }).map((c) => c.id).sort()).toEqual([a.id, b.id].sort())
  })

  it('待审核超时只提醒我，不给达人发消息；没有缺项时停留不发提醒', async () => {
    const s = setupFlow()
    const c = s.creator('15550522', { stage: STAGE.prep })
    finish(s, c.id, 'amazon')
    finish(s, c.id, 'tk')
    finish(s, c.id, 'form')
    markArrived(s.ctx, c.id, 'video')
    await s.advance(13 * HOUR)
    const reviews = s.alertsFor(c.id).filter((a) => a.kind === 'review')
    expect(reviews).toHaveLength(1)
    expect(reviews[0]!.title).toContain('验证视频待审核')
    await s.advance(5 * DAY, HOUR)
    expect(s.sentTo(c.phone)).toHaveLength(0)
    expect(explain(s.ctx, c.id).blockers.join()).toContain('清单没有缺项')
  })

  it('停留超时且有缺项、AI 没接手 → 只通知我该提醒了（写明缺哪些），不发范例', async () => {
    const s = setupFlow()
    const c = s.creator('15550523', { stage: STAGE.prep })
    finish(s, c.id, 'amazon')
    await s.advance(2 * DAY + 20 * MIN)
    expect(s.sentTo(c.phone)).toHaveLength(0)
    expect(s.tasksFor(c.id)).toHaveLength(0)
    // 通过亚马逊主页时的阶段通知、停留超时各一条，都只通知我
    const todo = s.alertsFor(c.id).filter((a) => a.kind === 'todo' && !a.key.startsWith('todo:notice:'))
    expect(todo).toHaveLength(1)
    expect(todo[0]!.title).toBe('该提醒 达人23 了')
    expect(todo[0]!.body).toContain('验证视频')
  })

  it('重新计算 100 次不产生重复任务和重复通知', async () => {
    const s = setupFlow()
    const c = s.creator('15550524', { stage: STAGE.prep })
    markArrived(s.ctx, c.id, 'video')
    s.clock.advance(3 * DAY)
    for (let i = 0; i < 100; i++) evaluateCreator(s.ctx, s.get(c.id))
    for (let i = 0; i < 100; i++) s.engine.tick()
    const keys = listTasks(s.db).map((t) => t.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(listTasks(s.db).filter((t) => t.creatorId === c.id)).toHaveLength(0)
    expect(s.alertsFor(c.id).filter((a) => a.kind === 'todo')).toHaveLength(1)
    expect(s.alertsFor(c.id).filter((a) => a.kind === 'review')).toHaveLength(1)
  })
})

describe('迁移 007：六个旧阶段合并为合作准备中', () => {
  it('每个旧阶段一条记录，迁移后清单状态正确、记录「迁移」、迁移前备份', () => {
    const dir = createTestDir()
    const file = join(dir, 'app.sqlite')
    const clock = createManualClock(Date.UTC(2026, 11, 1))
    const first = openDatabase({ file, clock, migrations: builtinMigrations().filter((m) => m.version <= 6) })
    const ins = first.db.prepare(
      `INSERT INTO creators (phone, name, stage, amazon_url, tk_account, policy, video_received_at, video_review, video_review_note, form_confirmed, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`
    )
    const AMZ = 'https://www.amazon.com/shop/sample.m'
    const rows: [string, string, string | null, string | null, string | null, number | null, string | null, string | null, number][] = [
      ['15550601', '资料收集中', AMZ, '@sample.m1', null, null, null, null, 0],
      ['15550602', '待定政策', AMZ, '@sample.m2', null, null, null, null, 0],
      ['15550603', '待验证视频', AMZ, '@sample.m3', '示例政策', 5, '打回', '太暗', 0],
      ['15550604', '待审核视频', AMZ, '@sample.m4', '示例政策', 5, null, null, 0],
      ['15550605', '待填表', AMZ, '@sample.m5', '示例政策', 5, '通过', '不错', 0],
      ['15550606', '待确认填表', AMZ, '@sample.m6', '示例政策', 5, '通过', null, 0],
      ['15550607', STAGE.shipped, AMZ, '@sample.m7', '示例政策', 5, '通过', null, 1]
    ]
    for (const r of rows) ins.run(r[0], `达人${r[0].slice(-1)}`, ...r.slice(1))
    first.db.close()

    const second = openDatabase({ file, clock })
    expect(second.migration.applied).toContain(7)
    expect(second.migration.backupPath).not.toBeNull()
    const db = second.db
    const byPhone = (p: string) => listCreators(db).find((c) => c.phone === p)!
    const view = (p: string) => {
      const c = byPhone(p)
      return [c.stage, c.amazonStatus, c.policy ? '已定' : '未定', c.videoStatus, c.formStatus]
    }
    expect(view('15550601')).toEqual([STAGE.prep, '待审核', '未定', '未收到', '未填'])
    expect(view('15550602')).toEqual([STAGE.prep, '通过', '未定', '未收到', '未填'])
    expect(view('15550603')).toEqual([STAGE.prep, '通过', '已定', '未收到', '未填'])
    expect(byPhone('15550603').videoNote).toBe('打回：太暗')
    expect(view('15550604')).toEqual([STAGE.prep, '通过', '已定', '待审核', '未填'])
    expect(view('15550605')).toEqual([STAGE.prep, '通过', '已定', '通过', '未填'])
    expect(view('15550606')).toEqual([STAGE.prep, '通过', '已定', '通过', '待核对'])
    expect(view('15550607')).toEqual([STAGE.shipped, '通过', '已定', '通过', '通过'])
    expect(listLog(db, byPhone('15550604').id, 3)[0]).toMatchObject({ kind: 'stage', from: '待审核视频', to: STAGE.prep, reason: '迁移：原「待审核视频」阶段合并为合作准备中' })
    expect(listLog(db, byPhone('15550607').id, 3)).toHaveLength(0)
    expect(getCreator(db, byPhone('15550601').id)?.stage).toBe(STAGE.prep)
    for (const t of listTemplates(db)) expect(t.stages.every((st) => !['资料收集中', '待定政策', '待验证视频', '待审核视频', '待填表', '待确认填表'].includes(st))).toBe(true)
    db.close()
  })
})
