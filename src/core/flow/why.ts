/**
 * 「为什么」面板、「待处理」两个列表、历史达人纳入自动流程。
 */
import { getCreator, listCreators, updateCreators, type Creator } from '../creators'
import { listConversations } from '../messages'
import { changed, mustGetCreator, type FlowContext } from './context'
import { planFor, type Plan } from './plan'
import { TRIGGER_LABELS, ACTION_LABELS } from './rules'
import { GATE_STAGES, isGate } from './stages'
import { addLog, listLog, type FlowLogEntry } from './store'

export interface WhyView {
  creatorId: number
  stage: string
  stayMs: number
  /** 资料清单还缺什么 */
  missing: string[]
  intent: { value: string | null; source: string | null; reason: string | null; updatedAt: number | null; products: string | null; recontactOn: string | null }
  next: { label: string; at: number; queued: boolean; rule: string } | null
  /** 不会自动发送的原因 */
  blockers: string[]
  note: string | null
  takeoverUntil: number | null
  recent: FlowLogEntry[]
}

export function missingItems(c: Creator): string[] {
  const out: string[] = []
  if (!c.amazonUrl) out.push('亚马逊主页链接')
  if (!c.tkAccount) out.push('TK 账号')
  if (!c.policy) out.push('合作政策')
  if (!c.videoReceivedAt) out.push('验证视频（未收到）')
  else if (c.videoReview !== '通过') out.push(c.videoReview === '打回' ? '验证视频（被打回）' : '验证视频（待审核）')
  if (!c.formConfirmed) out.push('填表（未确认）')
  return out
}

function describePlan(plan: Plan): WhyView['next'] {
  const n = plan.next
  if (!n) return null
  const r = n.rule
  const wait = r.waitMinutes >= 60 ? `${Math.round((r.waitMinutes / 60) * 10) / 10} 小时` : `${r.waitMinutes} 分钟`
  return {
    label: n.label,
    at: n.at,
    queued: n.queued,
    rule: `${r.coopType ?? '全部类型'} / ${r.stage} / ${TRIGGER_LABELS[r.trigger]} ${wait} / 第 ${r.round} 次 / ${ACTION_LABELS[r.action]}`
  }
}

export function explain(ctx: FlowContext, id: number): WhyView {
  const c = mustGetCreator(ctx, id)
  const now = ctx.clock.now()
  const plan = planFor(ctx, c, now)
  return {
    creatorId: c.id,
    stage: c.stage,
    stayMs: Math.max(0, now - Math.max(c.stageUpdatedAt ?? c.createdAt, c.enrolledAt ?? 0)),
    missing: missingItems(c),
    intent: {
      value: c.intent,
      source: c.intentSource,
      reason: c.intentReason,
      updatedAt: c.intentUpdatedAt,
      products: c.intentProducts,
      recontactOn: c.recontactOn
    },
    next: describePlan(plan),
    blockers: plan.blockers,
    note: plan.note,
    takeoverUntil: c.takeoverUntil !== null && c.takeoverUntil > now ? c.takeoverUntil : null,
    recent: listLog(ctx.db, c.id, 10)
  }
}

export interface PendingReply {
  creatorId: number
  phone: string
  name: string | null
  stage: string
  lastAt: number
  lastBody: string
  scammer: boolean
}

export interface PendingReview {
  creatorId: number
  phone: string
  name: string | null
  stage: string
  waitingMs: number
}

/** 「达人有新回复」：最后一条消息是对方发的（我还没回），按回复时间排，新的在前 */
export function pendingReplies(ctx: FlowContext): PendingReply[] {
  const byPhone = new Map(listCreators(ctx.db).map((c) => [c.phone, c]))
  const out: PendingReply[] = []
  for (const conv of listConversations(ctx.db)) {
    if (conv.lastDirection !== 'in') continue
    // 号码待解析的记录用 LID 对话标识当号码，和对话的 key 一致；明确拒绝、骗子的回复也照常列出
    const c = byPhone.get(conv.key)
    if (!c) continue
    out.push({ creatorId: c.id, phone: c.phone, name: c.name, stage: c.stage, lastAt: conv.lastAt, lastBody: conv.lastBody, scammer: c.scammer })
  }
  return out.sort((a, b) => b.lastAt - a.lastAt)
}

/** 「等你审核」：待定政策、待审核视频、待确认填表，按等待时长排，久的在前 */
export function pendingReviews(ctx: FlowContext): PendingReview[] {
  const now = ctx.clock.now()
  return listCreators(ctx.db, { stages: [...GATE_STAGES], blacklisted: false })
    .filter((c) => !c.fromHistory && isGate(c.stage))
    .map((c) => ({ creatorId: c.id, phone: c.phone, name: c.name, stage: c.stage, waitingMs: now - (c.stageUpdatedAt ?? c.createdAt) }))
    .sort((a, b) => b.waitingMs - a.waitingMs)
}

export interface EnrollPreviewRow {
  creatorId: number
  phone: string
  name: string | null
  stage: string
  next: string | null
  at: number | null
  note: string | null
}

/** 历史达人纳入预览：假设现在纳入，每人下一步和大概时间（计时从纳入时刻算起） */
export function previewEnroll(ctx: FlowContext, ids: number[]): EnrollPreviewRow[] {
  const now = ctx.clock.now()
  return ids
    .map((id) => getCreator(ctx.db, id))
    .filter((c): c is Creator => c !== null && c.fromHistory)
    .map((c) => {
      const plan = planFor(ctx, { ...c, fromHistory: false, enrolledAt: now }, now)
      return {
        creatorId: c.id,
        phone: c.phone,
        name: c.name,
        stage: c.stage,
        next: plan.next?.label ?? null,
        at: plan.next?.at ?? null,
        note: [...plan.blockers, plan.note].filter(Boolean).join('；') || null
      }
    })
}

/** 确认纳入：去掉历史标记，计时从现在算起 */
export function enroll(ctx: FlowContext, ids: number[]): number {
  const now = ctx.clock.now()
  let n = 0
  ctx.db.transaction(() => {
    for (const id of ids) {
      const c = getCreator(ctx.db, id)
      if (!c?.fromHistory) continue
      updateCreators(ctx.db, ctx.clock, [id], { fromHistory: false, enrolledAt: now })
      addLog(ctx.db, ctx.clock, { creatorId: id, kind: 'enroll', from: '历史数据', to: '自动流程', reason: '纳入自动流程，计时从现在算起', auto: false })
      n++
    }
  })()
  changed(ctx)
  return n
}
