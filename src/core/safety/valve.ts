/**
 * 安全阀：发件箱每发一条之前都要先过这里。
 * 随机间隔、每日上限（含新号预热、异常时减半）、允许发送的时间段、每个达人每天的自动消息上限、急停。
 * 「每天」按本地时间的自然日计算。
 */
import type { Clock } from '../clock'
import type { Db } from '../db'
import { getSafetyConfig, getSafetyState, setSafetyState, type SafetyConfig } from './config'
import { nextLocalDay, startOfLocalDay } from '../clock'

/** 以前从 safety 导出，保留兼容 */
export { localDate, nextLocalDay, startOfLocalDay } from '../clock'

export type SendKind = 'open' | 'follow' | 'other'
export type GateReason = 'stopped' | 'window' | 'interval' | 'daily' | 'per_creator'

export type CheckResult =
  | { ok: true }
  | { ok: false; gate: GateReason; reason: string; /** 什么时候可以再试；急停时为 null */ retryAt: number | null }

/** 判断某个号码是否拒绝了合作（不感兴趣 / 黑名单），由调用方提供 */
export type IsRefused = (phone: string) => boolean

const DAY_MS = 24 * 60 * 60_000
export const WARMUP_DAYS = 14
export const WARMUP_START_LIMIT = 10

const minutesOf = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/** 是否在允许发送的时间段内；不在时返回下一次开始的时间。全天可发送时任何时刻都在时间段内（nextStart 为 now）。 */
export function windowCheck(cfg: SafetyConfig, now: number): { inside: boolean; nextStart: number } {
  if (cfg.windowAllDay) return { inside: true, nextStart: now }
  const start = minutesOf(cfg.windowStart)
  const end = minutesOf(cfg.windowEnd)
  const d = new Date(now)
  const cur = d.getHours() * 60 + d.getMinutes()
  const inside = start === end ? true : start < end ? cur >= start && cur < end : cur >= start || cur < end
  const today = new Date(startOfLocalDay(now))
  today.setHours(Math.floor(start / 60), start % 60, 0, 0)
  let nextStart = today.getTime()
  if (nextStart <= now) {
    const t = new Date(nextLocalDay(now))
    t.setHours(Math.floor(start / 60), start % 60, 0, 0)
    nextStart = t.getTime()
  }
  return { inside, nextStart }
}

/** 预热第几天（0 起）；没开预热返回 null */
export function warmupDay(cfg: SafetyConfig, now: number): number | null {
  if (!cfg.warmupEnabled || cfg.warmupStartedAt === null) return null
  return Math.max(0, Math.round((startOfLocalDay(now) - startOfLocalDay(cfg.warmupStartedAt)) / DAY_MS))
}

export interface Health {
  samples: number
  failureRate: number
  refusalRate: number
  abnormal: boolean
}

/** 近 N 条新建联（开场白）的失败率和拒绝率 */
export function health(db: Db, isRefused: IsRefused, cfg: SafetyConfig = getSafetyConfig(db)): Health {
  const rows = db
    .prepare(`SELECT phone, outcome FROM safety_log WHERE kind = 'open' ORDER BY at DESC, id DESC LIMIT ?`)
    .all(cfg.healthSampleSize) as { phone: string; outcome: 'sent' | 'failed' }[]
  const samples = rows.length
  if (samples === 0) return { samples, failureRate: 0, refusalRate: 0, abnormal: false }
  const failureRate = rows.filter((r) => r.outcome === 'failed').length / samples
  const refusalRate = rows.filter((r) => r.outcome === 'sent' && isRefused(r.phone)).length / samples
  const abnormal = samples >= cfg.healthMinSamples && (failureRate > cfg.maxFailureRate || refusalRate > cfg.maxRefusalRate)
  return { samples, failureRate, refusalRate, abnormal }
}

/** 新建联异常（上限减半）的原因（给人看）；没有减半返回 null */
export function throttleReason(h: Health, cfg: SafetyConfig): string | null {
  if (!h.abnormal) return null
  const parts: string[] = []
  const pct = (x: number): string => `${Math.round(x * 100)}%`
  if (h.failureRate > cfg.maxFailureRate) parts.push(`失败率 ${pct(h.failureRate)}（超过 ${pct(cfg.maxFailureRate)}）`)
  if (h.refusalRate > cfg.maxRefusalRate) parts.push(`拒绝率 ${pct(h.refusalRate)}（超过 ${pct(cfg.maxRefusalRate)}）`)
  return `近 ${h.samples} 条新建联${parts.join('、')}，${cfg.dailyUnlimited ? '建议先停一下检查（每日不限，没有自动减半）' : '每日上限减半'}`
}

export interface DailyLimit {
  /** 今天实际生效的上限；null = 不限 */
  limit: number | null
  /** 设置的上限 */
  base: number
  /** 预热第几天（1 起），没在预热时为 null */
  warmupDay: number | null
  throttled: boolean
  usedToday: number
}

export function dailyLimit(db: Db, clock: Clock, isRefused: IsRefused): DailyLimit {
  const cfg = getSafetyConfig(db)
  const now = clock.now()
  const usedToday = countToday(db, now)
  if (cfg.dailyUnlimited) return { limit: null, base: cfg.dailyLimit, warmupDay: null, throttled: health(db, isRefused, cfg).abnormal, usedToday }
  let limit = cfg.dailyLimit
  const day = warmupDay(cfg, now)
  const inWarmup = day !== null && day < WARMUP_DAYS
  if (day !== null && cfg.dailyLimit > WARMUP_START_LIMIT) {
    const step = Math.min(day, WARMUP_DAYS - 1) / (WARMUP_DAYS - 1)
    limit = Math.round(WARMUP_START_LIMIT + (cfg.dailyLimit - WARMUP_START_LIMIT) * step)
  }
  const throttled = health(db, isRefused, cfg).abnormal
  if (throttled) limit = Math.max(1, Math.floor(limit / 2))
  return { limit, base: cfg.dailyLimit, warmupDay: inWarmup ? day + 1 : null, throttled, usedToday }
}

function countToday(db: Db, now: number, phone?: string, autoOnly = false): number {
  const from = startOfLocalDay(now)
  const sql = `SELECT COUNT(*) AS n FROM safety_log WHERE at >= ?${phone ? ' AND phone = ?' : ''}${autoOnly ? ' AND auto = 1' : ''}`
  const params: unknown[] = phone ? [from, phone] : [from]
  return (db.prepare(sql).get(...params) as { n: number }).n
}

const fmtTime = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * 发一条之前检查。auto：是否全自动发送（人工确认的不计入每个达人的自动消息上限）。
 * reply：回复（对方最近 24 小时内发过消息后的回复）用单独的较短间隔；急停、时间段、每日上限照常。
 */
export function checkSend(db: Db, clock: Clock, input: { phone: string; auto: boolean; isRefused: IsRefused; reply?: boolean }): CheckResult {
  const now = clock.now()
  const state = getSafetyState(db)
  if (state.stopped) return { ok: false, gate: 'stopped', reason: `已急停：${state.stopReason ?? '手动急停'}`, retryAt: null }
  const cfg = getSafetyConfig(db)
  const win = windowCheck(cfg, now)
  if (!win.inside) return { ok: false, gate: 'window', reason: `不在允许发送的时间段（${cfg.windowStart}–${cfg.windowEnd}）`, retryAt: win.nextStart }
  const next = input.reply ? state.replyNextAllowedAt : state.nextAllowedAt
  if (next !== null && now < next) {
    return { ok: false, gate: 'interval', reason: `${input.reply ? '回复间隔' : '随机间隔'}，${fmtTime(next)} 后再发`, retryAt: next }
  }
  const limit = dailyLimit(db, clock, input.isRefused)
  if (limit.limit !== null && limit.usedToday >= limit.limit) {
    return { ok: false, gate: 'daily', reason: `今天已发 ${limit.usedToday} 条，达到每日上限 ${limit.limit}`, retryAt: nextLocalDay(now) }
  }
  if (input.auto && !cfg.perCreatorUnlimited && countToday(db, now, input.phone, true) >= cfg.perCreatorDailyAuto) {
    return { ok: false, gate: 'per_creator', reason: `这个达人今天的自动消息已达 ${cfg.perCreatorDailyAuto} 条`, retryAt: nextLocalDay(now) }
  }
  return { ok: true }
}

/**
 * 记录一次发送（成功或确定失败），并定下随机间隔。
 * 返回「上限减半」状态的变化：'throttled' 刚变异常、'recovered' 刚恢复、null 没变。
 */
export function recordSend(
  db: Db,
  clock: Clock,
  input: { phone: string; kind: SendKind; auto: boolean; outcome: 'sent' | 'failed'; isRefused: IsRefused },
  random: () => number = Math.random
): 'throttled' | 'recovered' | null {
  const now = clock.now()
  const cfg = getSafetyConfig(db)
  db.prepare('INSERT INTO safety_log (at, phone, kind, auto, outcome) VALUES (?, ?, ?, ?, ?)').run(
    now,
    input.phone,
    input.kind,
    input.auto ? 1 : 0,
    input.outcome
  )
  // 每发一条（不管哪种）都重新定两种间隔：下一条主动消息至少隔「随机间隔」，下一条回复隔「回复间隔」
  const gapSec = cfg.minIntervalSec + random() * (cfg.maxIntervalSec - cfg.minIntervalSec)
  const replyGapSec = cfg.replyMinIntervalSec + random() * (cfg.replyMaxIntervalSec - cfg.replyMinIntervalSec)
  return evaluateHealth(db, clock, input.isRefused, { nextAllowedAt: now + Math.round(gapSec * 1000), replyNextAllowedAt: now + Math.round(replyGapSec * 1000) })
}

/** 重新判断失败率 / 拒绝率；状态变化时返回变化（用于通知）。 */
export function evaluateHealth(db: Db, clock: Clock, isRefused: IsRefused, extra: Partial<{ nextAllowedAt: number; replyNextAllowedAt: number }> = {}): 'throttled' | 'recovered' | null {
  const prev = getSafetyState(db)
  const abnormal = health(db, isRefused).abnormal
  setSafetyState(db, clock, { ...extra, throttled: abnormal })
  if (abnormal && !prev.throttled) return 'throttled'
  if (!abnormal && prev.throttled) return 'recovered'
  return null
}

export function emergencyStop(db: Db, clock: Clock, reason: string): void {
  setSafetyState(db, clock, { stopped: true, stopReason: reason, stoppedAt: clock.now() })
}

export function resume(db: Db, clock: Clock): void {
  setSafetyState(db, clock, { stopped: false, stopReason: null, stoppedAt: null })
}

export function isStopped(db: Db): boolean {
  return getSafetyState(db).stopped
}
