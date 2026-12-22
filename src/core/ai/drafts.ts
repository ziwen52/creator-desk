/**
 * 草稿：发送 / 修改后发送 / 只应用建议、不回复 / 丢弃；新消息让旧草稿作废；跟进草稿超过 12 小时作废并通知我。
 * 建议：发送时勾选的先标为「等发出后应用」，发件箱真的发出这条文字后才应用（自动档同样）；发出前被取消、丢弃、作废都不改任何资料。
 * 发送、丢弃、只应用建议都会让这位达人的「需要你处理」消失。
 * 采纳率：最近 30 条同类草稿里「原样发送或小改后发送」的比例。
 */
import { getCreator } from '../creators'
import { clearAttention, notifyMe, sendProductImages, type FlowContext } from '../flow'
import { enqueue, getTaskByKey, type OutboxTask } from '../outbox'
import { decidedDrafts, getRun, openDrafts, openShadows, releaseRefs, runsWithQueued, updateRun, type AiRun } from './store'
import { applySuggestions, markSuggestions } from './suggestions'
import { editRatio, SMALL_EDIT } from './text'
import { evidenceOf, runAfter, type ManualSend } from './triggers'
import type { AiTrigger } from './model'

export const FOLLOWUP_DRAFT_TTL_MS = 12 * 3_600_000
export const ADOPTION_SAMPLES = 30
export const ADOPTION_MIN = 0.8

export class DraftError extends Error {}

const mustDraft = (ctx: FlowContext, id: number): AiRun => {
  const r = getRun(ctx.db, id)
  if (!r || r.outcome !== 'draft') throw new DraftError('这条草稿已经处理过或作废了')
  return r
}

const reasonOf = (r: AiRun): string => (typeof r.parsed?.intent_note === 'string' ? r.parsed.intent_note : '')

/**
 * 发送草稿（text 是我最后确认的文字；和草稿不同就是「修改后发送」）。
 * selected：勾选的建议（null = 全部），等这条文字真的发出后才应用；没勾选的丢弃。
 */
export function sendDraft(ctx: FlowContext, id: number, text: string, selected: readonly string[] | null = null): { outcome: 'sent' | 'edited'; editRatio: number } {
  const r = mustDraft(ctx, id)
  const body = text.trim()
  if (!body) throw new DraftError('内容不能为空')
  const c = getCreator(ctx.db, r.creatorId)
  if (!c) throw new DraftError('达人不存在')
  if (c.blacklisted) throw new DraftError('达人在黑名单里，不能发送')
  const now = ctx.clock.now()
  // 跟进 / 再次联系用原来的任务编号（流程据此判断这一轮已处理）；其余（和编号被占用时）用「手动」编号
  const keep = (r.trigger === 'followup' || r.trigger === 'recontact') && r.taskKey && !getTaskByKey(ctx.db, r.taskKey)
  const key = keep ? r.taskKey! : `manual:ai:${r.id}`
  // approved：我确认过的，人工参与期间照常发；confirmedEnd：指令消息，我确认过要发给明确拒绝的达人
  const confirmedEnd = r.trigger === 'instruction' && r.info?.confirmedEnd === true
  enqueue(ctx.db, ctx.clock, { key, creatorId: c.id, phone: c.phone, scheduledAt: now, body, source: 'AI', meta: { aiRunId: r.id, approved: true, ...(confirmedEnd ? { confirmedEnd: true } : {}) } })
  const ratio = editRatio(r.draftText ?? '', body)
  const outcome = ratio === 0 ? 'sent' : 'edited'
  const suggestions = markSuggestions(r.suggestions, 'queued', '等这条消息发出后应用', selected)
  const actions = [...r.actions]
  const img = r.info?.productImage
  if (typeof img === 'number') {
    try {
      // 我在草稿上看过图片才点的发送：不用再确认一次，跟文字一起由软件发出
      sendProductImages(ctx, c.id, img, '草稿')
      actions.push(`产品图片素材 ${img} 已进发件箱`)
    } catch (e) {
      // 图片排不进去不影响文字，但要让我知道
      const why = `产品图片没有发：${e instanceof Error ? e.message : String(e)}`
      actions.push(why)
      notifyMe(ctx, { key: `ai-image:${r.id}`, creatorId: c.id, title: '草稿里的产品图片没有发', body: why })
    }
  }
  updateRun(ctx.db, ctx.clock, r.id, { outcome, finalText: body, editRatio: Math.round(ratio * 1000) / 1000, decidedAt: now, taskKey: key, suggestions, actions })
  clearAttention(ctx, c.id)
  ctx.onChange?.()
  return { outcome, editRatio: ratio }
}

/** 只应用建议，不回复：勾选的立即应用（应用前重新检查），没勾选的丢弃 */
export function applyDraftOnly(ctx: FlowContext, id: number, selected: readonly string[] | null = null): { actions: string[] } {
  const r = mustDraft(ctx, id)
  const res = applySuggestions(ctx, r.creatorId, r.suggestions, selected, reasonOf(r), evidenceOf(ctx.db, r.refs))
  updateRun(ctx.db, ctx.clock, r.id, { outcome: 'applied', decidedAt: ctx.clock.now(), suggestions: res.suggestions, actions: [...r.actions, ...res.actions] })
  clearAttention(ctx, r.creatorId)
  ctx.onChange?.()
  return { actions: res.actions }
}

/**
 * 影子档的建议（0.7.0）：助手栏显示成一键按钮，不自动应用。apply = true 应用这一条，false = 忽略这一条。
 * 只处理状态还是「影子」的建议；应用前按当前资料重新检查（阶段可能已经变了）。
 */
export function decideShadowSuggestion(ctx: FlowContext, runId: number, suggestionId: string, apply: boolean): { actions: string[] } {
  const r = getRun(ctx.db, runId)
  const s = r?.suggestions.find((x) => x.id === suggestionId)
  if (!r || r.tier !== 'shadow' || !s || s.status !== 'shadow') throw new DraftError('这条建议已经处理过或不存在')
  let actions: string[] = []
  let suggestions = r.suggestions.map((x) => (x.id === suggestionId ? { ...x, status: 'discarded' as const, note: '我忽略了' } : x))
  if (apply) {
    const res = applySuggestions(ctx, r.creatorId, [{ ...s, status: 'pending' }], null, reasonOf(r), evidenceOf(ctx.db, r.refs))
    suggestions = r.suggestions.map((x) => (x.id === suggestionId ? res.suggestions[0]! : x))
    actions = res.actions
  }
  updateRun(ctx.db, ctx.clock, r.id, { suggestions, actions: [...r.actions, ...actions] })
  ctx.onChange?.()
  return { actions }
}

/** 丢弃：不改任何资料 */
export function discardDraft(ctx: FlowContext, id: number): void {
  const r = mustDraft(ctx, id)
  updateRun(ctx.db, ctx.clock, r.id, { outcome: 'discarded', decidedAt: ctx.clock.now(), suggestions: markSuggestions(r.suggestions, 'discarded', '草稿已丢弃') })
  clearAttention(ctx, r.creatorId)
  ctx.onChange?.()
}

/** 发件箱发出了一条任务：是 AI 的消息（自动档或我确认过的草稿）就应用等着的建议 */
export function onTaskSent(ctx: FlowContext, task: OutboxTask): void {
  const runId = task.meta?.aiRunId
  if (typeof runId !== 'number') return
  const r = getRun(ctx.db, runId)
  if (!r || !r.suggestions.some((x) => x.status === 'queued')) return
  const res = applySuggestions(ctx, r.creatorId, r.suggestions, null, reasonOf(r), evidenceOf(ctx.db, r.refs))
  updateRun(ctx.db, ctx.clock, r.id, { suggestions: res.suggestions, actions: [...r.actions, ...res.actions] })
  ctx.onChange?.()
}

/**
 * 作废这位达人的草稿和影子内容（未应用的建议一起作废）；返回作废的草稿（阶段通知要并入下一次调用）。
 * sent：我手动发出的那条消息——只作废针对它之前的，针对对方之后新消息的草稿留着。
 */
export function voidDrafts(ctx: FlowContext, creatorId: number, reason: string, sent?: ManualSend): AiRun[] {
  const old = (r: AiRun): boolean => !sent || !runAfter(ctx.db, r, sent)
  const list = openDrafts(ctx.db, creatorId).filter(old)
  for (const r of openShadows(ctx.db, creatorId).filter(old)) {
    const suggestions = r.suggestions.map((x) => (x.status === 'shadow' ? { ...x, status: 'void' as const, note: reason } : x))
    updateRun(ctx.db, ctx.clock, r.id, { outcome: 'void', suggestions, actions: [...r.actions, reason] })
  }
  for (const r of list) {
    updateRun(ctx.db, ctx.clock, r.id, { outcome: 'void', decidedAt: ctx.clock.now(), error: reason, suggestions: markSuggestions(r.suggestions, 'void', reason) })
  }
  // 已经排队（自动档或我点了发送）、文字还没发出去的：这条会被发件箱取消，建议也作废
  for (const r of runsWithQueued(ctx.db, creatorId).filter(old)) {
    const t = r.taskKey ? getTaskByKey(ctx.db, r.taskKey) : null
    if (t && t.status === 'sent') continue
    voidQueued(ctx, r, `${reason}；消息没有发出，建议不应用`)
  }
  return list
}

function voidQueued(ctx: FlowContext, r: AiRun, why: string): void {
  updateRun(ctx.db, ctx.clock, r.id, { suggestions: markSuggestions(r.suggestions, 'void', why), actions: [...r.actions, why] })
}

/**
 * 核对等着「发出后应用」的建议：任务已发出（错过了发出通知）→ 应用；任务被取消或失败（对方又来消息、人工参与、
 * 关 AI、安全阀、过期等）→ 建议一律不应用，在 AI 记录里写明原因。返回处理的调用数。
 */
export function settleQueued(ctx: FlowContext): number {
  let n = 0
  for (const r of runsWithQueued(ctx.db)) {
    const t = r.taskKey ? getTaskByKey(ctx.db, r.taskKey) : null
    if (t && (t.status === 'pending' || t.status === 'sending')) continue
    n++
    if (t?.status === 'sent') onTaskSent(ctx, t)
    else voidQueued(ctx, r, `消息没有发出（${t ? `${t.status === 'failed' ? '发送失败' : '已取消'}${t.reason ? `：${t.reason}` : ''}` : '任务不存在'}），建议不应用`)
  }
  if (n) ctx.onChange?.()
  return n
}

/** 跟进 / 再次联系的草稿放了 12 小时还没处理：作废并通知我 */
export function expireDrafts(ctx: FlowContext): number {
  const now = ctx.clock.now()
  const old = openDrafts(ctx.db).filter((r) => (r.trigger === 'followup' || r.trigger === 'recontact') && now - r.createdAt > FOLLOWUP_DRAFT_TTL_MS)
  for (const r of old) {
    const why = '跟进草稿超过 12 小时没处理，已作废'
    updateRun(ctx.db, ctx.clock, r.id, { outcome: 'void', decidedAt: now, error: why, suggestions: markSuggestions(r.suggestions, 'void', why) })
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
