/**
 * 计算一位达人的「下一步」（不产生任何副作用；引擎、「为什么」面板、历史达人纳入预览共用）。
 *
 * 同一阶段、同一触发条件的规则按「第几次」排成一串：
 * - 已经做过的一次：本次进入阶段之后，编号前缀对得上、已发出（或已提醒）的任务；
 * - 待发 / 发送中：等发件箱；已取消 / 失败（同一编号）：跳过这一次；
 * - 下一次的计划时间 = 起算时刻 + 等待时间。起算时刻：第 1 次从进入阶段（或纳入流程）算，之后从上一次发出时算；
 *   人工接管结束、以及「阶段停留」里达人的最后一条回复都会让计时重新开始（编号随之变化，所以不会和旧任务冲突）。
 * 编号：follow:达人:轮次:起算、remind:达人:阶段:次数:起算、notify:达人:阶段:次数:起算（只提醒我）、recontact:达人:日期。
 */
import type { Creator } from '../creators'
import { lastIncomingAt } from '../messages'
import { tasksByKeyPrefix } from '../outbox'
import { isStopped } from '../safety'
import { purposeName } from '../templates'
import { availableTemplate, type FlowContext } from './context'
import { rulesFor, type FlowRule, type Trigger } from './rules'
import { isEndStage, isGate, isManualStage, localDateStart, stamp } from './stages'
import { alertsByPrefix } from './store'

export interface NextStep {
  rule: FlowRule
  key: string
  at: number
  /** 说明，如「第 2 轮跟进」「提醒我：待定政策停留太久」 */
  label: string
  /** 已在发件箱里等待发送 */
  queued: boolean
}

export interface Plan {
  next: NextStep | null
  /** 不会自动发送的原因（为空 = 到时间就会执行） */
  blockers: string[]
  /** 没有下一步时的说明 */
  note: string | null
}

const fmtUntil = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function stepLabel(r: FlowRule, stage: string): string {
  if (r.action === 'remind_me') return `提醒我：「${stage}」停留超过 ${Math.round(r.waitMinutes / 60)} 小时`
  const name = r.purpose ? purposeName(r.purpose, r.round) : '话术'
  return r.purpose === 'followup' ? name : `${name}（第 ${r.round} 次）`
}

function keyPrefix(r: FlowRule, c: Creator): string {
  if (r.trigger === 'no_reply') return `follow:${c.id}:${r.round}:`
  if (r.trigger === 'recontact_due') return `recontact:${c.id}:${c.recontactOn ?? ''}${r.round > 1 ? `:${r.round}` : ''}`
  return `${r.action === 'send' ? 'remind' : 'notify'}:${c.id}:${c.stage}:${r.round}:`
}

/** 本次进入阶段的时刻（纳入流程的时刻更晚时取纳入时刻） */
export const visitStart = (c: Creator): number => Math.max(c.stageUpdatedAt ?? c.createdAt, c.enrolledAt ?? 0)

type ChainResult = { next: NextStep; blockers: string[] } | { note: string }

function chain(ctx: FlowContext, c: Creator, trigger: Trigger, rules: FlowRule[], now: number): ChainResult {
  const start = visitStart(c)
  const takeoverEnd = c.takeoverUntil !== null && c.takeoverUntil <= now ? c.takeoverUntil : 0
  let prevDone: number | null = null
  for (const r of rules) {
    const prefix = keyPrefix(r, c)
    const exact = trigger === 'recontact_due'
    if (r.action === 'send') {
      const tasks = tasksByKeyPrefix(ctx.db, prefix).filter((t) => (exact ? t.key === prefix : t.createdAt >= start))
      const sent = tasks.find((t) => t.status === 'sent')
      if (sent) {
        prevDone = sent.sentAt ?? sent.updatedAt
        continue
      }
      const queued = tasks.find((t) => t.status === 'pending' || t.status === 'sending')
      if (queued) return { next: { rule: r, key: queued.key, at: queued.scheduledAt, label: stepLabel(r, c.stage), queued: true }, blockers: [] }
    } else {
      const done = alertsByPrefix(ctx.db, prefix).find((a) => a.createdAt >= start)
      if (done) {
        prevDone = done.createdAt
        continue
      }
    }
    let base: number
    if (trigger === 'recontact_due') {
      const day = c.recontactOn ? localDateStart(c.recontactOn) : null
      if (day === null) return { note: '没有填再联系日期' }
      base = prevDone ?? day
    } else base = prevDone ?? start
    base = Math.max(base, takeoverEnd)
    if (r.action === 'send' && trigger === 'stay') base = Math.max(base, lastIncomingAt(ctx.db, c.phone) ?? 0)
    const key = exact ? prefix : `${prefix}${stamp(base)}`
    if (r.action === 'send') {
      const same = tasksByKeyPrefix(ctx.db, key).find((t) => t.key === key)
      if (same && (same.status === 'cancelled' || same.status === 'failed')) {
        prevDone = same.updatedAt
        continue
      }
    }
    const next: NextStep = { rule: r, key, at: base + r.waitMinutes * 60_000, label: stepLabel(r, c.stage), queued: false }
    const blockers: string[] = []
    if (r.action === 'send') {
      if (c.takeoverUntil !== null && c.takeoverUntil > now) blockers.push(`人工接管中（到 ${fmtUntil(c.takeoverUntil)}）`)
      if (isStopped(ctx.db)) blockers.push('安全阀急停中')
      if (c.phonePending) blockers.push('号码待解析：换算出手机号后才能发送')
      if (r.purpose && !availableTemplate(ctx, c, r.purpose, r.round)) blockers.push(`没有可用的「${purposeName(r.purpose, r.round)}」话术`)
    }
    return { next, blockers }
  }
  return { note: '轮次用完：本阶段的规则都执行过了' }
}

export function planFor(ctx: FlowContext, c: Creator, now = ctx.clock.now()): Plan {
  const none = (note: string, blockers: string[] = []): Plan => ({ next: null, blockers, note })
  if (c.scammer) return none('已标记为骗子', ['已标记为骗子'])
  if (c.blacklisted) return none('在黑名单里', ['黑名单'])
  if (c.fromHistory) return none('来自历史数据，还没纳入自动流程', ['历史数据'])
  if (isEndStage(c.stage)) return none('流程已结束')
  if (c.stage === '未联系') return none('还没发开场白（在「达人」页发送）')
  const rules = rulesFor(ctx.db, c.stage, c.coopType)
  const gateNote = isGate(c.stage) ? '等我审核（关口不会自动越过，也不会给达人发下一步话术）' : null
  const manualNote = isManualStage(c.stage) ? '人工讲解阶段：程序不给达人发消息' : null
  if (rules.length === 0) return none(gateNote ?? manualNote ?? '这个阶段没有启用的规则')
  const byTrigger = new Map<Trigger, FlowRule[]>()
  for (const r of rules) byTrigger.set(r.trigger, [...(byTrigger.get(r.trigger) ?? []), r])
  const results = [...byTrigger].map(([trigger, list]) => chain(ctx, c, trigger, list, now))
  const steps = results.filter((r): r is { next: NextStep; blockers: string[] } => 'next' in r).sort((a, b) => a.next.at - b.next.at)
  const first = steps[0]
  const extra = [gateNote, manualNote].filter((x): x is string => x !== null)
  if (!first) return none([...extra, ...results.map((r) => ('note' in r ? r.note : ''))].join('；'))
  return { next: first.next, blockers: first.blockers, note: extra[0] ?? null }
}
