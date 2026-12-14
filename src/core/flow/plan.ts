/**
 * 计算一位达人的「下一步」（不产生任何副作用；引擎、「为什么」面板、历史达人纳入预览共用）。
 *
 * 同一阶段、同一触发条件的规则按「第几次」排成一串：
 * - 已经做过的一次：本次进入阶段之后，编号前缀对得上、已发出（或已提醒）的任务；
 * - 待发 / 发送中：等发件箱；已取消 / 失败（同一编号）：跳过这一次；
 * - 下一次的计划时间 = 起算时刻 + 等待时间。起算时刻：第 1 次从进入阶段（或纳入流程）算，之后从上一次发出时算；
 *   人工接管结束、以及「阶段停留」里达人的最后一条回复都会让计时重新开始（编号随之变化，所以不会和旧任务冲突）。
 * 编号：follow:达人:轮次:起算、remind:达人:阶段:次数:起算、notify:达人:阶段:次数:起算（只提醒我）、recontact:达人:日期、
 * notify:达人:review:清单项:次数:起算（清单项待审核，起算 = 这一项变成待审核的时刻）。
 * 合作准备中的停留提醒只在清单有缺项（未收到 / 未填）时给达人发；规则没指定话术时按缺项选话术。
 */
import type { Creator } from '../creators'
import { lastIncomingAt } from '../messages'
import { tasksByKeyPrefix } from '../outbox'
import { isStopped } from '../safety'
import { purposeName, type ExampleTag } from '../templates'
import { availableTemplate, type FlowContext } from './context'
import { rulesFor, type FlowRule, type Trigger } from './rules'
import { isAwaitingReview, ITEM_LABELS, itemState, missingFromCreator, RECEIVED_ITEMS, type ReceivedItem } from './checklist'
import { isEndStage, isManualStage, localDateStart, PREP_STAGE, stamp } from './stages'
import { alertsByPrefix } from './store'

export interface NextStep {
  rule: FlowRule
  key: string
  at: number
  /** 说明，如「第 2 轮跟进」「提醒我：验证视频待审核超过 12 小时」 */
  label: string
  /** 已在发件箱里等待发送 */
  queued: boolean
  /** 合作准备中的停留提醒：还缺哪几项（任务里记下，留给 M4 传给 AI） */
  missing?: ReceivedItem[]
  /** 实际要用的话术用途（规则没指定时按缺项选出） */
  purpose?: ExampleTag
}

export interface PlanStep {
  next: NextStep
  blockers: string[]
}

export interface Plan {
  /** 所有触发条件各自的下一步（引擎逐个执行到时间、没被拦住的） */
  steps: PlanStep[]
  /** 最早的一步（「为什么」面板显示） */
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

const hours = (m: number): string => `${Math.round((m / 60) * 10) / 10} 小时`

export function stepLabel(r: FlowRule, stage: string, item?: ReceivedItem): string {
  if (r.trigger === 'review_due' && item) return `提醒我：${ITEM_LABELS[item]}待审核超过 ${hours(r.waitMinutes)}`
  if (r.action === 'remind_me') return `提醒我：「${stage}」停留超过 ${hours(r.waitMinutes)}`
  if (!r.purpose) return `合作准备提醒（第 ${r.round} 次，按缺项选话术）`
  const name = purposeName(r.purpose, r.round)
  return r.purpose === 'followup' ? name : `${name}（第 ${r.round} 次）`
}

function keyPrefix(r: FlowRule, c: Creator, item?: ReceivedItem): string {
  if (r.trigger === 'review_due') return `notify:${c.id}:review:${item}:${r.round}:`
  if (r.trigger === 'no_reply') return `follow:${c.id}:${r.round}:`
  if (r.trigger === 'recontact_due') return `recontact:${c.id}:${c.recontactOn ?? ''}${r.round > 1 ? `:${r.round}` : ''}`
  return `${r.action === 'send' ? 'remind' : 'notify'}:${c.id}:${c.stage}:${r.round}:`
}

/** 本次进入阶段的时刻（纳入流程的时刻更晚时取纳入时刻） */
export const visitStart = (c: Creator): number => Math.max(c.stageUpdatedAt ?? c.createdAt, c.enrolledAt ?? 0)

type ChainResult = { next: NextStep; blockers: string[] } | { note: string }

/** 缺项 → 话术用途（按清单顺序，挑第一个有可用话术的） */
const ITEM_PURPOSE: Record<ReceivedItem, ExampleTag> = { profile: 'ask_info', video: 'ask_video', form: 'form_link' }
function prepPurpose(ctx: FlowContext, c: Creator, missing: ReceivedItem[]): ExampleTag | null {
  for (const i of missing) if (availableTemplate(ctx, c, ITEM_PURPOSE[i])) return ITEM_PURPOSE[i]
  return null
}

function chain(ctx: FlowContext, c: Creator, trigger: Trigger, rules: FlowRule[], now: number, item?: ReceivedItem): ChainResult {
  const start = item ? Math.max(itemState(c, item).at ?? visitStart(c), visitStart(c)) : visitStart(c)
  const takeoverEnd = c.takeoverUntil !== null && c.takeoverUntil <= now ? c.takeoverUntil : 0
  let prevDone: number | null = null
  for (const r of rules) {
    const prefix = keyPrefix(r, c, item)
    const exact = trigger === 'recontact_due'
    if (r.action === 'send') {
      const tasks = tasksByKeyPrefix(ctx.db, prefix).filter((t) => (exact ? t.key === prefix : t.createdAt >= start))
      const sent = tasks.find((t) => t.status === 'sent')
      if (sent) {
        prevDone = sent.sentAt ?? sent.updatedAt
        continue
      }
      const queued = tasks.find((t) => t.status === 'pending' || t.status === 'sending')
      if (queued) return { next: { rule: r, key: queued.key, at: queued.scheduledAt, label: stepLabel(r, c.stage, item), queued: true }, blockers: [] }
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
    if (r.action === 'send' && ctx.ai) {
      // AI 接手的这一轮：等 AI / 等我处理草稿 = 等待中；草稿丢弃、作废、调用失败 = 跳过这一轮
      const st = ctx.ai.stepState(key)
      if (st?.state === 'closed') {
        prevDone = st.at
        continue
      }
      if (st?.state === 'pending') return { next: { rule: r, key, at: base + r.waitMinutes * 60_000, label: stepLabel(r, c.stage, item), queued: true }, blockers: [] }
    }
    const next: NextStep = { rule: r, key, at: base + r.waitMinutes * 60_000, label: stepLabel(r, c.stage, item), queued: false }
    const blockers: string[] = []
    if (r.action === 'send') {
      if (c.takeoverUntil !== null && c.takeoverUntil > now) blockers.push(`人工接管中（到 ${fmtUntil(c.takeoverUntil)}）`)
      if (isStopped(ctx.db)) blockers.push('安全阀急停中')
      if (c.phonePending) blockers.push('号码待解析：换算出手机号后才能发送')
      if (c.stage === PREP_STAGE) {
        next.missing = missingFromCreator(c)
        if (next.missing.length === 0) blockers.push('清单没有缺项：不给达人发提醒')
      }
      const purpose = r.purpose ?? (next.missing?.length ? prepPurpose(ctx, c, next.missing) : null)
      if (purpose) next.purpose = purpose
      if (r.purpose && !availableTemplate(ctx, c, r.purpose, r.round)) blockers.push(`没有可用的「${purposeName(r.purpose, r.round)}」话术`)
      else if (!r.purpose && next.missing?.length && !purpose) blockers.push('没有可用的「索取资料 / 索取验证视频 / 发送填表链接」话术')
    }
    return { next, blockers }
  }
  return { note: '轮次用完：本阶段的规则都执行过了' }
}

export function planFor(ctx: FlowContext, c: Creator, now = ctx.clock.now()): Plan {
  const none = (note: string, blockers: string[] = []): Plan => ({ steps: [], next: null, blockers, note })
  if (c.scammer) return none('已标记为骗子', ['已标记为骗子'])
  if (c.blacklisted) return none('在黑名单里', ['黑名单'])
  if (c.fromHistory) return none('来自历史数据，还没纳入自动流程', ['历史数据'])
  if (isEndStage(c.stage)) return none('流程已结束')
  if (c.stage === '未联系') return none('还没发开场白（在「达人」页发送）')
  const rules = rulesFor(ctx.db, c.stage, c.coopType)
  const gateNote = c.stage === PREP_STAGE ? '合作准备中：清单项的通过 / 打回 / 跳过和进入产品讲解都由我操作，软件不会自动进入产品讲解' : null
  const manualNote = isManualStage(c.stage) ? '人工讲解阶段：程序不给达人发消息' : null
  if (rules.length === 0) return none(gateNote ?? manualNote ?? '这个阶段没有启用的规则')
  const byTrigger = new Map<Trigger, FlowRule[]>()
  for (const r of rules) byTrigger.set(r.trigger, [...(byTrigger.get(r.trigger) ?? []), r])
  const results: ChainResult[] = []
  for (const [trigger, list] of byTrigger) {
    if (trigger !== 'review_due') results.push(chain(ctx, c, trigger, list, now))
    else for (const i of RECEIVED_ITEMS) if (isAwaitingReview(itemState(c, i))) results.push(chain(ctx, c, trigger, list, now, i))
  }
  const steps = results.filter((r): r is PlanStep => 'next' in r).sort((a, b) => a.next.at - b.next.at)
  const first = steps.find((s) => s.blockers.length === 0) ?? steps[0]
  const extra = [gateNote, manualNote].filter((x): x is string => x !== null)
  if (!first) return { ...none([...extra, ...results.map((r) => ('note' in r ? r.note : ''))].filter(Boolean).join('；')), steps }
  return { steps, next: first.next, blockers: first.blockers, note: extra[0] ?? null }
}
