/**
 * 我手动推进的操作：下一步、不符合要求、已下单、已收货、视频已发布、反馈、完成、明确拒绝、改阶段。
 * 合作准备中的清单操作和「进入产品讲解」在 checklist.ts。软件不理解消息内容，这些都由我点（可撤销的会写明）。
 */
import type { Creator } from '../creators'
import { changed, mustGetCreator, type FlowContext } from './context'
import { getFlowSettings } from './settings'
import { addLocalDays } from '../clock'
import { FlowError, isEndStage, isStage, coopBranch, PREP_STAGE } from './stages'
import { addLog, resolveAlertsFor } from './store'
import { notifyStage } from './notice'
import { changeStage } from './transitions'
import { GATE_ADVANCE, STAGE } from '../stages'

function expectStage(c: Creator, ...stages: string[]): void {
  if (!stages.includes(c.stage)) throw new FlowError(`当前阶段是「${c.stage}」，不能这样操作（需要：${stages.join(' / ')}）`)
}

/** 收货后的操作按合作类型分：还没定就先请我选 */
function expectBranch(c: Creator, want: 'tk' | 'private', message: string): void {
  const branch = coopBranch(c.coopType)
  if (branch === null) throw new FlowError('合作类型还没定，请先选合作类型')
  if (branch !== want) throw new FlowError(message)
}

const clean = (s: string | null | undefined): string => (s ?? '').trim()

/** 合作准备中：不符合要求（填说明），取消全部待发任务 */
export function rejectUnqualified(ctx: FlowContext, id: number, note: string): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, PREP_STAGE)
  addLog(ctx.db, ctx.clock, { creatorId: c.id, kind: 'review', from: c.stage, to: STAGE.unqualified, reason: clean(note), auto: false })
  resolveAlertsFor(ctx.db, ctx.clock, c.id, ['review', 'ready'])
  return changeStage(ctx, c, STAGE.unqualified, { reason: clean(note) || '我判断不符合要求', auto: false, cancel: 'all' })
}

/** 「下一步」：沟通中 → 合作准备中；产品讲解 → 待下单（合作准备中 → 产品讲解用 checklist 的 enterExplain） */
const ADVANCE: Readonly<Record<string, string>> = GATE_ADVANCE
export function advance(ctx: FlowContext, id: number): Creator {
  const c = mustGetCreator(ctx, id)
  const to = ADVANCE[c.stage]
  if (!to) throw new FlowError(`「${c.stage}」没有手动的下一步`)
  const updated = changeStage(ctx, c, to, { reason: '我手动推进', auto: false })
  notifyStage(ctx, updated, `我把阶段推进到「${to}」`)
  return updated
}
export const advanceTarget = (stage: string): string | null => ADVANCE[stage] ?? null

/** 待下单：填入我方订单号和预计送达日期 → 已寄样 */
export function orderPlaced(ctx: FlowContext, id: number, orderNo: string, eta: string | null): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, STAGE.toOrder)
  if (!clean(orderNo)) throw new FlowError('请填写我方订单号')
  if (eta !== null && !/^\d{4}-\d{2}-\d{2}$/.test(eta)) throw new FlowError('预计送达日期格式应为 YYYY-MM-DD')
  const updated = changeStage(ctx, c, STAGE.shipped, { reason: '我填写了订单号，已下单', auto: false, patch: { orderNo: clean(orderNo), eta } })
  notifyStage(ctx, updated, '样品已经下单寄出', eta ? `预计送达日期：${eta}` : '')
  return updated
}

/** 已寄样：我确认对方收到了 → 已收货（可撤销） */
export function markReceived(ctx: FlowContext, id: number): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, STAGE.shipped)
  const updated = changeStage(ctx, c, STAGE.received, { reason: '我标记了「已收货」', auto: false, undoable: true })
  notifyStage(ctx, updated, '我确认达人已经收到样品')
  return updated
}

/** 已收货（TK 视频类型）：我看到视频发布后填链接点「视频已发布」→ 视频已发布（可撤销） */
export function markVideoPublished(ctx: FlowContext, id: number, url: string): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, STAGE.received)
  expectBranch(c, 'tk', '「私下反馈」类型的达人请用「标为反馈」')
  const link = clean(url)
  const updated = changeStage(ctx, c, STAGE.videoPosted, { reason: '我标记了「视频已发布」', auto: false, undoable: true, patch: link ? { videoUrl: link } : {} })
  notifyStage(ctx, updated, '我看到达人的视频已经发布')
  return updated
}

/**
 * 明确拒绝（我判断）：取消全部待发任务，之后不再生成任何自动任务，开场白也不会再发。不进黑名单（黑名单只放骗子）。可撤销。
 */
export function refuseExplicitly(ctx: FlowContext, id: number, note: string): Creator {
  const c = mustGetCreator(ctx, id)
  if (c.stage === STAGE.refused) return c
  return changeStage(ctx, c, STAGE.refused, { reason: clean(note) || '我标记了「明确拒绝」', auto: false, undoable: true, cancel: 'all' })
}

/** 私下反馈类型：把某条消息标为「反馈」→ 已收到反馈 */
export function markFeedback(ctx: FlowContext, id: number, note: string): Creator {
  const c = mustGetCreator(ctx, id)
  expectBranch(c, 'private', '只有「私下反馈」类型的达人可以标记反馈')
  expectStage(c, STAGE.received, STAGE.feedback)
  if (c.stage === STAGE.feedback) return c
  return changeStage(ctx, c, STAGE.feedback, { reason: `我把消息标为反馈${clean(note) ? `：${clean(note).slice(0, 200)}` : ''}`, auto: false })
}

/** 视频已发布 / 已收到反馈 → 已完成（我审核后点） */
export function complete(ctx: FlowContext, id: number): Creator {
  const c = mustGetCreator(ctx, id)
  expectStage(c, STAGE.videoPosted, STAGE.feedback)
  resolveAlertsFor(ctx.db, ctx.clock, c.id, ['video_published'])
  return changeStage(ctx, c, STAGE.done, { reason: c.stage === STAGE.videoPosted ? '我审核了视频' : STAGE.feedback, auto: false })
}

/** 我手动把阶段改成任意值（达人详情页的「改阶段」） */
/** 我手动改阶段。改为「暂不感兴趣」时记下再联系日期（不填默认按设置的天数） */
export function setStageManually(ctx: FlowContext, id: number, stage: string, reason: string, recontactOn: string | null = null): Creator {
  if (!isStage(stage)) throw new FlowError(`没有这个阶段：${stage}`)
  if (recontactOn !== null && !/^\d{4}-\d{2}-\d{2}$/.test(recontactOn)) throw new FlowError('再联系日期格式应为 YYYY-MM-DD')
  const c = mustGetCreator(ctx, id)
  if (c.stage === stage) return c
  const date = stage === STAGE.notNow ? (recontactOn ?? addLocalDays(ctx.clock.now(), getFlowSettings(ctx.db).recontactDays)) : null
  const why = clean(reason) || '我手动修改'
  const updated = changeStage(ctx, c, stage, {
    reason: date ? `${why}；${date} 再联系` : why,
    auto: false,
    cancel: isEndStage(stage) || date ? 'all' : 'flow',
    ...(date ? { patch: { recontactOn: date } } : {})
  })
  changed(ctx)
  return updated
}
