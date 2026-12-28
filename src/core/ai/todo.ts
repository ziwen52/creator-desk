/**
 * 待办页的数据（0.7.3）：一人一行，只回答「现在谁需要我、为什么、点一下怎么处理」。
 * 把 flow 的待处理（需要你处理、等你审核、新回复、提醒）和 AI 草稿按人合并；放在 ai 是因为要用到草稿。
 * - 一位达人的事按重要程度排：需要你处理 > AI 草稿 > 等你审核 > 达人有新回复 > 提醒；同类里等得久的在前；
 * - 人按「最重要的那件事」分组，同组里等得久的在前；
 * - 回复已经在发件箱里排队的，不再算「新回复」（没发出去会自动回来）；
 * - 通知类不进主列表；这位达人已经在主列表里，就不再单独列他的通知。
 * 只读，除了 noReply（丢弃草稿 + 清掉这一次）。
 */
import { getCreator, isCoopUndecided, listCreators, type Creator } from '../creators'
import { hintKind, isNotice, isPhoneCheck, noReplyNeeded, pendingView, type FlowAlertWithPhone, type FlowContext, type PendingReply } from '../flow'
import { listMessages } from '../messages'
import { tasksOfCreator } from '../outbox'
import { STAGE } from '../stages'
import { mediaText } from './context'
import { discardDraft } from './drafts'
import { livePending } from './stale'
import { openDrafts, type AiRun } from './store'
import { TODO_KINDS, type TodoItem, type TodoPerson, type TodoView } from './model'

const rank = (i: TodoItem): number => TODO_KINDS.indexOf(i.kind)
const byRank = (a: TodoItem, b: TodoItem): number => rank(a) - rank(b) || a.since - b.since
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()
/** 通知标题前面的「名字：」去掉：待办里名字已经单独显示 */
const withoutName = (title: string, c: Creator): string => (c.name && title.startsWith(`${c.name}：`) ? title.slice(c.name.length + 1) : title)

/** 回复之后已经有一条要发的在排队（等我点「确认发送」的不算） */
function answering(ctx: FlowContext, r: PendingReply): boolean {
  return tasksOfCreator(ctx.db, r.creatorId).some(
    (t) => (t.status === 'pending' || t.status === 'sending') && t.createdAt >= r.lastAt && (t.mode === 'auto' || typeof t.meta?.confirmedAt === 'number')
  )
}

function draftItem(d: AiRun, c: Creator): TodoItem {
  const suggestions = livePending(c, d).map((s) => s.label)
  return { key: `draft:${d.id}`, kind: 'draft', text: oneLine(d.draftText ?? '') || `AI 建议：${suggestions.join('；')}`, since: d.createdAt, draftId: d.id }
}

function replyItem(ctx: FlowContext, r: PendingReply): TodoItem {
  const body = oneLine(r.lastBody)
  const last = body ? null : listMessages(ctx.db, r.phone, 1)[0]
  return { key: `reply:${r.creatorId}`, kind: 'reply', text: body || `发来${mediaText(last?.type ?? '')}`, since: r.lastAt }
}

function reminderItem(a: FlowAlertWithPhone, c: Creator): TodoItem {
  const hint = hintKind(a)
  return { key: `alert:${a.id}`, kind: 'reminder', text: withoutName(a.title, c), detail: a.body || undefined, since: a.createdAt, alertId: a.id, ...(hint ? { hint: a } : {}) }
}

/** 已收货但合作类型还没定：不知道等视频还是等反馈，提醒我先选 */
const needsCoopType = (c: Creator): boolean => c.stage === STAGE.received && isCoopUndecided(c.coopType) && !c.fromHistory && !c.blacklisted

export function todoView(ctx: FlowContext): TodoView {
  const { db } = ctx
  const p = pendingView(ctx, true)
  const items = new Map<number, TodoItem[]>()
  const creators = new Map<number, Creator>()
  const add = (creatorId: number | null, make: (c: Creator) => TodoItem): void => {
    if (creatorId === null) return
    const c = creators.get(creatorId) ?? getCreator(db, creatorId)
    if (!c) return
    creators.set(creatorId, c)
    items.set(creatorId, [...(items.get(creatorId) ?? []), make(c)])
  }
  for (const a of p.attention) add(a.creatorId, () => ({ key: `alert:${a.id}`, kind: 'attention', text: oneLine(a.body), since: a.createdAt, alertId: a.id, ...(isPhoneCheck(a) ? { phoneCheck: true as const } : {}) }))
  for (const d of openDrafts(db)) {
    const c = getCreator(db, d.creatorId)
    // 只有建议的草稿：显示前再核对一次，建议都过时了就不显示
    if (c && !d.draftText?.trim() && d.suggestions.length > 0 && livePending(c, d).length === 0) continue
    add(d.creatorId, (x) => draftItem(d, x))
  }
  for (const r of p.reviews) add(r.creatorId, () => ({ key: `review:${r.creatorId}:${r.item}`, kind: 'review', text: `${r.label}${r.status}`, since: ctx.clock.now() - r.waitingMs, item: r.item === 'policy' ? undefined : r.item }))
  for (const r of p.replies) if (!answering(ctx, r)) add(r.creatorId, () => replyItem(ctx, r))
  for (const a of p.alerts) if (!isNotice(a)) add(a.creatorId, (c) => reminderItem(a, c))
  for (const c of listCreators(db, { stages: [STAGE.received] })) {
    if (needsCoopType(c)) add(c.id, () => ({ key: `coop:${c.id}`, kind: 'reminder', text: '请选合作类型', detail: '已收货，但合作类型还没定。选了之后才会按「等视频」或「等反馈」继续跟进。', since: c.stageUpdatedAt ?? c.createdAt, coopType: true }))
  }

  const until = new Map(p.snoozed.map((s) => [s.creatorId, s.until]))
  for (const id of until.keys()) if (!items.has(id)) {
    const c = getCreator(db, id)
    if (c) creators.set(id, c), items.set(id, [])
  }
  const all = [...items].map(([id, list]): TodoPerson => {
    const c = creators.get(id)!
    return { creatorId: id, phone: c.phone, name: c.name, stage: c.stage, scammer: c.scammer, items: list.sort(byRank), snoozeUntil: until.get(id) ?? null }
  })
  const people = all.filter((x) => x.snoozeUntil === null).sort((a, b) => byRank(a.items[0]!, b.items[0]!) || a.creatorId - b.creatorId)
  // 通知：这位达人已经在列表里（或稍后提醒中）就不再单独通知
  const loose = (a: FlowAlertWithPhone): boolean => isNotice(a) && (a.creatorId === null || !items.has(a.creatorId))
  return {
    people,
    snoozed: all.filter((x) => x.snoozeUntil !== null).sort((a, b) => a.snoozeUntil! - b.snoozeUntil!),
    notices: p.alerts.filter(loose),
    oldNotices: p.collapsed.filter(loose)
  }
}

/** 待办里的「不用回复」：没发的草稿丢弃（不改资料），清掉这一次；对方再发消息照常出现 */
export function noReply(ctx: FlowContext, creatorId: number): void {
  for (const d of openDrafts(ctx.db, creatorId)) discardDraft(ctx, d.id)
  noReplyNeeded(ctx, creatorId)
}
