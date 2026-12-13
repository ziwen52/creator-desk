/**
 * 关口与我手动推进的操作。关口（待定政策 / 待审核视频 / 待确认填表）只能由我点通过；每次审核都记录结果和备注。
 */
import type { Creator } from '../creators'
import { changed, mustGetCreator, type FlowContext } from './context'
import { reviewAlert } from './inbound'
import { FlowError, isEndStage, isStage, isTkVideo } from './stages'
import { addLog, resolveAlertsFor } from './store'
import { changeStage } from './transitions'

function expectStage(c: Creator, ...stages: string[]): void {
  if (!stages.includes(c.stage)) throw new FlowError(`当前阶段是「${c.stage}」，不能这样操作（需要：${stages.join(' / ')}）`)
}

function review(ctx: FlowContext, c: Creator, result: '通过' | '打回' | '不符合要求', note: string): void {
  addLog(ctx.db, ctx.clock, { creatorId: c.id, kind: 'review', from: c.stage, to: result, reason: note, auto: false })
  resolveAlertsFor(ctx.db, ctx.clock, c.id, ['review', 'stay', 'check_form'])
}

const clean = (s: string | null | undefined): string => (s ?? '').trim()

/** 资料收集中：我核对过亚马逊主页和 TK 账号后点「资料已收到」→ 待定政策（可撤销） */
export function markInfoReceived(ctx: FlowContext, id: number): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, '资料收集中')
  const next = changeStage(ctx, c, '待定政策', { reason: '我标记了「资料已收到」', auto: false, undoable: true })
  reviewAlert(ctx, next, '资料已收到，请填写合作政策')
  return next
}

/** 待验证视频：我在对话里看到视频后点「已收到验证视频」→ 待审核视频（可撤销） */
export function markVideoReceived(ctx: FlowContext, id: number): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, '待验证视频')
  const next = changeStage(ctx, c, '待审核视频', {
    reason: '我标记了「已收到验证视频」',
    auto: false,
    undoable: true,
    patch: { videoReceivedAt: ctx.clock.now(), videoReview: null, videoReviewNote: null }
  })
  reviewAlert(ctx, next, '已收到验证视频，请审核')
  return next
}

/** 已收货（TK 视频类型）：我看到视频发布后填链接点「视频已发布」→ 视频已发布（可撤销） */
export function markVideoPublished(ctx: FlowContext, id: number, url: string): Creator {
  const c = mustGetCreator(ctx, id)
  if (!isTkVideo(c.coopType)) throw new FlowError('「私下反馈」类型的达人请用「标为反馈」')
  expectStage(c, '已收货')
  const link = clean(url)
  return changeStage(ctx, c, '视频已发布', { reason: '我标记了「视频已发布」', auto: false, undoable: true, patch: link ? { videoUrl: link } : {} })
}

/** 待定政策：填写合作政策并通过 → 待验证视频 */
export function approvePolicy(ctx: FlowContext, id: number, policy: string): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, '待定政策')
  const text = clean(policy)
  if (!text) throw new FlowError('请先填写合作政策')
  review(ctx, c, '通过', '合作政策已确定')
  return changeStage(ctx, c, '待验证视频', { reason: '我通过了「待定政策」', auto: false, patch: { policy: text } })
}

/** 任一关口：不符合要求 */
export function rejectUnqualified(ctx: FlowContext, id: number, note: string): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, '待定政策', '待审核视频', '待确认填表')
  review(ctx, c, '不符合要求', clean(note))
  return changeStage(ctx, c, '不符合要求', { reason: clean(note) || '我判断不符合要求', auto: false, cancel: 'all' })
}

/** 待审核视频：通过 → 待填表；打回（填写原因）→ 回到待验证视频 */
export function reviewVideo(ctx: FlowContext, id: number, pass: boolean, note: string): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, '待审核视频')
  const text = clean(note)
  if (!pass && !text) throw new FlowError('打回需要填写原因')
  review(ctx, c, pass ? '通过' : '打回', text)
  return pass
    ? changeStage(ctx, c, '待填表', { reason: '我通过了验证视频', auto: false, patch: { videoReview: '通过', videoReviewNote: text || null } })
    : changeStage(ctx, c, '待验证视频', { reason: `验证视频被打回：${text}`, auto: false, patch: { videoReview: '打回', videoReviewNote: text } })
}

/** 待填表：我核对后点「已填表」→ 待确认填表（程序不自动改） */
export function markFormFilled(ctx: FlowContext, id: number): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, '待填表')
  resolveAlertsFor(ctx.db, ctx.clock, c.id, ['check_form'])
  const next = changeStage(ctx, c, '待确认填表', { reason: '我标记了「已填表」', auto: false })
  reviewAlert(ctx, next, '已填表，请确认')
  return next
}

/** 待确认填表：通过 → 产品讲解；打回 → 回到待填表 */
export function confirmForm(ctx: FlowContext, id: number, pass: boolean, note: string): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, '待确认填表')
  review(ctx, c, pass ? '通过' : '打回', clean(note))
  return pass
    ? changeStage(ctx, c, '产品讲解', { reason: '我确认了填表', auto: false, patch: { formConfirmed: true } })
    : changeStage(ctx, c, '待填表', { reason: `填表被打回${clean(note) ? `：${clean(note)}` : ''}`, auto: false, patch: { formConfirmed: false } })
}

/** 非关口的「下一步」：有意向 → 资料收集中、产品讲解 → 待下单 */
const ADVANCE: Record<string, string> = { 已回复: '有意向', 有意向: '资料收集中', 产品讲解: '待下单' }
export function advance(ctx: FlowContext, id: number): Creator {
  const c = mustGetCreator(ctx, id)
  const to = ADVANCE[c.stage]
  if (!to) throw new FlowError(`「${c.stage}」没有手动的下一步`)
  return changeStage(ctx, c, to, { reason: '我手动推进', auto: false })
}
export const advanceTarget = (stage: string): string | null => ADVANCE[stage] ?? null

/** 待下单：填入我方订单号和预计送达日期 → 已寄样 */
export function orderPlaced(ctx: FlowContext, id: number, orderNo: string, eta: string | null): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, '待下单')
  if (!clean(orderNo)) throw new FlowError('请填写我方订单号')
  if (eta !== null && !/^\d{4}-\d{2}-\d{2}$/.test(eta)) throw new FlowError('预计送达日期格式应为 YYYY-MM-DD')
  return changeStage(ctx, c, '已寄样', { reason: '我填写了订单号，已下单', auto: false, patch: { orderNo: clean(orderNo), eta } })
}

/** 已寄样：我确认对方收到了 → 已收货（可撤销） */
export function markReceived(ctx: FlowContext, id: number): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, '已寄样')
  return changeStage(ctx, c, '已收货', { reason: '我标记了「已收货」', auto: false, undoable: true })
}

/**
 * 明确拒绝（我判断）：取消全部待发任务，之后不再生成任何自动任务，开场白也不会再发。不进黑名单（黑名单只放骗子）。可撤销。
 */
export function refuseExplicitly(ctx: FlowContext, id: number, note: string): Creator {
  const c = mustGetCreator(ctx, id)
  if (c.stage === '明确拒绝') return c
  return changeStage(ctx, c, '明确拒绝', { reason: clean(note) || '我标记了「明确拒绝」', auto: false, undoable: true, cancel: 'all' })
}

/** 私下反馈类型：把某条消息标为「反馈」→ 已收到反馈 */
export function markFeedback(ctx: FlowContext, id: number, note: string): Creator {
  const c = mustGetCreator(ctx, id)
  if (isTkVideo(c.coopType)) throw new FlowError('只有「私下反馈」类型的达人可以标记反馈')
  expectStage(c, '已收货', '已收到反馈')
  if (c.stage === '已收到反馈') return c
  return changeStage(ctx, c, '已收到反馈', { reason: `我把消息标为反馈${clean(note) ? `：${clean(note).slice(0, 200)}` : ''}`, auto: false })
}

/** 视频已发布 / 已收到反馈 → 已完成（我审核后点） */
export function complete(ctx: FlowContext, id: number): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, '视频已发布', '已收到反馈')
  resolveAlertsFor(ctx.db, ctx.clock, c.id, ['video_published'])
  return changeStage(ctx, c, '已完成', { reason: c.stage === '视频已发布' ? '我审核了视频' : '已收到反馈', auto: false })
}

/** 我手动把阶段改成任意值（达人详情页的「改阶段」） */
export function setStageManually(ctx: FlowContext, id: number, stage: string, reason: string): Creator {
  if (!isStage(stage)) throw new FlowError(`没有这个阶段：${stage}`)
  const c = mustGetCreator(ctx, id)
  if (c.stage === stage) return c
  const updated = changeStage(ctx, c, stage, { reason: clean(reason) || '我手动修改', auto: false, cancel: isEndStage(stage) ? 'all' : 'flow' })
  changed(ctx)
  return updated
}
