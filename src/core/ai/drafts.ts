/**
 * 草稿：发送 / 修改后发送 / 丢弃；新消息让旧草稿作废；跟进草稿超过 12 小时作废并通知我。
 * 采纳率：最近 30 条同类草稿里「原样发送或小改后发送」的比例。
 */
import { getCreator } from '../creators'
import { notifyMe, sendProductImages, type FlowContext } from '../flow'
import { enqueue, getTaskByKey } from '../outbox'
import { decidedDrafts, getRun, openDrafts, releaseRefs, updateRun, type AiRun } from './store'
import { editRatio, SMALL_EDIT } from './text'
import type { AiTrigger } from './types'

export const FOLLOWUP_DRAFT_TTL_MS = 12 * 3_600_000
export const ADOPTION_SAMPLES = 30
export const ADOPTION_MIN = 0.8

export class DraftError extends Error {}

const mustDraft = (ctx: FlowContext, id: number): AiRun => {
  const r = getRun(ctx.db, id)
  if (!r || r.outcome !== 'draft') throw new DraftError('这条草稿已经处理过或作废了')
  return r
}

/** 发送草稿（text 是我最后确认的文字；和草稿不同就是「修改后发送」） */
export function sendDraft(ctx: FlowContext, id: number, text: string): { outcome: 'sent' | 'edited'; editRatio: number } {
  const r = mustDraft(ctx, id)
  const body = text.trim()
  if (!body) throw new DraftError('内容不能为空')
  const c = getCreator(ctx.db, r.creatorId)
  if (!c) throw new DraftError('达人不存在')
  if (c.blacklisted) throw new DraftError('达人在黑名单里，不能发送')
  const now = ctx.clock.now()
  // 跟进 / 阶段通知用原来的任务编号（流程据此判断这一轮已处理）；编号被占用时退回「手动」编号
  const key = r.taskKey && !getTaskByKey(ctx.db, r.taskKey) ? r.taskKey : `manual:ai:${r.id}`
  enqueue(ctx.db, ctx.clock, { key, creatorId: c.id, phone: c.phone, scheduledAt: now, body, source: 'AI', meta: { aiRunId: r.id } })
  const ratio = editRatio(r.draftText ?? '', body)
  const outcome = ratio === 0 ? 'sent' : 'edited'
  updateRun(ctx.db, ctx.clock, r.id, { outcome, finalText: body, editRatio: Math.round(ratio * 1000) / 1000, decidedAt: now, taskKey: key })
  const img = r.info?.productImage
  if (typeof img === 'number') {
    try {
      sendProductImages(ctx, c.id, img, 'AI')
    } catch {
      /* 产品图发不了（已发过等）不影响文字 */
    }
  }
  ctx.onChange?.()
  return { outcome, editRatio: ratio }
}

export function discardDraft(ctx: FlowContext, id: number): void {
  const r = mustDraft(ctx, id)
  updateRun(ctx.db, ctx.clock, r.id, { outcome: 'discarded', decidedAt: ctx.clock.now() })
  ctx.onChange?.()
}

/** 作废这位达人的草稿；返回作废的草稿（阶段通知要并入下一次调用） */
export function voidDrafts(ctx: FlowContext, creatorId: number, reason: string): AiRun[] {
  const list = openDrafts(ctx.db, creatorId)
  for (const r of list) {
    updateRun(ctx.db, ctx.clock, r.id, { outcome: 'void', decidedAt: ctx.clock.now(), error: reason })
  }
  return list
}

/** 跟进 / 再次联系的草稿放了 12 小时还没处理：作废并通知我 */
export function expireDrafts(ctx: FlowContext): number {
  const now = ctx.clock.now()
  const old = openDrafts(ctx.db).filter((r) => (r.trigger === 'followup' || r.trigger === 'recontact') && now - r.createdAt > FOLLOWUP_DRAFT_TTL_MS)
  for (const r of old) {
    updateRun(ctx.db, ctx.clock, r.id, { outcome: 'void', decidedAt: now, error: '跟进草稿超过 12 小时没处理，已作废' })
    notifyMe(ctx, { key: `ai-expire:${r.id}`, creatorId: r.creatorId, title: '跟进草稿已作废', body: '一条 AI 跟进草稿超过 12 小时没处理，已作废，这一轮跟进跳过。' })
  }
  if (old.length) ctx.onChange?.()
  return old.length
}

/** 被作废的阶段通知草稿：放回触发编号，交给下一次调用 */
export function reclaimNotices(ctx: FlowContext, voided: AiRun[]): { key: string; event: string; detail: string }[] {
  const out: { key: string; event: string; detail: string }[] = []
  for (const r of voided) {
    const notices = Array.isArray(r.info?.notices) ? (r.info.notices as { key: string; event: string; detail: string }[]) : []
    if (!notices.length) continue
    releaseRefs(ctx.db, notices.map((n) => n.key))
    out.push(...notices)
  }
  return out
}

export interface Adoption {
  samples: number
  adopted: number
  rate: number | null
  /** 样本够 30 条且采纳率 ≥ 80% */
  ok: boolean
}

export function adoption(ctx: FlowContext, trigger: AiTrigger | null, stage: string | null): Adoption {
  const rows = decidedDrafts(ctx.db, trigger, stage, ADOPTION_SAMPLES)
  const adopted = rows.filter((r) => r.outcome === 'sent' || (r.outcome === 'edited' && (r.editRatio ?? 1) <= SMALL_EDIT)).length
  const rate = rows.length ? adopted / rows.length : null
  return { samples: rows.length, adopted, rate, ok: rows.length >= ADOPTION_SAMPLES && rate !== null && rate >= ADOPTION_MIN }
}
