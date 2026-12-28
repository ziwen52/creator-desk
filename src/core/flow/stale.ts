/**
 * 「等我确认的建议」什么时候算过时（0.7.4）——只在这里判断：
 * - 资料变化时（creator.changed，不管从待办、详情页、助手栏、AI 建议还是合并改的）作废对应的建议；
 * - 待办 / 助手栏显示前再核对一次（isLiveSuggestion）；
 * - 启动时清理一次以前留下的（settleSuggestions）；
 * - 同一位达人同一类只留最新一条（dropOlderSuggestions）。
 * 对应关系（完整的表见 docs/architecture.md「等我确认的建议」）：
 *   收到视频 → 验证视频；收到链接 → 亚马逊主页 / TK 账号两项（软件不看链接是哪个网站，处理了任何一项都算用过）；
 *   AI 提取的资料和现有的不同 → 对应的那个字段和清单项。
 */
import { getCreator, type Creator } from '../creators'
import type { FlowContext } from './context'
import { checklistOf, isDone, ITEM_LABELS, itemState, type ReceivedItem } from './checklist'
import { getMessageByWaId } from '../messages'
import { PREP_STAGE } from './stages'
import { openAlertsOfKind, resolveAlert, type FlowAlert } from './store'

/** 只对对方最近这么久以内发来的消息提示；补抓到的更早的消息不提示（0.7.2） */
export const HINT_RECENT_MS = 6 * 3_600_000

export const hintKind = (a: FlowAlert): 'video' | 'link' | null => (a.key.startsWith('hint:video:') ? 'video' : a.key.startsWith('hint:link:') ? 'link' : null)

/**
 * 这条提示是不是针对对方当时刚发来的消息。以前的版本会给补抓到的旧消息也加提示，这些不再显示。
 * 找不到原消息的（记录已删）按有效处理。
 */
export function isFreshHint(ctx: FlowContext, a: FlowAlert): boolean {
  const m = getMessageByWaId(ctx.db, a.key.replace(/^hint:(video|link):/, ''))
  return !m || (m.direction === 'in' && a.createdAt - m.sentAt <= HINT_RECENT_MS)
}

/** 有对应资料字段的两项 */
export type FieldItem = 'amazon' | 'tk'
const FIELD_ITEMS: readonly FieldItem[] = ['amazon', 'tk']
export const fieldValue = (c: Creator, item: ReceivedItem): string | null => (item === 'amazon' ? c.amazonUrl : item === 'tk' ? c.tkAccount : null)?.trim() || null

const sameText = (a: string | null, b: string | null): boolean => (a ?? '').toLowerCase() === (b ?? '').toLowerCase()

/** 打回之后：回到未收到 / 未填，备注是「打回：原因」 */
const isRejected = (c: Creator, item: ReceivedItem): boolean => {
  const s = itemState(c, item)
  return (s.status === '未收到' || s.status === '未填') && (s.note ?? '').startsWith('打回')
}

/** since 之后这一项处理过了：现在是通过 / 跳过，或者之后被打回 */
export function itemHandled(c: Creator, item: ReceivedItem, since: number): boolean {
  if (isDone(itemState(c, item))) return true
  return isRejected(c, item) && (itemState(c, item).at ?? 0) > since
}

/** since 之后这一项变成了待审核 / 待核对（「设为待审核」这类建议等于已经做了） */
export function itemArrived(c: Creator, item: ReceivedItem, since: number): boolean {
  const s = itemState(c, item)
  return (s.status === '待审核' || s.status === '待核对') && (s.at ?? 0) > since
}

/** 这次修改处理了这一项（通过 / 打回 / 跳过）：同一毫秒内的先后只能靠前后对比分清 */
function handledNow(before: Creator, after: Creator, item: ReceivedItem): boolean {
  const b = itemState(before, item)
  const a = itemState(after, item)
  if (isDone(a)) return b.status !== a.status
  return isRejected(after, item) && (b.note !== a.note || (a.at ?? 0) > (b.at ?? 0))
}

const filledNow = (before: Creator, after: Creator, item: ReceivedItem): boolean => fieldValue(after, item) !== null && fieldValue(after, item) !== fieldValue(before, item)

/** 这一类提示现在还用不用得上：视频看验证视频，链接看两项是不是都填了 / 处理完了。新消息来时不用得上就不提示 */
export function hintUseful(c: Creator, kind: 'video' | 'link'): boolean {
  if (kind === 'video') return !isDone(itemState(c, 'video'))
  return FIELD_ITEMS.some((i) => !isDone(itemState(c, i)) && fieldValue(c, i) === null)
}

// ---------- AI 提取的资料和现有的不同 ----------

const CONFLICT = /^(.+?)：AI 提取到「(.*)」，和现有的「(.*)」不同，没有覆盖$/
export const conflictText = (item: FieldItem, found: string, current: string): string => `${ITEM_LABELS[item]}：AI 提取到「${found}」，和现有的「${current}」不同，没有覆盖`
export const conflictKey = (item: FieldItem, creatorId: number, stamp: string): string => `aifield:${item}:${creatorId}:${stamp}`

/** 一条通知里写了哪些字段（0.7.3 及以前一条里可能有两个字段） */
function conflictsIn(a: FlowAlert): { item: FieldItem; current: string }[] {
  return a.body.split('\n').flatMap((line) => {
    const m = CONFLICT.exec(line)
    const item = m ? FIELD_ITEMS.find((i) => ITEM_LABELS[i] === m[1]) : undefined
    return m && item ? [{ item, current: m[3]! }] : []
  })
}

// ---------- 判断 ----------

/** 建议的类别（同一位达人同一类只留一条）；不是「等我确认的建议」返回 null */
export function suggestionCategory(a: FlowAlert): string | null {
  if (a.kind === 'hint') return hintKind(a)
  if (!a.key.startsWith('aifield:')) return null
  return `aifield:${conflictsIn(a).map((x) => x.item).join('+')}`
}

function staleHint(c: Creator, a: FlowAlert): boolean {
  if (hintKind(a) === 'video') return itemHandled(c, 'video', a.createdAt) || itemArrived(c, 'video', a.createdAt)
  if (hintKind(a) !== 'link') return false
  if (!hintUseful(c, 'link')) return true
  return FIELD_ITEMS.some((i) => {
    if (sameText(fieldValue(c, i), a.body.trim())) return true
    // 提示之后才处理的：通过 / 打回 / 跳过，或者填了资料变成待审核（只标「已收到」、没填链接的，提示还用得上）
    if ((itemState(c, i).at ?? 0) <= a.createdAt) return false
    return itemHandled(c, i, a.createdAt) || (fieldValue(c, i) !== null && itemArrived(c, i, a.createdAt))
  })
}

/** 按现在的资料看，这条建议是不是已经过时了 */
export function isStaleSuggestion(c: Creator, a: FlowAlert): boolean {
  if (a.kind === 'hint') return staleHint(c, a)
  const conflicts = a.key.startsWith('aifield:') ? conflictsIn(a) : []
  return conflicts.length > 0 && conflicts.every((x) => itemHandled(c, x.item, a.createdAt) || !sameText(fieldValue(c, x.item), x.current.trim()))
}

/** 这次修改处理掉了这条建议 */
function settledBy(before: Creator, after: Creator, a: FlowAlert): boolean {
  const items: readonly ReceivedItem[] = hintKind(a) === 'video' ? ['video'] : hintKind(a) === 'link' ? FIELD_ITEMS : []
  return items.some((i) => handledNow(before, after, i) || filledNow(before, after, i) || (i === 'video' && itemState(before, i).status === '未收到' && itemState(after, i).status === '待审核'))
}

const suggestionsOf = (ctx: FlowContext, creatorId?: number): FlowAlert[] =>
  [...openAlertsOfKind(ctx.db, 'hint', creatorId), ...openAlertsOfKind(ctx.db, 'ai', creatorId)].filter((a) => suggestionCategory(a) !== null)

/**
 * 显示前再核对一次：从新到旧排好的通知里去掉过时的、补抓旧消息的、同类里较旧的建议；「清单都处理完了」在清单又有没处理完的项时也不显示。
 * 其他通知原样保留。
 */
export function liveAlerts(ctx: FlowContext, alerts: FlowAlert[]): FlowAlert[] {
  const seen = new Set<string>()
  const creators = new Map<number, Creator | null>()
  const creatorOf = (id: number): Creator | null => {
    if (!creators.has(id)) creators.set(id, getCreator(ctx.db, id))
    return creators.get(id)!
  }
  return alerts.filter((a) => {
    const category = suggestionCategory(a)
    if (a.creatorId === null || (category === null && a.kind !== 'ready')) return true
    const c = creatorOf(a.creatorId)
    if (!c) return true
    if (category === null) return c.stage === PREP_STAGE && checklistOf(c).every(isDone)
    if (isStaleSuggestion(c, a) || (a.kind === 'hint' && !isFreshHint(ctx, a))) return false
    const key = `${c.id}:${category}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** 清理一位（不传就是全部）达人已经过时或重复的建议，返回清理了几条。启动时、合并达人后调用 */
export function settleSuggestions(ctx: FlowContext, creatorId?: number): number {
  const all = suggestionsOf(ctx, creatorId)
  const live = new Set(liveAlerts(ctx, all).map((a) => a.id))
  return all.filter((a) => !live.has(a.id) && resolveAlert(ctx.db, ctx.clock, a.id)).length
}

/** 资料变了：作废这次处理掉的建议。返回作废了几条 */
export function settleOnChange(ctx: FlowContext, before: Creator, after: Creator): number {
  return suggestionsOf(ctx, after.id).filter((a) => (settledBy(before, after, a) || isStaleSuggestion(after, a)) && resolveAlert(ctx.db, ctx.clock, a.id)).length
}

/** 刚加了一条建议：同一位达人同一类里以前的都作废 */
export function dropOlderSuggestions(ctx: FlowContext, created: FlowAlert): void {
  if (created.creatorId === null) return
  const category = suggestionCategory(created)
  for (const a of suggestionsOf(ctx, created.creatorId)) if (a.id !== created.id && suggestionCategory(a) === category) resolveAlert(ctx.db, ctx.clock, a.id)
}
