import { z } from 'zod'
import type { Clock } from '../clock'
import { diffSettings, getSetting, logSettingChanges, setSetting, SettingsInvalidError, type Db, type SettingChange } from '../db'
import { localDate, startOfLocalDay } from './days'

/** 字段的绝对下限（开发模式）；正式模式更严，见 safetyConfigProblems */
const MIN_FLOOR = 5
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '时间格式应为 HH:MM')

/** 不带交叉校验的字段定义（部分更新时用 .partial()） */
export const safetyConfigFields = z
  .object({
    /** 两条消息之间的随机间隔（秒） */
    minIntervalSec: z.number().int().min(MIN_FLOOR).max(3600),
    maxIntervalSec: z.number().int().min(MIN_FLOOR).max(7200),
    /** 每日上限（条） */
    dailyLimit: z.number().int().min(1).max(1000),
    /** 允许发送的时间段（本地时间）；end 小于 start 表示跨午夜 */
    windowStart: hhmm,
    windowEnd: hhmm,
    /** 全天可发送：打开后不按时间段拦截；开始 / 结束时间保留，关闭后恢复 */
    windowAllDay: z.boolean(),
    /** 新号预热：开启后前 14 天的每日上限从 10 逐步升到 dailyLimit */
    warmupEnabled: z.boolean(),
    /** 预热开始日期（本地 0 点）；开启时没填就用今天 */
    warmupStartedAt: z.number().int().nullable(),
    /** 每个达人每天最多几条自动消息 */
    perCreatorDailyAuto: z.number().int().min(1).max(50),
    /** 近 N 条新建联用于计算失败率 / 拒绝率 */
    healthSampleSize: z.number().int().min(10).max(500),
    /** 样本数达到这么多才判断 */
    healthMinSamples: z.number().int().min(5).max(500),
    maxFailureRate: z.number().min(0).max(1),
    maxRefusalRate: z.number().min(0).max(1)
  })
  .strict()
export const safetyConfigSchema = safetyConfigFields.refine((c) => c.maxIntervalSec >= c.minIntervalSec, { message: '最大间隔不能小于最小间隔' })
export type SafetyConfig = z.infer<typeof safetyConfigSchema>

export const DEFAULT_SAFETY_CONFIG: SafetyConfig = {
  minIntervalSec: 45,
  maxIntervalSec: 90,
  dailyLimit: 40,
  windowStart: '09:00',
  windowEnd: '20:00',
  windowAllDay: false,
  warmupEnabled: false,
  warmupStartedAt: null,
  perCreatorDailyAuto: 3,
  healthSampleSize: 50,
  healthMinSamples: 20,
  maxFailureRate: 0.2,
  maxRefusalRate: 0.3
}

/** 随机间隔的最小值下限：正式模式 30 秒；开发模式放宽到 5 秒，方便测试。 */
export const MIN_INTERVAL_FLOOR = { production: 30, dev: 5 } as const
export const intervalFloor = (dev: boolean): number => (dev ? MIN_INTERVAL_FLOOR.dev : MIN_INTERVAL_FLOOR.production)

export interface SaveOptions {
  /** 开发模式：随机间隔最小值允许低到 5 秒 */
  dev?: boolean
}

const CONFIG_KEY = 'safety.config'
const STATE_KEY = 'safety.state'

export function getSafetyConfig(db: Db): SafetyConfig {
  const stored = getSetting(db, CONFIG_KEY)
  const merged = { ...DEFAULT_SAFETY_CONFIG, ...(stored && typeof stored === 'object' ? stored : {}) }
  const parsed = safetyConfigSchema.safeParse(merged)
  return parsed.success ? parsed.data : DEFAULT_SAFETY_CONFIG
}

const intIn = (problems: string[], label: string, v: unknown, min: number, max: number, unit = ''): void => {
  if (typeof v !== 'number' || !Number.isInteger(v)) problems.push(`${label}必须是整数`)
  else if (v < min || v > max) problems.push(`${label}应在 ${min}–${max}${unit || ' '}之间`)
}
const rate = (problems: string[], label: string, v: unknown): void => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) problems.push(`${label}应在 0–1 之间`)
}
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

/** 检查设置是否合理，返回全部问题（给人看的文字）；没有问题返回空数组。 */
export function safetyConfigProblems(cfg: Record<keyof SafetyConfig, unknown>, now: number, opts: SaveOptions = {}): string[] {
  const p: string[] = []
  const floor = intervalFloor(opts.dev ?? false)
  const min = cfg.minIntervalSec
  if (typeof min !== 'number' || !Number.isInteger(min)) p.push('随机间隔最小值必须是整数')
  else if (min < floor) p.push(opts.dev ? `随机间隔最小值不能低于 ${floor} 秒` : `正式模式下随机间隔最小值不能低于 ${floor} 秒`)
  else if (min > 3600) p.push('随机间隔最小值不能超过 3600 秒')
  intIn(p, '随机间隔最大值', cfg.maxIntervalSec, MIN_FLOOR, 7200, ' 秒')
  if (typeof cfg.minIntervalSec === 'number' && typeof cfg.maxIntervalSec === 'number' && cfg.maxIntervalSec < cfg.minIntervalSec) {
    p.push('随机间隔最大值不能小于最小值')
  }
  intIn(p, '每日上限', cfg.dailyLimit, 1, 1000, ' 条')
  intIn(p, '每个达人每天最多自动消息数', cfg.perCreatorDailyAuto, 1, 50, ' 条')
  const startOk = typeof cfg.windowStart === 'string' && HHMM.test(cfg.windowStart)
  const endOk = typeof cfg.windowEnd === 'string' && HHMM.test(cfg.windowEnd)
  if (!startOk) p.push('允许发送的开始时间应为 HH:MM')
  if (!endOk) p.push('允许发送的结束时间应为 HH:MM')
  if (typeof cfg.windowAllDay !== 'boolean') p.push('全天可发送开关不正确')
  // 全天用开关表示，不用「开始 = 结束」；开关关闭时两者相同仍算错误
  else if (!cfg.windowAllDay && startOk && endOk && cfg.windowStart === cfg.windowEnd) p.push('允许发送的开始和结束时间不能相同')
  if (typeof cfg.warmupEnabled !== 'boolean') p.push('新号预热开关不正确')
  if (cfg.warmupStartedAt !== null && (typeof cfg.warmupStartedAt !== 'number' || !Number.isInteger(cfg.warmupStartedAt))) p.push('预热开始日期不正确')
  else if (typeof cfg.warmupStartedAt === 'number' && cfg.warmupStartedAt > now) p.push('预热开始日期不能晚于今天')
  intIn(p, '失败率样本数', cfg.healthSampleSize, 10, 500)
  intIn(p, '最少样本数', cfg.healthMinSamples, 5, 500)
  rate(p, '失败率阈值', cfg.maxFailureRate)
  rate(p, '拒绝率阈值', cfg.maxRefusalRate)
  return p
}

const pct = (v: unknown): string => (typeof v === 'number' ? `${Math.round(v * 100)}%` : String(v))
export const SAFETY_LABELS: Partial<Record<keyof SafetyConfig, string>> = {
  minIntervalSec: '随机间隔最小值',
  maxIntervalSec: '随机间隔最大值',
  dailyLimit: '每日上限',
  windowStart: '允许发送开始时间',
  windowEnd: '允许发送结束时间',
  windowAllDay: '全天可发送',
  warmupEnabled: '新号预热',
  warmupStartedAt: '预热开始日期',
  perCreatorDailyAuto: '每个达人每天最多自动消息数',
  healthSampleSize: '失败率样本数',
  healthMinSamples: '最少样本数',
  maxFailureRate: '失败率阈值',
  maxRefusalRate: '拒绝率阈值'
}
const formatSafety = (field: keyof SafetyConfig, v: unknown): string => {
  if (field === 'warmupEnabled' || field === 'windowAllDay') return v ? '开' : '关'
  if (field === 'warmupStartedAt') return typeof v === 'number' ? localDate(v) : '无'
  if (field === 'maxFailureRate' || field === 'maxRefusalRate') return pct(v)
  if (field === 'minIntervalSec' || field === 'maxIntervalSec') return `${String(v)} 秒`
  return String(v)
}

export interface SaveResult<T> {
  config: T
  changes: SettingChange[]
}

/**
 * 保存设置（部分字段），立即生效：发件箱每次发送前都重新读取。
 * 不合理时抛 SettingsInvalidError，不保存。每项修改都写进设置修改记录。
 * 开启预热没给开始日期时用今天；关闭预热时清掉开始日期。
 * 随机间隔改小时，已经定下的「下一条最早时间」按新的最大值收紧。
 */
export function saveSafetyConfig(db: Db, clock: Clock, patch: Partial<SafetyConfig>, opts: SaveOptions = {}): SaveResult<SafetyConfig> {
  const now = clock.now()
  const current = getSafetyConfig(db)
  const merged: SafetyConfig = { ...current, ...patch }
  if (merged.warmupEnabled && merged.warmupStartedAt === null) merged.warmupStartedAt = startOfLocalDay(now)
  if (merged.warmupStartedAt !== null && typeof merged.warmupStartedAt === 'number') merged.warmupStartedAt = startOfLocalDay(merged.warmupStartedAt)
  if (!merged.warmupEnabled) merged.warmupStartedAt = null
  const problems = safetyConfigProblems(merged, now, opts)
  if (problems.length > 0) throw new SettingsInvalidError(problems)
  const next = safetyConfigSchema.parse(merged)
  setSetting(db, clock, CONFIG_KEY, next)
  const changes = diffSettings('发送节奏与安全', current, next, SAFETY_LABELS, formatSafety)
  logSettingChanges(db, clock, changes)
  const state = getSafetyState(db)
  if (next.maxIntervalSec < current.maxIntervalSec && state.nextAllowedAt !== null && state.nextAllowedAt > now) {
    const last = (db.prepare('SELECT MAX(at) AS at FROM safety_log').get() as { at: number | null }).at
    if (last !== null) setSafetyState(db, clock, { nextAllowedAt: Math.min(state.nextAllowedAt, last + next.maxIntervalSec * 1000) })
  }
  return { config: next, changes }
}

export interface SafetyState {
  stopped: boolean
  stopReason: string | null
  stoppedAt: number | null
  /** 上一次判断时是否处于「上限减半」（用于只在变化时通知） */
  throttled: boolean
  /** 随机间隔：在这之前不发下一条 */
  nextAllowedAt: number | null
}

const DEFAULT_STATE: SafetyState = { stopped: false, stopReason: null, stoppedAt: null, throttled: false, nextAllowedAt: null }

export function getSafetyState(db: Db): SafetyState {
  const stored = getSetting(db, STATE_KEY)
  return { ...DEFAULT_STATE, ...(stored && typeof stored === 'object' ? (stored as Partial<SafetyState>) : {}) }
}

export function setSafetyState(db: Db, clock: Clock, patch: Partial<SafetyState>): SafetyState {
  const next = { ...getSafetyState(db), ...patch }
  setSetting(db, clock, STATE_KEY, next)
  return next
}
