/**
 * 引擎：三种时机重新计算「下一步」——有新消息、阶段或意向变化、每 10 分钟的定时检查（tick）。
 * 发消息只往发件箱加任务；任务编号固定，重复计算不会产生重复任务。
 */
import { getCreator, getCreatorByPhone, listCreators, type Creator } from '../creators'
import { enqueue, getOutboxSettings, type OutboxTask } from '../outbox'
import { TAG_LABELS } from '../templates'
import { alert, availableTemplate, changed, renderFor, who, type FlowContext } from './context'
import { checkTakeover, creatorKey, handleIncoming, type IncomingMessage } from './inbound'
import { resolvePendingPhone } from './resolve'
import { planFor, type NextStep } from './plan'
import { ensureDefaultRules } from './rules'
import { isEndStage } from './stages'
import { addLog } from './store'
import { changeStage } from './transitions'

export const FLOW_TICK_MS = 10 * 60_000
/** 自己发出的消息入库后等这么久再判断是不是手动发的（发件箱的发送结果可能晚一点到） */
export const TAKEOVER_CHECK_DELAY_MS = 20_000

export interface TickSummary {
  checked: number
  queued: number
  reminded: number
  /** 到时间但没有可用话术 */
  noTemplate: number
  /** 交给 AI 写的 */
  ai: number
}

function execute(ctx: FlowContext, c: Creator, step: NextStep, summary: TickSummary): void {
  const r = step.rule
  if (r.action === 'remind_me') {
    const kind = r.trigger === 'review_due' ? 'review' : 'stay'
    if (alert(ctx, { key: step.key, creatorId: c.id, kind, title: `${who(c)}：${step.label}`, body: '只提醒你，不会给达人发消息。' })) summary.reminded++
    return
  }
  if (ctx.ai) {
    const kind = r.trigger === 'recontact_due' ? 'recontact' : 'followup'
    if (ctx.ai.scheduled(c, { key: step.key, kind, round: r.round, label: step.label, missing: step.missing ?? null })) {
      summary.ai++
      return
    }
  }
  const purpose = step.purpose ?? r.purpose
  const t = purpose ? availableTemplate(ctx, c, purpose, r.round, ctx.random) : null
  if (!t) {
    summary.noTemplate++
    alert(ctx, {
      key: `notpl:${step.key}`,
      creatorId: c.id,
      kind: 'no_template',
      title: `没有可用的「${purpose ? TAG_LABELS[purpose] : '索取资料 / 索取验证视频 / 发送填表链接'}」话术`,
      body: `${who(c)} 到了「${step.label}」的时间，但没有可用话术（可能都发给过 TA 了），没有发送。`
    })
    return
  }
  const task = enqueue(ctx.db, ctx.clock, {
    key: step.key,
    creatorId: c.id,
    phone: c.phone,
    scheduledAt: ctx.clock.now(),
    body: renderFor(ctx, c, t),
    images: t.images,
    templateId: t.id,
    source: step.label.slice(0, 40),
    mode: getOutboxSettings(ctx.db).defaultMode,
    meta: step.missing ? { missing: step.missing } : null
  })
  if (task) summary.queued++
}

/** 重新计算一位达人；到时间的步骤立即执行（加发件箱任务或提醒我）。 */
export function evaluateCreator(ctx: FlowContext, c: Creator, summary: TickSummary = { checked: 0, queued: 0, reminded: 0, noTemplate: 0, ai: 0 }): TickSummary {
  summary.checked++
  const now = ctx.clock.now()
  for (const { next: step, blockers } of planFor(ctx, c, now).steps) {
    if (step.queued || step.at > now) continue
    const onlyNoTemplate = blockers.length > 0 && blockers.every((b) => b.startsWith('没有可用'))
    if (step.rule.action === 'send' && blockers.length > 0 && !onlyNoTemplate) continue
    execute(ctx, c, step, summary)
  }
  return summary
}

/** 定时检查所有达人 */
export function tick(ctx: FlowContext): TickSummary {
  const summary: TickSummary = { checked: 0, queued: 0, reminded: 0, noTemplate: 0, ai: 0 }
  for (const c of listCreators(ctx.db)) {
    if (c.fromHistory || c.blacklisted || isEndStage(c.stage)) continue
    evaluateCreator(ctx, c, summary)
  }
  if (summary.queued + summary.reminded + summary.noTemplate + summary.ai > 0) changed(ctx)
  return summary
}

/** 发件箱发出一条任务之后 */
export function handleSent(ctx: FlowContext, task: OutboxTask): void {
  if (task.creatorId === null) return
  const c = getCreator(ctx.db, task.creatorId)
  if (!c) return
  if (task.key.startsWith('open:') && c.stage === '已建联') {
    addLog(ctx.db, ctx.clock, { creatorId: c.id, kind: 'stage', from: '未联系', to: '已建联', reason: '开场白已发出', auto: true })
  } else if (task.key.startsWith('recontact:') && c.stage === '暂不感兴趣') {
    changeStage(ctx, c, '已建联', { reason: '「再次联系」已发出，按已建联的规则继续', auto: true, patch: { intent: null } })
  }
}

export interface FlowEngine {
  /** 新消息入库后（messages 的 onStored） */
  onStored(msg: IncomingMessage, capturedBy: 'live' | 'catchup' | 'send'): void
  /** 发件箱发出任务后（outbox 的 onSent） */
  onSent(task: OutboxTask): void
  /** 一个 LID 对话换算出了手机号（messages 的 onPhoneResolved）：合并「号码待解析」的记录 */
  onPhoneResolved(chatId: string, phone: string): void
  tick(): TickSummary
  /** 停止还没执行的延迟检查 */
  dispose(): void
}

export interface FlowEngineOptions extends FlowContext {
  /** 延迟执行（默认 setTimeout）；测试可以传同步执行的版本 */
  schedule?: (fn: () => void, ms: number) => () => void
}

export function createFlowEngine(opts: FlowEngineOptions): FlowEngine {
  const ctx: FlowContext = opts
  ensureDefaultRules(ctx.db, ctx.clock)
  const timers = new Set<() => void>()
  const schedule =
    opts.schedule ??
    ((fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms)
      return () => clearTimeout(t)
    })
  return {
    onStored(msg, capturedBy) {
      if (msg.direction === 'in') {
        handleIncoming(ctx, msg, capturedBy)
        const key = creatorKey(msg)
        const c = key === null ? null : getCreatorByPhone(ctx.db, key)
        if (c && !c.fromHistory && !c.blacklisted) evaluateCreator(ctx, c)
        return
      }
      if (capturedBy !== 'live') return
      let cancel: () => void = () => undefined
      cancel = schedule(() => {
        timers.delete(cancel)
        if (checkTakeover(ctx, msg.id)) changed(ctx)
      }, TAKEOVER_CHECK_DELAY_MS)
      timers.add(cancel)
    },
    onSent(task) {
      handleSent(ctx, task)
    },
    onPhoneResolved(chatId, phone) {
      const c = resolvePendingPhone(ctx, chatId, phone)
      if (c && !c.fromHistory && !c.blacklisted) evaluateCreator(ctx, c)
    },
    tick: () => tick(ctx),
    dispose() {
      for (const t of timers) t()
      timers.clear()
    }
  }
}

