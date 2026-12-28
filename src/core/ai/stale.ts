/**
 * 草稿和影子档里「等我确认的建议」什么时候算过时（0.7.4）：对应的清单项已经通过 / 打回 / 跳过，或者对应字段已经填上。
 * 规则和 flow/stale.ts 一致。资料变化时作废、启动时清理一次；草稿的文字不受影响，只有建议没有文字的草稿整条作废。
 */
import { getCreator, type Creator } from '../creators'
import { itemArrived, itemHandled, type FlowContext, type ReceivedItem } from '../flow'
import { openDrafts, openShadows, updateRun, type AiRun } from './store'
import type { Suggestion } from './model'

const WHY = '已经在别处处理过了，建议作废'
const CHECK: Record<string, ReceivedItem> = { '清单:亚马逊主页': 'amazon', '清单:TK 账号': 'tk', '清单:验证视频': 'video', '清单:报名填表': 'form' }

/** 这条建议现在是不是已经过时（since：这次 AI 调用的时间） */
export function isStaleAiSuggestion(c: Creator, s: Suggestion, since: number): boolean {
  if (s.kind === 'tk' || s.kind === 'amazon') return itemHandled(c, s.kind, since) || Boolean((s.kind === 'tk' ? c.tkAccount : c.amazonUrl)?.trim())
  const item = s.kind === 'stage' ? CHECK[s.value] : undefined
  return item !== undefined && (itemHandled(c, item, since) || itemArrived(c, item, since))
}

/** 草稿里还等我确认、没有过时的建议 */
export const livePending = (c: Creator, r: AiRun): Suggestion[] => r.suggestions.filter((s) => s.status === 'pending' && !isStaleAiSuggestion(c, s, r.createdAt))

function settleRun(ctx: FlowContext, c: Creator, r: AiRun): number {
  const stale = (s: Suggestion): boolean => (s.status === 'pending' || s.status === 'shadow') && isStaleAiSuggestion(c, s, r.createdAt)
  const n = r.suggestions.filter(stale).length
  if (n === 0) return 0
  const suggestions = r.suggestions.map((s) => (stale(s) ? { ...s, status: 'void' as const, note: WHY } : s))
  const empty = r.outcome === 'draft' && !r.draftText?.trim() && !suggestions.some((s) => s.status === 'pending')
  updateRun(ctx.db, ctx.clock, r.id, { suggestions, ...(empty ? { outcome: 'void' as const, decidedAt: ctx.clock.now(), error: WHY } : {}) })
  return n
}

/** 作废一位（不传就是全部有草稿的）达人已经过时的 AI 建议；返回作废了几条 */
export function settleAiSuggestions(ctx: FlowContext, creatorId?: number): number {
  let n = 0
  const creators = new Map<number, Creator | null>()
  for (const r of [...openDrafts(ctx.db, creatorId), ...openShadows(ctx.db, creatorId)]) {
    if (!creators.has(r.creatorId)) creators.set(r.creatorId, getCreator(ctx.db, r.creatorId))
    const c = creators.get(r.creatorId)
    if (c) n += settleRun(ctx, c, r)
  }
  if (n > 0) ctx.onChange?.()
  return n
}
