/**
 * 对方发来的消息。软件不理解消息内容，只对「来了一条消息」做反应（理解内容是 M4 的 AI 的事）：
 * - 任何回复都取消还没发的跟进和提醒；
 * - 已建联 → 沟通中（可撤销）。
 * 合作清单各项「到了」、收货、视频发布、拒绝都由我在详情页点按钮（M4 起清单项由 AI 判断）。
 * 陌生号码主动发来消息 → 自动建档（来源：主动联系，只用于统计和筛选；阶段：沟通中），之后和表里的号码完全一样。
 * 只显示为 LID、还换算不出手机号的，先用 LID 建档并标「号码待解析」，换算出手机号后合并（见 resolve.ts）。
 * 我在手机 / WhatsApp 页面上手动发的消息 → 人工参与（AI 只写草稿）。
 */
import { getCreatorByPhone, insertCreator, insertPendingCreator, updateCreators, type Creator } from '../creators'
import { cancelPendingFor, ownTaskForMessage } from '../outbox'
import { clearAttention } from './attention'
import { claimForApp, getMessageByWaId, lastIncomingAt } from '../messages'
import { alert, changed, who, type FlowContext } from './context'
import { getFlowSettings } from './settings'
import { addLog, isIgnored } from './store'
import { isEndStage, TAKEOVER_FOREVER } from './stages'
import { clearPhoneCheck } from './registration'
import { cancelFlowTasks, changeStage, patchWithLog } from './transitions'
import { STAGE } from '../stages'
import { noticeMediaHints } from './hints'
import { wakeTodo } from './todo'

export interface IncomingMessage {
  id: string
  chatId: string
  /** 只拿到 LID 时为 null */
  phone: string | null
  direction: 'in' | 'out'
  at: number
  type: string
  text: string
}

/** WhatsApp 官方等服务号、太短的号码不建档 */
const SERVICE_NUMBERS = new Set(['0'])

/** 这条消息对应的达人记录的号码：手机号，或「号码待解析」时的 LID 对话标识 */
export const creatorKey = (msg: { phone: string | null; chatId: string }): string | null =>
  msg.phone ?? (/^[^@]+@lid$/.test(msg.chatId) ? msg.chatId : null)

export function shouldAutoCreate(ctx: FlowContext, msg: IncomingMessage): boolean {
  const s = getFlowSettings(ctx.db)
  if (!s.autoCreateInbound) return false
  if (!/^[^@]+@(c\.us|lid)$/.test(msg.chatId)) return false // 群聊、广播、频道、状态
  const key = creatorKey(msg)
  if (key === null) return false
  if (msg.phone !== null && (SERVICE_NUMBERS.has(msg.phone) || msg.phone.length < 7 || s.ownPhones.includes(msg.phone))) return false
  return !isIgnored(ctx.db, key)
}

function autoCreate(ctx: FlowContext, msg: IncomingMessage): Creator | null {
  if (!shouldAutoCreate(ctx, msg)) return null
  const fields = { stage: STAGE.talking, source: '主动联系' }
  const c = msg.phone !== null ? insertCreator(ctx.db, ctx.clock, { phone: msg.phone, ...fields }) : insertPendingCreator(ctx.db, ctx.clock, msg.chatId, fields)
  if (!c) return null
  const reason = c.phonePending ? '陌生号码（只有 LID，号码待解析）主动发来消息，自动建档' : '陌生号码主动发来消息，自动建档'
  addLog(ctx.db, ctx.clock, { creatorId: c.id, kind: 'stage', from: null, to: STAGE.talking, reason, auto: true })
  alert(ctx, { key: `inbound:${c.id}`, creatorId: c.id, kind: 'new_inbound', title: '新达人主动联系', body: `${who(c)} 主动发来消息，已自动建档（沟通中）。` })
  changed(ctx)
  return c
}

/**
 * 对方发来的一条新消息（实时或补抓）。capturedBy = catchup 的旧消息（早于进入当前阶段）不处理，避免重复推进。
 */
export function handleIncoming(ctx: FlowContext, msg: IncomingMessage, capturedBy: 'live' | 'catchup' | 'send'): void {
  if (msg.direction !== 'in') return
  const key = creatorKey(msg)
  if (key === null) return
  let c = getCreatorByPhone(ctx.db, key)
  if (!c) {
    if (capturedBy !== 'live') return
    c = autoCreate(ctx, msg)
    if (!c) return
  } else if (capturedBy !== 'live' && msg.at <= (c.stageUpdatedAt ?? 0)) return

  // 达人回复了：稍后提醒提前结束；取消还没发的跟进和提醒任务（之后由引擎重新计算）
  wakeTodo(ctx, c.id)
  if (cancelFlowTasks(ctx, c.id, '达人回复了') > 0) changed(ctx)
  // 收到了 TA 的消息：号码显然能用
  clearPhoneCheck(ctx, c.id)
  if (c.stage === STAGE.notRegistered && !c.blacklisted) c = changeStage(ctx, c, STAGE.talking, { reason: '达人发来了消息，号码能用', auto: true })
  // 骗子（黑名单）、历史数据、结束状态（含明确拒绝）：消息照常入库、进「达人有新回复」，但不再自动推进
  if (c.blacklisted || c.fromHistory || isEndStage(c.stage)) return

  if (c.stage === STAGE.connected) c = changeStage(ctx, c, STAGE.talking, { reason: '达人回复了', auto: true })
  // 视频 / 链接：助手栏显示一键按钮，进待办（不判断内容）
  noticeMediaHints(ctx, c, msg)
}

/** 手动发的消息超过这么久才拿到（补抓到的旧消息）不算人工参与 */
const TAKEOVER_RECENT_MS = 10 * 60_000
/** 我手动发消息时一起作废的在途 AI 任务（AI 自动回复、AI 发的产品图） */
const AI_TASK_PREFIXES = ['ai:', 'aiimg:'] as const

/**
 * 「自己发出的消息」事件是发件箱这次发送留下的（按发件箱任务记下的消息 ID，或没发出的那一部分开始发送的时间窗口）：
 * 改记为「本应用发送」，返回 true（调用方不再把它当手动发送、不进入人工参与）。
 * 图片上传失败时 WhatsApp 也会为本地那条没发出去的消息触发事件，以前因此误进人工参与。
 */
export function claimOwnSend(ctx: FlowContext, phone: string, msg: IncomingMessage): boolean {
  const task = ownTaskForMessage(ctx.db, { phone, waId: msg.id, at: msg.at, type: msg.type, text: msg.text })
  if (!task) return false
  claimForApp(ctx.db, msg.id, task.id)
  return true
}

/**
 * 一条自己发出的消息入库一会儿之后调用：如果它仍是「手动」（不是发件箱发的），这位达人进入人工参与：
 * AI 照常工作，但只写草稿、不自动发、不自动应用建议；未发送的 AI 草稿和在途的 AI 任务作废；跟进从这条消息重新计时；
 * 这位达人的「需要你处理」消失（我已经回复了）。返回是否进入（或延长）了人工参与。
 */
export function checkTakeover(ctx: FlowContext, waId: string): boolean {
  const m = getMessageByWaId(ctx.db, waId)
  if (!m || m.direction !== 'out' || m.source !== 'manual') return false
  const now = ctx.clock.now()
  if (m.sentAt < now - TAKEOVER_RECENT_MS) return false
  const key = creatorKey(m)
  const c = key === null ? null : getCreatorByPhone(ctx.db, key)
  if (!c) return false
  const s = getFlowSettings(ctx.db)
  const until = s.takeoverForever ? TAKEOVER_FOREVER : now + Math.round(s.takeoverHours * 3_600_000)
  const active = c.takeoverUntil !== null && c.takeoverUntil > now
  cancelFlowTasks(ctx, c.id, '我手动回复了（人工参与）')
  cancelPendingFor(ctx.db, ctx.clock, c.id, '我手动回复了（人工参与），在途的 AI 任务作废', AI_TASK_PREFIXES)
  ctx.ai?.onManualSend?.(c.id, { at: m.sentAt, id: m.id })
  // 对方在我发出之后又来了消息：这时的「需要你处理」是针对新消息的，留着
  if ((lastIncomingAt(ctx.db, c.phone) ?? 0) <= m.sentAt) clearAttention(ctx, c.id)
  const engagedAt = Math.max(c.engagedAt ?? 0, m.sentAt)
  if (active && (c.takeoverUntil ?? 0) >= until) {
    updateCreators(ctx.db, ctx.clock, [c.id], { engagedAt })
    changed(ctx)
    return true
  }
  patchWithLog(ctx, c, { takeoverUntil: until, engagedAt }, {
    kind: 'takeover',
    from: null,
    to: s.takeoverForever ? '直到我点恢复自动' : `${s.takeoverHours} 小时`,
    reason: active ? '我又手动发了消息，人工参与顺延' : '我手动发了消息，进入人工参与（AI 只写草稿）',
    auto: true,
    undoable: false
  })
  return true
}
