import { z } from 'zod'
import type { Clock } from '../clock'
import { getSetting, setSetting, type Db } from '../db'

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '时间格式应为 HH:MM')

/** 不带交叉校验的字段定义（部分更新时用 .partial()） */
export const safetyConfigFields = z
  .object({
    /** 两条消息之间的随机间隔（秒） */
    minIntervalSec: z.number().int().min(5).max(3600),
    maxIntervalSec: z.number().int().min(5).max(7200),
    /** 每日上限（条） */
    dailyLimit: z.number().int().min(1).max(1000),
    /** 允许发送的时间段（本地时间）；end 小于 start 表示跨午夜 */
    windowStart: hhmm,
    windowEnd: hhmm,
    /** 新号预热：开启后前 14 天的每日上限从 10 逐步升到 dailyLimit */
    warmupEnabled: z.boolean(),
    /** 预热开始时间（开启时自动记下） */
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
  minIntervalSec: 90,
  maxIntervalSec: 240,
  dailyLimit: 40,
  windowStart: '09:00',
  windowEnd: '21:00',
  warmupEnabled: false,
  warmupStartedAt: null,
  perCreatorDailyAuto: 3,
  healthSampleSize: 50,
  healthMinSamples: 20,
  maxFailureRate: 0.2,
  maxRefusalRate: 0.3
}

const CONFIG_KEY = 'safety.config'
const STATE_KEY = 'safety.state'

export function getSafetyConfig(db: Db): SafetyConfig {
  const stored = getSetting(db, CONFIG_KEY)
  const merged = { ...DEFAULT_SAFETY_CONFIG, ...(stored && typeof stored === 'object' ? stored : {}) }
  const parsed = safetyConfigSchema.safeParse(merged)
  return parsed.success ? parsed.data : DEFAULT_SAFETY_CONFIG
}

/** 保存设置（部分字段）。刚开启预热时记下开始时间；关闭时清掉。 */
export function saveSafetyConfig(db: Db, clock: Clock, patch: Partial<SafetyConfig>): SafetyConfig {
  const current = getSafetyConfig(db)
  const next = safetyConfigSchema.parse({ ...current, ...patch })
  if (next.warmupEnabled && !current.warmupEnabled) next.warmupStartedAt = clock.now()
  if (!next.warmupEnabled) next.warmupStartedAt = null
  setSetting(db, clock, CONFIG_KEY, next)
  return next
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
