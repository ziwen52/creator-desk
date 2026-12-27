/**
 * 待处理汇总：「需要你处理」、AI 草稿、新回复排成「下一个」的队列。
 * 助手栏、收起的竖条、左侧导航「WhatsApp」的角标共用同一个数字（「待办」的角标是待办列表的人数）。
 */
import { useCallback, useEffect, useState } from 'react'
import type { AiRunView, PendingView } from '../../../preload/api'
import { buildQueue, type QueueItem } from './queue'

export interface PendingSummary {
  pending: PendingView | null
  drafts: AiRunView[]
  queue: QueueItem[]
  /** 需要你处理的人数 */
  attention: number
  reload: () => void
}

export function usePending(): PendingSummary {
  const [pending, setPending] = useState<PendingView | null>(null)
  const [drafts, setDrafts] = useState<AiRunView[]>([])
  const reload = useCallback(() => {
    void window.api.flow.pending().then(setPending)
    void window.api.ai.drafts(null).then(setDrafts)
  }, [])
  useEffect(() => {
    reload()
    const offs = [window.api.flow.onChanged(reload), window.api.creators.onChanged(reload), window.api.messages.onChanged(reload), window.api.outbox.onChanged(reload)]
    return () => offs.forEach((off) => off())
  }, [reload])
  // 「下一个」跳过设了稍后提醒的达人
  const queue = pending ? buildQueue({ attention: pending.attention, drafts, replies: pending.replies, snoozed: pending.snoozed.map((s) => s.phone) }) : []
  return { pending, drafts, queue, attention: new Set(pending?.attention.map((a) => a.phone ?? `#${a.id}`) ?? []).size, reload }
}
