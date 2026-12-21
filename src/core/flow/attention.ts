/**
 * 「需要你处理」：AI 标了需要人工、置信度低于阈值、被拦截、调用失败或格式错误时，给这位达人留一条待办。
 * - 同一位达人只保留一条（再来新的原因就换成新的，不重复弹通知）；
 * - 发送 / 丢弃草稿、只应用建议、我手动回复、点「已处理」后消失；
 * - 桌面通知带提示音（设置里可关）；没处理时按设置再提醒（默认 30 分钟一次，最多再提醒 3 次）。
 * 和普通通知（新达人主动联系等）分开显示，永远排在最上面。
 */
import { getCreator } from '../creators'
import { changed, who, type FlowContext } from './context'
import { addAlert, countAlertsByPrefix, markAlertNotified, openAlertsOfKind, resolveAlertsFor, updateAlertText, type FlowAlert } from './store'
import type { Db } from '../db'
import { DEFAULT_FLOW_SETTINGS, getFlowSettings } from './settings'

/** 默认值（设置里可改：跟进与提醒 →「需要你处理」再提醒间隔、最多再提醒） */
export const ATTENTION_REMIND_MS = DEFAULT_FLOW_SETTINGS.attentionRemindMinutes * 60_000
export const ATTENTION_MAX_REMINDERS = DEFAULT_FLOW_SETTINGS.attentionMaxReminders

const titleOf = (name: string): string => `${name}：需要你处理`

/** 给这位达人加（或更新）一条「需要你处理」；reason 用中文写清一件具体待办 */
export function needsAttention(ctx: FlowContext, creatorId: number, reason: string): FlowAlert | null {
  const c = getCreator(ctx.db, creatorId)
  if (!c) return null
  const body = reason.trim().slice(0, 500) || 'AI 需要你看一下这位达人的对话'
  const title = titleOf(who(c))
  const [open] = openAlertsOfKind(ctx.db, 'attention', c.id)
  if (open) {
    if (open.body !== body || open.title !== title) {
      updateAlertText(ctx.db, open.id, title, body)
      changed(ctx)
    }
    return { ...open, title, body }
  }
  const n = countAlertsByPrefix(ctx.db, `attention:${c.id}:`)
  const created = addAlert(ctx.db, ctx.clock, { key: `attention:${c.id}:${n + 1}`, creatorId: c.id, kind: 'attention', title, body })
  if (!created) return null
  markAlertNotified(ctx.db, created.id, ctx.clock.now(), 0)
  ctx.notify?.({ title, body, creatorId: c.id, urgent: true })
  changed(ctx)
  return { ...created, notifiedAt: ctx.clock.now() }
}

/** 这位达人的「需要你处理」已经处理了 */
export function clearAttention(ctx: FlowContext, creatorId: number): number {
  const n = resolveAlertsFor(ctx.db, ctx.clock, creatorId, ['attention'])
  if (n > 0) changed(ctx)
  return n
}

export const listAttention = (db: Db): FlowAlert[] => openAlertsOfKind(db, 'attention')

/** 没处理时按设置再提醒（间隔、最多几次）。返回这次提醒了几条（主进程每分钟调用） */
export function remindAttention(ctx: FlowContext): number {
  const now = ctx.clock.now()
  const s = getFlowSettings(ctx.db)
  const every = s.attentionRemindMinutes * 60_000
  let n = 0
  for (const a of listAttention(ctx.db)) {
    if (a.reminders >= s.attentionMaxReminders) continue
    if (now - (a.notifiedAt ?? a.createdAt) < every) continue
    markAlertNotified(ctx.db, a.id, now, a.reminders + 1)
    ctx.notify?.({ title: `还没处理：${a.title}`, body: a.body, creatorId: a.creatorId, urgent: true })
    n++
  }
  if (n > 0) changed(ctx)
  return n
}
