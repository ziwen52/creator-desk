/**
 * 「下一个」的顺序：需要你处理 > AI 草稿 > 达人有新回复；同一类按等待时间（等得久的在前）。
 * 同一位达人只排一次（按最靠前的一类）；设了「稍后提醒」的跳过。纯函数，不碰 window。
 */
export type QueueKind = 'attention' | 'draft' | 'reply'

export interface QueueItem {
  phone: string
  kind: QueueKind
  /** 从什么时候开始等 */
  since: number
}

const RANK: Record<QueueKind, number> = { attention: 0, draft: 1, reply: 2 }

export interface QueueInput {
  attention: { phone: string | null; createdAt: number }[]
  drafts: { creatorPhone: string | null; createdAt: number }[]
  replies: { phone: string; lastAt: number }[]
  /** 设了「稍后提醒」、还没到点的达人：不排进来 */
  snoozed?: readonly string[]
}

export function buildQueue(input: QueueInput): QueueItem[] {
  const all: QueueItem[] = [
    ...input.attention.filter((a) => a.phone).map((a) => ({ phone: a.phone!, kind: 'attention' as const, since: a.createdAt })),
    ...input.drafts.filter((d) => d.creatorPhone).map((d) => ({ phone: d.creatorPhone!, kind: 'draft' as const, since: d.createdAt })),
    ...input.replies.map((r) => ({ phone: r.phone, kind: 'reply' as const, since: r.lastAt }))
  ]
  all.sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.since - b.since)
  const seen = new Set<string>(input.snoozed ?? [])
  return all.filter((x) => (seen.has(x.phone) ? false : (seen.add(x.phone), true)))
}

/** 下一个要处理的：跳过当前这位；当前这位不在队列里就从头开始 */
export function nextInQueue(queue: QueueItem[], current: string | null): QueueItem | null {
  return queue.find((x) => x.phone !== current) ?? null
}
