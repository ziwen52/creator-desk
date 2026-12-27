import { describe, expect, it } from 'vitest'
import { listCreators } from '../../src/core/creators'
import {
  complete,
  enroll,
  explain,
  listLog,
  markVideoPublished,
  markReceived,
  markScammer,
  orderPlaced,
  previewEnroll,
  sendAiImages, sendProductImages,
  setIntentNote,
  setStageManually,
  undoLog,
  unmarkScammer
} from '../../src/core/flow'
import { listTemplates } from '../../src/core/templates'
import { DAY, HOUR, setupFlow } from '../helpers/flow-setup'
import { STAGE } from '../../src/core/stages'

// 合作准备中的清单操作见 flow-checklist.test.ts

describe('寄样之后', () => {
  it('已下单 → 已寄样；说收到了不推进，点「已收货」→ 已收货（可撤销）；发视频链接不推进，点「视频已发布」→ 视频已发布（可撤销），点完成 → 已完成', () => {
    const s = setupFlow()
    const c = s.creator('15550201', { stage: STAGE.toOrder, coopType: 'TK 视频' })
    orderPlaced(s.ctx, c.id, 'ORDER-A1', '2026-12-08')
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.shipped, orderNo: 'ORDER-A1', eta: '2026-12-08' })
    s.conn.simulateReply(c.phone, 'any update?')
    expect(s.get(c.id).stage).toBe(STAGE.shipped)
    s.conn.simulateReply(c.phone, 'I received it today, thanks!')
    expect(s.get(c.id).stage).toBe(STAGE.shipped)
    markReceived(s.ctx, c.id)
    expect(s.get(c.id).stage).toBe(STAGE.received)
    const log = listLog(s.db, c.id, 5).find((l) => l.to === STAGE.received)!
    expect(log.undoable).toBe(true)
    undoLog(s.ctx, log.id)
    expect(s.get(c.id).stage).toBe(STAGE.shipped)
    expect(() => markReceived(s.ctx, s.creator('15550209').id)).toThrow()
    markReceived(s.ctx, c.id)
    const VIDEO = 'https://www.tiktok.com/@sample.creator/video/7000001'
    s.conn.simulateReply(c.phone, `posted: ${VIDEO} `)
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.received, videoUrl: null })
    markVideoPublished(s.ctx, c.id, VIDEO)
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.videoPosted, videoUrl: VIDEO })
    const pub = listLog(s.db, c.id, 5).find((l) => l.to === STAGE.videoPosted)!
    undoLog(s.ctx, pub.id)
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.received, videoUrl: null })
    markVideoPublished(s.ctx, c.id, VIDEO)
    complete(s.ctx, c.id)
    expect(s.get(c.id).stage).toBe(STAGE.done)
  })

  it('已收货停留 5 天、AI 没接手：只通知我（最多 2 次，间隔 3 天），不发范例', async () => {
    const s = setupFlow()
    const c = s.creator('15550202', { stage: STAGE.received, coopType: 'TK 视频' })
    const todos = () => s.alertsFor(c.id).filter((a) => a.kind === 'todo')
    await s.advance(5 * DAY + 20 * 60_000, HOUR)
    expect(todos()).toHaveLength(1)
    await s.advance(3 * DAY, HOUR)
    expect(todos()).toHaveLength(2)
    await s.advance(10 * DAY, HOUR)
    expect(todos()).toHaveLength(2)
    expect(s.sentTo(c.phone)).toHaveLength(0)
    expect(s.tasksFor(c.id)).toHaveLength(0)
  })
})

describe('骗子、意向、产品图', () => {
  it('标记为骗子：不符合要求 + 黑名单 + 取消全部待发任务；可筛选、可撤销', () => {
    const s = setupFlow()
    const c = s.creator('15550301', { stage: STAGE.prep })
    sendProductImages(s.ctx, c.id, listTemplates(s.db).find((t) => t.purpose === 'product_images')!.id)
    markScammer(s.ctx, c.id, '要求先付款')
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.unqualified, scammer: true, blacklisted: true, blacklistReason: '骗子：要求先付款' })
    expect(s.tasksFor(c.id).every((t) => t.status === 'cancelled')).toBe(true)
    expect(listCreators(s.db, { scammer: true }).map((x) => x.id)).toEqual([c.id])
    expect(explain(s.ctx, c.id).blockers).toContain('已标记为骗子')
    unmarkScammer(s.ctx, c.id)
    expect(s.get(c.id)).toMatchObject({ scammer: false, blacklisted: false })
  })

  it('意向备注只是记录：写什么都不改阶段、不发消息、不加任务；写进变化记录', () => {
    const s = setupFlow()
    const c = s.creator('15550302', { stage: STAGE.talking })
    setIntentNote(s.ctx, c.id, '说要考虑一下', '手动')
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.talking, intentNote: '说要考虑一下', intentSource: '手动' })
    setIntentNote(s.ctx, c.id, '明确拒绝，不想合作', 'AI')
    setIntentNote(s.ctx, c.id, '想要其他产品：蓝色款', 'AI')
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.talking, blacklisted: false, intentNote: '想要其他产品：蓝色款', intentSource: 'AI' })
    expect(s.tasksFor(c.id)).toHaveLength(0)
    expect(s.alertsFor(c.id)).toHaveLength(0)
    expect(listLog(s.db, c.id, 20).filter((l) => l.kind === 'intent')).toHaveLength(3)
    setIntentNote(s.ctx, c.id, null, '手动')
    expect(s.get(c.id).intentNote).toBeNull()
  })

  it('我手动发产品图不限阶段、可以重复发；AI 自动发同一条跳过并留下记录、只在产品讲解之前', () => {
    const s = setupFlow()
    const c = s.creator('15550303', { stage: STAGE.talking })
    const t = listTemplates(s.db).find((x) => x.purpose === 'product_images')!
    expect(sendProductImages(s.ctx, c.id, t.id).queued).toBe(true)
    // 同一毫秒再点一次也不撞编号
    expect(sendProductImages(s.ctx, c.id, t.id).queued).toBe(true)
    expect(new Set(s.tasksFor(c.id).map((x) => x.key)).size).toBe(2)
    const ai = (id: number, key: string) => sendAiImages(s.ctx, id, t.id, { key, approved: false, meta: { aiRunId: 1 } })
    expect(ai(c.id, 'aiimg:r1.x:1')).toMatchObject({ skipped: true, task: { status: 'cancelled', reason: expect.stringContaining('已经发给过') } })
    const d = s.creator('15550304', { stage: STAGE.talking })
    setStageManually(s.ctx, d.id, STAGE.explain, '测试')
    expect(() => ai(d.id, 'aiimg:r2.x:1')).toThrow('只在产品讲解之前')
    for (const stage of [STAGE.explain, STAGE.shipped, STAGE.videoPosted]) {
      setStageManually(s.ctx, d.id, stage, '测试')
      expect(sendProductImages(s.ctx, d.id, t.id).queued).toBe(true)
    }
  })
})

describe('历史达人纳入流程', () => {
  it('先预览，确认后才去掉历史标记；计时从纳入时刻算起', async () => {
    const s = setupFlow()
    const c = s.creator('15550401', { stage: STAGE.connected, fromHistory: true })
    await s.advance(5 * DAY, HOUR)
    expect(s.tasksFor(c.id)).toHaveLength(0)
    const preview = previewEnroll(s.ctx, [c.id])
    expect(preview[0]).toMatchObject({ creatorId: c.id, next: '第 2 轮跟进', at: s.clock.now() + 48 * HOUR })
    expect(s.get(c.id).fromHistory).toBe(true)
    expect(enroll(s.ctx, [c.id])).toBe(1)
    expect(s.get(c.id)).toMatchObject({ fromHistory: false, enrolledAt: s.clock.now() })
    await s.advance(47 * HOUR, HOUR)
    expect(s.alertsFor(c.id).filter((a) => a.kind === 'todo')).toHaveLength(0)
    await s.advance(2 * HOUR, HOUR)
    // AI 关闭：到时间只通知我该跟进了，不发消息
    expect(s.alertsFor(c.id).filter((a) => a.kind === 'todo').map((a) => a.title)).toEqual(['该跟进 达人01 了'])
    expect(s.sentTo(c.phone)).toHaveLength(0)
  })
})
