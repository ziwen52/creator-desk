/** 估算下一条预计什么时候发：待发任务的时间、随机间隔、每日上限、允许发送的时间段都考虑进去。 */
import type { Clock } from '../clock'
import type { Db } from '../db'
import { dailyLimit, getSafetyConfig, getSafetyState, nextLocalDay, windowCheck, type IsRefused } from '../safety'
import { earliestPendingAt } from './store'

export interface NextSend {
  /** 预计时间；发不了（急停、没有待发任务）时为 null */
  at: number | null
  /** 说明，如「随机间隔」「今天已达上限，明天开始」 */
  reason: string
}

export function estimateNextSend(db: Db, clock: Clock, isRefused: IsRefused): NextSend {
  const now = clock.now()
  const state = getSafetyState(db)
  if (state.stopped) return { at: null, reason: '已急停，恢复发送后继续' }
  const due = earliestPendingAt(db)
  if (due === null) return { at: null, reason: '发件箱没有待发任务' }
  let at = Math.max(now, due)
  let reason = due > now ? '待发任务的计划时间' : '马上（连接正常时）'
  if (state.nextAllowedAt !== null && state.nextAllowedAt > at) {
    at = state.nextAllowedAt
    reason = '随机间隔'
  }
  const limit = dailyLimit(db, clock, isRefused)
  if (limit.limit !== null && limit.usedToday >= limit.limit && at < nextLocalDay(now)) {
    at = nextLocalDay(now)
    reason = '今天已达每日上限，明天再发'
  }
  const cfg = getSafetyConfig(db)
  const win = windowCheck(cfg, at)
  if (!win.inside) {
    at = win.nextStart
    reason = `等到允许发送的时间段（${cfg.windowStart}–${cfg.windowEnd}）`
  }
  return { at, reason }
}
