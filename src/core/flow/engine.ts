/**
 * 引擎：三种时机重新计算「下一步」——有新消息、阶段变化、每 10 分钟的定时检查（tick）。
 * 给达人的消息一律交给 AI 写（经 AiHooks）；AI 没有接手（关闭、影子档、不在可处理的阶段）时只通知我，软件不发范例。
 * 任务编号固定，重复计算不会产生重复任务或重复通知。
 */
import type { EventBus } from '../events'
import { getCreator, getCreatorByPhone, listCreators, type Creator } from '../creators'
import type { OutboxTask } from '../outbox'
import type { StoredMessage } from '../messages'
import { ITEM_LABELS } from './checklist'
import { alert, changed, who, type FlowContext } from './context'
import { checkTakeover, claimOwnSend, creatorKey, handleIncoming, type IncomingMessage } from './inbound'
import { resolvePendingPhone } from './resolve'
import { planFor, todoKey, type NextStep } from './plan'
import { ensureDefaultRules } from './rules'
import { isEndStage } from './stages'
import { addLog } from './store'
import { handleSendNotRegistered } from './registration'
import { settleOnChange } from './stale'
import { outgoingSeen } from './todo'
import { changeStage } from './transitions'
import { STAGE } from '../stages'

export const FLOW_TICK_MS = 10 * 60_000
/** 自己发出的消息入库后等这么久再判断是不是手动发的（发件箱的发送结果可能晚一点到） */
export const TAKEOVER_CHECK_DELAY_MS = 20_000

export interface TickSummary {
  checked: number
  reminded: number
  /** AI 没有接手，只通知了我 */
  toldMe: number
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
  const kind = r.trigger === 'recontact_due' ? 'recontact' : 'followup'
  if (ctx.ai?.scheduled(c, { key: step.key, kind, round: r.round, label: step.label, missing: step.missing ?? null })) {
    summary.ai++
    return
  }
  // AI 没有接手：只通知我，由我决定怎么回（点通知打开对话）
  if (
    alert(ctx, {
      key: todoKey(step.key),
      creatorId: c.id,
      kind: 'todo',
      title: `该${kind === 'recontact' ? '再次联系' : r.trigger === 'stay' ? '提醒' : '跟进'} ${who(c)} 了`,
      body: [
        `到了「${step.label}」的时间。AI 没有接手（关闭、影子档、调用失败或被拦下），软件不会自动发消息，点开对话自己决定怎么回。`,
        step.missing?.length ? `达人还缺：${step.missing.map((i) => ITEM_LABELS[i]).join('、')}` : ''
      ]
        .filter(Boolean)
        .join('\n')
    })
  )
    summary.toldMe++
}

/** 重新计算一位达人；到时间的步骤立即执行（加发件箱任务或提醒我）。 */
export function evaluateCreator(ctx: FlowContext, c: Creator, summary: TickSummary = { checked: 0, reminded: 0, toldMe: 0, ai: 0 }): TickSummary {
  summary.checked++
  const now = ctx.clock.now()
  for (const { next: step, blockers } of planFor(ctx, c, now).steps) {
    if (step.queued || step.at > now) continue
    if (step.rule.action === 'send' && blockers.length > 0) continue
    execute(ctx, c, step, summary)
  }
  return summary
}

/** 定时检查所有达人 */
export function tick(ctx: FlowContext): TickSummary {
  const summary: TickSummary = { checked: 0, reminded: 0, toldMe: 0, ai: 0 }
  for (const c of listCreators(ctx.db)) {
    if (c.fromHistory || c.blacklisted || isEndStage(c.stage)) continue
    evaluateCreator(ctx, c, summary)
  }
  if (summary.reminded + summary.toldMe + summary.ai > 0) changed(ctx)
  return summary
}

/** 发件箱发出一条任务之后 */
export function handleSent(ctx: FlowContext, task: OutboxTask): void {
  if (task.creatorId === null) return
  const c = getCreator(ctx.db, task.creatorId)
  if (!c) return
  if (task.key.startsWith('open:') && c.stage === STAGE.connected) {
    addLog(ctx.db, ctx.clock, { creatorId: c.id, kind: 'stage', from: STAGE.uncontacted, to: STAGE.connected, reason: '开场白已发出', auto: true })
  } else if (task.key.startsWith('recontact:') && c.stage === STAGE.notNow) {
    changeStage(ctx, c, STAGE.connected, { reason: '「再次联系」已发出，按已建联的规则继续', auto: true })
  }
}

export interface FlowEngine {
  /** 新消息入库后（messages 的 onStored） */
  onStored(msg: IncomingMessage, capturedBy: 'live' | 'catchup' | 'send'): void
  /** 对方编辑了一条消息（messages 的 onEdited）：和来了一条消息一样处理（取消没发的跟进、重新计算） */
  onEdited(msg: StoredMessage, capturedBy: 'live' | 'catchup' | 'send'): void
  /** 发件箱发出任务后（outbox 的 onSent） */
  onSent(task: OutboxTask): void
  /** 发件箱因为号码未注册发送失败后（outbox 的 onNotRegistered）：改成「未注册 WhatsApp」，像缺了 +1 的先请我检查 */
  onNotRegistered(task: OutboxTask): void
  /** 一个 LID 对话换算出了手机号（messages 的 onPhoneResolved）：合并「号码待解析」的记录 */
  onPhoneResolved(chatId: string, phone: string): void
  /** 达人的资料、清单或阶段变了（creators 的 creator.changed）：作废对应的「等我确认的建议」 */
  onCreatorChanged(before: Creator, after: Creator): void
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
  const engine: FlowEngine = {
    onStored(msg, capturedBy) {
      if (msg.direction === 'in') {
        handleIncoming(ctx, msg, capturedBy)
        const key = creatorKey(msg)
        const c = key === null ? null : getCreatorByPhone(ctx.db, key)
        if (c && !c.fromHistory && !c.blacklisted) evaluateCreator(ctx, c)
        return
      }
      const key = creatorKey(msg)
      const c = key === null ? null : getCreatorByPhone(ctx.db, key)
      // 发件箱自己发的（包括发送失败、本地留下的那条图片）：不算手动发送，不进入人工参与
      if (c && capturedBy === 'live' && claimOwnSend(ctx, c.phone, msg)) return
      // 我发出了一条消息（手动或软件发）：这位达人的「需要你处理」马上消失
      if (c && capturedBy !== 'catchup') outgoingSeen(ctx, c.id)
      if (capturedBy !== 'live') return
      let cancel: () => void = () => undefined
      cancel = schedule(() => {
        timers.delete(cancel)
        if (checkTakeover(ctx, msg.id)) changed(ctx)
      }, TAKEOVER_CHECK_DELAY_MS)
      timers.add(cancel)
    },
    onEdited(m, capturedBy) {
      if (m.direction !== 'in') return
      engine.onStored({ id: m.waId, chatId: m.chatId, phone: m.phone, direction: 'in', at: m.sentAt, type: m.type, text: m.body }, capturedBy)
    },
    onSent(task) {
      handleSent(ctx, task)
      // 软件发出的消息：这位达人的「需要你处理」消失（我已经回复了）
      if (task.creatorId !== null) outgoingSeen(ctx, task.creatorId)
    },
    onNotRegistered: (task) => handleSendNotRegistered(ctx, task),
    onPhoneResolved(chatId, phone) {
      const c = resolvePendingPhone(ctx, chatId, phone)
      if (c && !c.fromHistory && !c.blacklisted) evaluateCreator(ctx, c)
    },
    onCreatorChanged(before, after) {
      if (settleOnChange(ctx, before, after) > 0) changed(ctx)
    },
    tick: () => tick(ctx),
    dispose() {
      for (const t of timers) t()
      timers.clear()
    }
  }
  return engine
}


/** 流程引擎订阅下层事件：新消息、号码换算、发件箱发出（要在 AI 之前订阅） */
export function subscribeFlow(events: EventBus, engine: FlowEngine): () => void {
  const offs = [
    events.on('message.stored', ({ msg, capturedBy }) => engine.onStored(msg, capturedBy)),
    events.on('message.edited', ({ msg, capturedBy }) => engine.onEdited(msg, capturedBy)),
    events.on('phone.resolved', ({ chatId, phone }) => engine.onPhoneResolved(chatId, phone)),
    events.on('outbox.sent', ({ task }) => engine.onSent(task)),
    events.on('outbox.not_registered', ({ task }) => engine.onNotRegistered(task)),
    events.on('creator.changed', ({ before, after }) => engine.onCreatorChanged(before, after))
  ]
  return () => offs.forEach((off) => off())
}
