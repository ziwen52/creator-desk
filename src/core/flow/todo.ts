/**
 * 待办跟着我的实际动作变（0.7.0）：
 * - 我发出任何消息（手动或软件发）：这位达人的「达人有新回复」「需要你处理」、该跟进的提醒和「新达人主动联系」消失（新回复本来就按最后一条消息判断）；
 * - 「不用回复」：只清掉这一次（这之前的新回复、需要你处理、通知），对方再发消息照常出现；
 * - 「稍后提醒」（1 小时 / 今天晚些 / 明天）：到点前这位达人不出现在待办和「下一个」里，到点提醒一次；对方再发消息提前回来；
 * - 要我做点什么的提醒（该跟进了、停留太久、清单都处理完了）进待办主列表；其余是通知，可以「全部知道了」，超过 3 天自动收起；
 *   同一位达人的通知并进他的「新回复」那一条。待办页按人合并在 ai/todo.ts（要用到 AI 草稿）。
 */
import { getCreator } from '../creators'
import { nextLocalDay, startOfLocalDay } from '../clock'
import { clearAttention } from './attention'
import { changed, mustGetCreator, who, type FlowContext } from './context'
import type { AlertKind, FlowAlert, FlowAlertWithPhone, PendingView, SnoozeChoice } from './model'
import { listOpenAlerts, listTodoStates, resolveAlert, resolveAlertsFor, setTodoState } from './store'
import { liveAlerts } from './stale'
import { pendingReplies, pendingReviews } from './why'

export const NOTICE_COLLAPSE_MS = 3 * 86_400_000
const HOUR = 3_600_000
/**
 * 提醒类：要我去看一眼、做点什么，进待办主列表（不算通知，「全部知道了」不清）。
 * 我刚点完按钮、AI 没接手的那条（todo:notice:…）只是告诉我一声，算通知：不然点完「通过」这位达人又冒出一条事。
 */
const REMINDERS: readonly AlertKind[] = ['todo', 'stay', 'ready']
export const isReminder = (a: FlowAlert): boolean => REMINDERS.includes(a.kind) && !a.key.startsWith('todo:notice:')
/** 不算「通知」的：需要你处理、一键提示、待发草稿和提醒类（都要我做点什么） */
const NOT_NOTICE: readonly AlertKind[] = ['attention', 'hint', 'draft']
export const isNotice = (a: FlowAlert): boolean => !NOT_NOTICE.includes(a.kind) && !isReminder(a)

/** 稍后提醒的时间：1 小时后 / 今天晚些（今天 20 点；已经过了 17 点就 3 小时后）/ 明天 9 点 */
export function snoozeTime(now: number, choice: SnoozeChoice): number {
  if (choice === '1h') return now + HOUR
  if (choice === 'tomorrow') return nextLocalDay(now) + 9 * HOUR
  const evening = startOfLocalDay(now) + 20 * HOUR
  return evening - now >= 3 * HOUR ? evening : now + 3 * HOUR
}

export function snoozeCreator(ctx: FlowContext, creatorId: number, choice: SnoozeChoice): number {
  mustGetCreator(ctx, creatorId)
  const until = snoozeTime(ctx.clock.now(), choice)
  setTodoState(ctx.db, creatorId, { snoozeUntil: until })
  changed(ctx)
  return until
}

/** 「不用回复」：清掉这一次（新回复、需要你处理、这位达人的提醒和通知），对方再发消息照常出现 */
export function noReplyNeeded(ctx: FlowContext, creatorId: number): void {
  mustGetCreator(ctx, creatorId)
  setTodoState(ctx.db, creatorId, { dismissedAt: ctx.clock.now(), snoozeUntil: null })
  clearAttention(ctx, creatorId)
  for (const a of listOpenAlerts(ctx.db, creatorId)) if (isNotice(a) || isReminder(a)) resolveAlert(ctx.db, ctx.clock, a.id)
  changed(ctx)
}

/** 「全部知道了」：所有通知类一次清掉；返回清掉的条数 */
export function acknowledgeAllNotices(ctx: FlowContext): number {
  let n = 0
  for (const a of listOpenAlerts(ctx.db)) if (isNotice(a) && resolveAlert(ctx.db, ctx.clock, a.id)) n++
  if (n > 0) changed(ctx)
  return n
}

/** 对方发来新消息：稍后提醒提前结束（这位达人回到待办） */
export function wakeTodo(ctx: FlowContext, creatorId: number): void {
  const s = listTodoStates(ctx.db).find((x) => x.creatorId === creatorId)
  if (s?.snoozeUntil) setTodoState(ctx.db, creatorId, { snoozeUntil: null })
}

/** 我发出了一条消息（手动或软件发）：这位达人的「需要你处理」、该跟进的提醒、「新达人主动联系」都算处理了 */
export function outgoingSeen(ctx: FlowContext, creatorId: number): void {
  if (resolveAlertsFor(ctx.db, ctx.clock, creatorId, ['attention', 'todo', 'stay', 'new_inbound']) > 0) changed(ctx)
}

/** 稍后提醒到点：提醒一次，回到待办。返回提醒了几位（主进程每分钟调用） */
export function remindSnoozed(ctx: FlowContext): number {
  const now = ctx.clock.now()
  let n = 0
  for (const s of listTodoStates(ctx.db)) {
    if (s.snoozeUntil === null || s.snoozeUntil > now) continue
    setTodoState(ctx.db, s.creatorId, { snoozeUntil: null })
    const c = getCreator(ctx.db, s.creatorId)
    if (!c) continue
    ctx.notify?.({ title: `稍后提醒：${who(c)}`, body: '到时间了，回来看看这位达人', creatorId: c.id, urgent: false })
    n++
  }
  if (n > 0) changed(ctx)
  return n
}

/** 待办页 / 助手栏的数据；withSnoozed：设了「稍后提醒」的达人也照常列出（待办页的「稍后提醒」用） */
export function pendingView(ctx: FlowContext, withSnoozed = false): PendingView {
  const { db } = ctx
  const now = ctx.clock.now()
  const states = new Map(listTodoStates(db).map((s) => [s.creatorId, s]))
  const phoneOf = (id: number | null): string | null => (id === null ? null : (getCreator(db, id)?.phone ?? null))
  const withPhone = (a: FlowAlert): FlowAlertWithPhone => ({ ...a, phone: phoneOf(a.creatorId) })
  const snoozed = [...states.values()]
    .filter((s) => s.snoozeUntil !== null && s.snoozeUntil > now)
    .map((s) => ({ creatorId: s.creatorId, phone: phoneOf(s.creatorId) ?? '', until: s.snoozeUntil! }))
    .filter((s) => s.phone)
  const hidden = new Set(withSnoozed ? [] : snoozed.map((s) => s.creatorId))
  // 显示前再核对一次：对应的清单项 / 字段已经处理过的建议不显示
  const open = liveAlerts(ctx, listOpenAlerts(db).filter((a) => a.creatorId === null || !hidden.has(a.creatorId)))
  const replies = pendingReplies(ctx).filter((r) => {
    if (hidden.has(r.creatorId)) return false
    const d = states.get(r.creatorId)?.dismissedAt
    return !(d && r.lastAt <= d)
  })
  const replyIds = new Set(replies.map((r) => r.creatorId))
  const notices = open.filter(isNotice)
  // 同一位达人的通知并进他的「新回复」
  for (const r of replies) r.notices = notices.filter((a) => a.creatorId === r.creatorId).map(withPhone)
  const loose = notices.filter((a) => a.creatorId === null || !replyIds.has(a.creatorId))
  const recent = loose.filter((a) => now - a.createdAt < NOTICE_COLLAPSE_MS)
  return {
    attention: open.filter((a) => a.kind === 'attention').map(withPhone),
    replies,
    reviews: pendingReviews(ctx).filter((r) => !hidden.has(r.creatorId)),
    alerts: [...open.filter((a) => a.kind !== 'attention' && !isNotice(a)), ...recent].map(withPhone),
    collapsed: loose.filter((a) => now - a.createdAt >= NOTICE_COLLAPSE_MS).map(withPhone),
    snoozed
  }
}
