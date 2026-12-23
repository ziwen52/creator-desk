/**
 * 一次 AI 回复发出去的各部分（文字、产品图片）：
 * - 编号 = 前缀 + 这次 AI 调用（记录 ID + 生成时刻）+ 部分序号（0 文字、1 产品图片）；不同调用永远不撞，同一次调用重复触发才算重复；
 * - 「已发送」不存下来，每次按发件箱里各部分的真实状态算：文字和每张图片都拿到 WhatsApp 确认才算，
 *   有任何一部分没确认就是「部分发送」（一部分都没发出是「没有发出」），写明哪部分、为什么；
 * - 有部分被跳过或失败：进「需要你处理」。
 */
import type { Creator } from '../creators'
import { needsAttention, sendAiImages, type FlowContext } from '../flow'
import { enqueueOrSkip, getTask, getTaskByKey, type OutboxTask } from '../outbox'
import type { Db } from '../db'
import type { DeliveryView } from './model'
import { runsToSettle, updateRun, type AiRun } from './store'

/** 存在 ai_runs.info.sends 里：这次回复排进发件箱的每一条任务 */
interface SendRecord {
  part: 'text' | 'images'
  taskId: number | null
  /** 没能排进发件箱的原因（素材停用、阶段不允许等） */
  error: string | null
}

const TEXT_PART = 0
const IMAGE_PART = 1

/** 这次 AI 调用某一部分的任务编号，如 ai:r57.mbx3k2:0、follow:12:2:mbw1:r58.mbx9z1:0 */
export const runTaskKey = (base: string, r: Pick<AiRun, 'id' | 'createdAt'>, part: number): string => `${base}:r${r.id}.${r.createdAt.toString(36)}:${part}`

export interface ReplySend {
  /** 文字任务的编号前缀：ai / manual:ai / 跟进和阶段通知用流程给的编号 */
  base: string
  body: string
  productId: number | null
  /** 我点了「发送」的草稿（人工参与期间照常发） */
  approved: boolean
  meta?: Record<string, unknown>
}

/** 把一次回复的文字和产品图片排进发件箱。调用方把 sends 存进 info，并在 clearAttention 之后调用 settleRun */
export function enqueueReply(ctx: FlowContext, r: AiRun, c: Creator, s: ReplySend): { taskKey: string; sends: SendRecord[]; actions: string[] } {
  const meta = { ...(s.meta ?? {}), aiRunId: r.id, ...(s.approved ? { approved: true } : {}) }
  const actions: string[] = []
  const text = enqueueOrSkip(ctx.db, ctx.clock, { key: runTaskKey(s.base, r, TEXT_PART), creatorId: c.id, phone: c.phone, scheduledAt: ctx.clock.now(), body: s.body, source: 'AI', meta })
  if (text.skipped) actions.push(`文字${text.task.reason ?? '被跳过'}`)
  const sends: SendRecord[] = [{ part: 'text', taskId: text.task.id, error: null }]
  if (s.productId !== null) {
    try {
      const img = sendAiImages(ctx, c.id, s.productId, { key: runTaskKey(s.approved ? 'product:ai' : 'aiimg', r, IMAGE_PART), approved: s.approved, meta })
      actions.push(img.skipped ? `产品图片${img.task.reason ?? '被跳过'}` : `产品图片素材 ${s.productId} 已进发件箱`)
      sends.push({ part: 'images', taskId: img.task.id, error: null })
    } catch (e) {
      // 图片排不进去不影响文字，但这次回复不能算发完
      const why = e instanceof Error ? e.message : String(e)
      actions.push(`产品图片没有发：${why}`)
      sends.push({ part: 'images', taskId: null, error: why })
    }
  }
  return { taskKey: text.task.key, sends, actions }
}

type PartView = DeliveryView['parts'][number]

function partsOfTask(t: OutboxTask, isImages: boolean): PartView[] {
  let n = 0
  return t.parts.map((p): PartView => {
    const label = p.type === 'image' ? `图片 ${++n}` : isImages ? '图片说明' : '文字'
    if (p.status === 'sent') return { label, state: 'sent', reason: null }
    if (t.status === 'failed') return { label, state: 'failed', reason: p.reason ?? t.reason }
    if (t.status === 'cancelled') return { label, state: t.meta?.skippedBy !== undefined ? 'skipped' : 'cancelled', reason: t.reason }
    // 任务标成已发、这部分却没确认：不能算发出
    if (t.status === 'sent') return { label, state: 'failed', reason: '没有拿到 WhatsApp 确认' }
    return { label, state: 'waiting', reason: t.reason }
  })
}

const recordsOf = (r: AiRun): SendRecord[] | null => (Array.isArray(r.info?.sends) ? (r.info.sends as SendRecord[]) : null)

const STATE_TEXT: Record<PartView['state'], string> = { sent: '已发出', waiting: '还没发出', failed: '发送失败', cancelled: '已取消', skipped: '被跳过' }
const describe = (p: PartView): string => (p.state === 'skipped' ? `${p.label}${p.reason ?? '被跳过'}` : `${p.label}${STATE_TEXT[p.state]}${p.reason ? `（${p.reason}）` : ''}`)

/** 这次回复发到哪一步了；没有要发的内容（草稿、只记录……）返回 null */
export function deliveryOf(db: Db, r: AiRun): DeliveryView | null {
  if (r.outcome !== 'queued' && r.outcome !== 'sent' && r.outcome !== 'edited') return null
  const parts: PartView[] = []
  const records = recordsOf(r)
  if (records) {
    for (const s of records) {
      const t = s.taskId === null ? null : getTask(db, s.taskId)
      if (t) parts.push(...partsOfTask(t, s.part === 'images'))
      else parts.push({ label: s.part === 'text' ? '文字' : '产品图片', state: 'failed', reason: s.error ?? '发件箱里没有这条任务' })
    }
  } else {
    // 0.7.2 以前的记录没有逐项登记：只能核对文字。任务比这次调用还早 = 编号撞上了旧任务，文字其实没发
    const t = r.taskKey ? getTaskByKey(db, r.taskKey) : null
    if (t && t.createdAt >= r.createdAt) parts.push(...partsOfTask(t, false))
    else parts.push({ label: '文字', state: 'skipped', reason: t ? `被跳过：与 #${t.id}（${t.key}）重复` : '没有进发件箱' })
  }
  const missing = parts.filter((p) => p.state !== 'sent')
  const has = (s: PartView['state']): boolean => parts.some((p) => p.state === s)
  const done = parts.filter((p) => p.state === 'sent').map((p) => p.label)
  const detail = [...(done.length ? [`${done.join('、')}已发出`] : []), ...missing.map(describe)].join('；')
  if (missing.length === 0) return { state: 'sent', text: '已发送', parts }
  if (done.length > 0) return { state: 'partial', text: `部分发送：${detail}`, parts }
  if (has('waiting')) {
    // 还没轮到发，但已经知道有一部分发不了
    return missing.every((p) => p.state === 'waiting') ? { state: 'waiting', text: '已进发件箱，还没发出', parts } : { state: 'partial', text: `部分发送：${detail}`, parts }
  }
  return { state: 'none', text: `没有发出：${detail}`, parts }
}

/**
 * 有部分被跳过或发送失败：进「需要你处理」。已经排好、还在等的部分发出时会清掉「需要你处理」，
 * 所以等所有部分都有结果后再提一次（之后不再提）。
 */
export function settleRun(ctx: FlowContext, runId: number, r: AiRun | null): void {
  const d = r && recordsOf(r) ? deliveryOf(ctx.db, r) : null
  if (!r || !d) return
  if (d.parts.some((p) => p.state === 'skipped' || p.state === 'failed')) needsAttention(ctx, r.creatorId, `AI 回复${d.text}`)
  if (!d.parts.some((p) => p.state === 'waiting')) updateRun(ctx.db, ctx.clock, runId, { info: { ...r.info, settled: true } })
}

/** 核对还没有结果的回复（发件箱发出一条后、定时检查时） */
export function settleDeliveries(ctx: FlowContext): void {
  for (const r of runsToSettle(ctx.db)) {
    if (deliveryOf(ctx.db, r)?.parts.some((p) => p.state === 'waiting')) continue
    settleRun(ctx, r.id, r)
  }
}
