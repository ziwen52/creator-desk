import { describe, expect, it } from 'vitest'
import { listCreators } from '../../src/core/creators'
import {
  approvePolicy,
  complete,
  confirmDraft,
  confirmForm,
  enroll,
  explain,
  listLog,
  markFormFilled,
  markInfoReceived,
  markVideoPublished,
  markVideoReceived,
  markReceived,
  markScammer,
  orderPlaced,
  pendingReviews,
  previewEnroll,
  rejectUnqualified,
  reviewVideo,
  sendProductImages,
  setIntent,
  setStageManually,
  undoLog,
  unmarkScammer
} from '../../src/core/flow'
import { listTemplates } from '../../src/core/templates'
import { DAY, HOUR, setupFlow } from '../helpers/flow-setup'

const AMAZON = 'https://www.amazon.com/shop/sample.creator'
const TK = 'https://www.tiktok.com/@sample.creator'

describe('资料清单与关口', () => {
  it('对方发亚马逊主页、TK 链接、@用户名：阶段和资料都不会自己变', () => {
    const s = setupFlow()
    const c = s.creator('15550101', { stage: '资料收集中' })
    s.conn.simulateReply(c.phone, `here is my storefront ${AMAZON}`)
    s.conn.simulateReply(c.phone, `and my tiktok ${TK} @sample_handle`)
    expect(s.get(c.id)).toMatchObject({ stage: '资料收集中', amazonUrl: null, tkAccount: null })
    expect(listLog(s.db, c.id).filter((l) => l.kind === 'stage' || l.kind === 'checklist')).toHaveLength(0)
  })

  it('点「资料已收到」→ 待定政策并通知我审核；可以撤销', () => {
    const s = setupFlow()
    const c = s.creator('15550102', { stage: '资料收集中' })
    expect(() => markInfoReceived(s.ctx, s.creator('15550109').id)).toThrow('不能这样操作')
    markInfoReceived(s.ctx, c.id)
    expect(s.get(c.id).stage).toBe('待定政策')
    expect(s.alertsFor(c.id).some((a) => a.kind === 'review')).toBe(true)
    expect(pendingReviews(s.ctx).map((r) => r.creatorId)).toEqual([c.id])
    const log = listLog(s.db, c.id).find((l) => l.to === '待定政策')!
    expect(log).toMatchObject({ auto: false, undoable: true })
    undoLog(s.ctx, log.id)
    expect(s.get(c.id).stage).toBe('资料收集中')
  })

  it('我不点通过，程序不发下一步话术；关口停留 12 小时只提醒我；点通过后才进入待验证视频', async () => {
    const s = setupFlow()
    const c = s.creator('15550103', { stage: '资料收集中' })
    markInfoReceived(s.ctx, c.id)
    await s.advance(5 * DAY, HOUR)
    expect(s.tasksFor(c.id)).toHaveLength(0)
    expect(s.get(c.id).stage).toBe('待定政策')
    expect(s.alertsFor(c.id).filter((a) => a.kind === 'stay')).toHaveLength(1)
    expect(() => approvePolicy(s.ctx, c.id, '  ')).toThrow('请先填写合作政策')
    approvePolicy(s.ctx, c.id, '免费寄样，发布一条视频')
    expect(s.get(c.id)).toMatchObject({ stage: '待验证视频', policy: '免费寄样，发布一条视频' })
    // 默认弹出草稿，由我确认后才进发件箱
    expect(s.tasksFor(c.id)).toHaveLength(0)
    const draft = s.alertsFor(c.id).find((a) => a.kind === 'draft')!
    expect(draft.draft!.body).toMatch(/^测试话术：ask_video/)
    confirmDraft(s.ctx, draft.id, draft.draft!.body)
    await s.flush()
    expect(s.sentTo(c.phone)).toHaveLength(1)
  })

  it('待验证视频时对方发视频，阶段不会自己变；点「已收到验证视频」→ 待审核视频（可撤销）；打回 → 回到待验证视频并记录原因；通过 → 待填表', () => {
    const s = setupFlow()
    const c = s.creator('15550104', { stage: '待验证视频' })
    s.conn.simulateReply(c.phone, 'see this', { type: 'image' })
    s.conn.simulateReply(c.phone, '', { type: 'video' })
    expect(s.get(c.id)).toMatchObject({ stage: '待验证视频', videoReceivedAt: null })
    markVideoReceived(s.ctx, c.id)
    expect(s.get(c.id).stage).toBe('待审核视频')
    expect(s.get(c.id).videoReceivedAt).toBe(s.clock.now())
    expect(s.alertsFor(c.id).some((a) => a.kind === 'review')).toBe(true)
    const log = listLog(s.db, c.id).find((l) => l.to === '待审核视频')!
    expect(log.undoable).toBe(true)
    undoLog(s.ctx, log.id)
    expect(s.get(c.id)).toMatchObject({ stage: '待验证视频', videoReceivedAt: null })
    markVideoReceived(s.ctx, c.id)
    expect(() => reviewVideo(s.ctx, c.id, false, '')).toThrow('打回需要填写原因')
    reviewVideo(s.ctx, c.id, false, '画面太暗')
    expect(s.get(c.id)).toMatchObject({ stage: '待验证视频', videoReview: '打回', videoReviewNote: '画面太暗' })
    expect(listLog(s.db, c.id).find((l) => l.kind === 'review')).toMatchObject({ to: '打回', reason: '画面太暗', auto: false })
    markVideoReceived(s.ctx, c.id)
    reviewVideo(s.ctx, c.id, true, '')
    expect(s.get(c.id).stage).toBe('待填表')
  })

  it('待填表时收到回复只通知我核对，由我点「已填表」；确认通过 → 产品讲解；打回 → 待填表', () => {
    const s = setupFlow()
    const c = s.creator('15550105', { stage: '待填表' })
    s.conn.simulateReply(c.phone, 'done!')
    expect(s.get(c.id).stage).toBe('待填表')
    expect(s.alertsFor(c.id).some((a) => a.kind === 'check_form')).toBe(true)
    markFormFilled(s.ctx, c.id)
    expect(s.get(c.id).stage).toBe('待确认填表')
    confirmForm(s.ctx, c.id, false, '缺尺码')
    expect(s.get(c.id).stage).toBe('待填表')
    markFormFilled(s.ctx, c.id)
    confirmForm(s.ctx, c.id, true, '')
    expect(s.get(c.id)).toMatchObject({ stage: '产品讲解', formConfirmed: true })
  })

  it('关口可以判「不符合要求」；非关口阶段不能用关口操作', () => {
    const s = setupFlow()
    const c = s.creator('15550106', { stage: '待定政策' })
    expect(() => reviewVideo(s.ctx, c.id, true, '')).toThrow('不能这样操作')
    rejectUnqualified(s.ctx, c.id, '粉丝太少')
    expect(s.get(c.id).stage).toBe('不符合要求')
  })
})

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
    const c = s.creator('15550301', { stage: '资料收集中' })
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
