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
  sendProductImages,
  setIntent,
  setStageManually,
  undoLog,
  unmarkScammer
} from '../../src/core/flow'
import { listTemplates } from '../../src/core/templates'
import { DAY, HOUR, setupFlow } from '../helpers/flow-setup'

// 合作准备中的清单操作见 flow-checklist.test.ts

describe('寄样之后', () => {
  it('已下单 → 已寄样；说收到了不推进，点「已收货」→ 已收货（可撤销）；发视频链接不推进，点「视频已发布」→ 视频已发布（可撤销），点完成 → 已完成', () => {
    const s = setupFlow()
    const c = s.creator('15550201', { stage: '待下单', coopType: 'TK 视频' })
    orderPlaced(s.ctx, c.id, 'ORDER-A1', '2026-12-08')
    expect(s.get(c.id)).toMatchObject({ stage: '已寄样', orderNo: 'ORDER-A1', eta: '2026-12-08' })
    s.conn.simulateReply(c.phone, 'any update?')
    expect(s.get(c.id).stage).toBe('已寄样')
    s.conn.simulateReply(c.phone, 'I received it today, thanks!')
    expect(s.get(c.id).stage).toBe('已寄样')
    markReceived(s.ctx, c.id)
    expect(s.get(c.id).stage).toBe('已收货')
    const log = listLog(s.db, c.id, 5).find((l) => l.to === '已收货')!
    expect(log.undoable).toBe(true)
    undoLog(s.ctx, log.id)
    expect(s.get(c.id).stage).toBe('已寄样')
    expect(() => markReceived(s.ctx, s.creator('15550209').id)).toThrow()
    markReceived(s.ctx, c.id)
    const VIDEO = 'https://www.tiktok.com/@sample.creator/video/7000001'
    s.conn.simulateReply(c.phone, `posted: ${VIDEO} `)
    expect(s.get(c.id)).toMatchObject({ stage: '已收货', videoUrl: null })
    markVideoPublished(s.ctx, c.id, VIDEO)
    expect(s.get(c.id)).toMatchObject({ stage: '视频已发布', videoUrl: VIDEO })
    const pub = listLog(s.db, c.id, 5).find((l) => l.to === '视频已发布')!
    undoLog(s.ctx, pub.id)
    expect(s.get(c.id)).toMatchObject({ stage: '已收货', videoUrl: null })
    markVideoPublished(s.ctx, c.id, VIDEO)
    complete(s.ctx, c.id)
    expect(s.get(c.id).stage).toBe('已完成')
  })

  it('已收货停留 5 天发停留提醒，最多 2 次，间隔 3 天', async () => {
    const s = setupFlow()
    const c = s.creator('15550202', { stage: '已收货' })
    await s.advance(5 * DAY + 20 * 60_000, HOUR)
    expect(s.sentTo(c.phone)).toHaveLength(1)
    await s.advance(3 * DAY, HOUR)
    expect(s.sentTo(c.phone)).toHaveLength(2)
    await s.advance(10 * DAY, HOUR)
    expect(s.sentTo(c.phone)).toHaveLength(2)
    expect(new Set(s.sentTo(c.phone).map((m) => m.text)).size).toBe(2)
  })
})

describe('骗子、意向、产品图', () => {
  it('标记为骗子：不符合要求 + 黑名单 + 取消全部待发任务；可筛选、可撤销', () => {
    const s = setupFlow()
    const c = s.creator('15550301', { stage: '合作准备中' })
    sendProductImages(s.ctx, c.id, listTemplates(s.db).find((t) => t.purpose === 'product_images')!.id)
    markScammer(s.ctx, c.id, '要求先付款')
    expect(s.get(c.id)).toMatchObject({ stage: '不符合要求', scammer: true, blacklisted: true, blacklistReason: '骗子：要求先付款' })
    expect(s.tasksFor(c.id).every((t) => t.status === 'cancelled')).toBe(true)
    expect(listCreators(s.db, { scammer: true }).map((x) => x.id)).toEqual([c.id])
    expect(explain(s.ctx, c.id).blockers).toContain('已标记为骗子')
    unmarkScammer(s.ctx, c.id)
    expect(s.get(c.id)).toMatchObject({ scammer: false, blacklisted: false })
  })

  it('有兴趣 → 已回复改为有意向；意向明确拒绝 → 明确拒绝（不进黑名单）；意向变化写进记录', () => {
    const s = setupFlow()
    const c = s.creator('15550302', { stage: '已回复' })
    setIntent(s.ctx, c.id, { intent: '犹豫', source: '手动', reason: '说要考虑' })
    expect(s.get(c.id)).toMatchObject({ stage: '已回复', intent: '犹豫', intentReason: '说要考虑' })
    setIntent(s.ctx, c.id, { intent: '有兴趣', source: '手动' })
    expect(s.get(c.id).stage).toBe('有意向')
    setIntent(s.ctx, c.id, { intent: '想要其他产品', products: '蓝色款', source: '手动' })
    expect(s.alertsFor(c.id).some((a) => a.kind === 'other_product')).toBe(true)
    setIntent(s.ctx, c.id, { intent: '明确拒绝', source: '手动' })
    expect(s.get(c.id)).toMatchObject({ stage: '明确拒绝', blacklisted: false })
    expect(listLog(s.db, c.id, 20).filter((l) => l.kind === 'intent').map((l) => l.to)).toEqual(['明确拒绝', '想要其他产品', '有兴趣', '犹豫'])
  })

  it('产品图只能在产品讲解之前发，同一条不重复发', () => {
    const s = setupFlow()
    const c = s.creator('15550303', { stage: '有意向' })
    const t = listTemplates(s.db).find((x) => x.purpose === 'product_images')!
    expect(sendProductImages(s.ctx, c.id, t.id).queued).toBe(true)
    expect(() => sendProductImages(s.ctx, c.id, t.id)).toThrow('已经发给过')
    setStageManually(s.ctx, c.id, '产品讲解', '测试')
    expect(() => sendProductImages(s.ctx, c.id, t.id)).toThrow('只在产品讲解之前')
  })
})

describe('历史达人纳入流程', () => {
  it('先预览，确认后才去掉历史标记；计时从纳入时刻算起', async () => {
    const s = setupFlow()
    const c = s.creator('15550401', { stage: '已建联', fromHistory: true })
    await s.advance(5 * DAY, HOUR)
    expect(s.tasksFor(c.id)).toHaveLength(0)
    const preview = previewEnroll(s.ctx, [c.id])
    expect(preview[0]).toMatchObject({ creatorId: c.id, next: '第 2 轮跟进', at: s.clock.now() + 48 * HOUR })
    expect(s.get(c.id).fromHistory).toBe(true)
    expect(enroll(s.ctx, [c.id])).toBe(1)
    expect(s.get(c.id)).toMatchObject({ fromHistory: false, enrolledAt: s.clock.now() })
    await s.advance(47 * HOUR, HOUR)
    expect(s.sentTo(c.phone)).toHaveLength(0)
    await s.advance(2 * HOUR, HOUR)
    expect(s.sentTo(c.phone)).toHaveLength(1)
  })
})
