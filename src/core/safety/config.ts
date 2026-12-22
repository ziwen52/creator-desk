import type { Clock } from '../clock'
import { defineSettings, getSetting, readSettings, saveSettings, setSetting, withUnit, type Db, type SettingChange } from '../db'
import { localDate, startOfLocalDay } from '../clock'
import { MIN_FLOOR, REPLY_FLOOR, safetyConfigFields, safetyConfigSchema, type SafetyConfig } from './model'

export { safetyConfigFields, safetyConfigSchema, type SafetyConfig }

export const DEFAULT_SAFETY_CONFIG: SafetyConfig = {
  minIntervalSec: 45,
  maxIntervalSec: 90,
  replyMinIntervalSec: 3,
  replyMaxIntervalSec: 8,
  dailyLimit: 40,
  dailyUnlimited: false,
  windowStart: '09:00',
  windowEnd: '20:00',
  windowAllDay: false,
  warmupEnabled: false,
  warmupStartedAt: null,
  perCreatorDailyAuto: 3,
  perCreatorUnlimited: false,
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
  intIn(p, '回复间隔最小值', cfg.replyMinIntervalSec, REPLY_FLOOR, 600, ' 秒')
  intIn(p, '回复间隔最大值', cfg.replyMaxIntervalSec, REPLY_FLOOR, 600, ' 秒')
  if (typeof cfg.replyMinIntervalSec === 'number' && typeof cfg.replyMaxIntervalSec === 'number' && cfg.replyMaxIntervalSec < cfg.replyMinIntervalSec) {
    p.push('回复间隔最大值不能小于最小值')
  }
  intIn(p, '每日上限', cfg.dailyLimit, 1, 1000, ' 条')
  intIn(p, '每个达人每天最多自动消息数', cfg.perCreatorDailyAuto, 1, 50, ' 条')
  if (typeof cfg.dailyUnlimited !== 'boolean') p.push('每日不限开关不正确')
  if (typeof cfg.perCreatorUnlimited !== 'boolean') p.push('自动消息不限开关不正确')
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
const seconds = withUnit('秒')
const onOff = (v: unknown): string => (v ? '开' : '关')

/** 安全阀设置在注册表里的登记 */
export const SAFETY_SETTINGS = defineSettings<SafetyConfig>({
  keys: [CONFIG_KEY],
  scope: '发送节奏与安全',
  page: 'send',
  defaults: DEFAULT_SAFETY_CONFIG,
  // 界面顺序 = 这里的顺序：时间段 → 间隔 → 上限 → 预热；高级里是异常降速
  fields: {
    windowAllDay: { label: '全天可发送', section: 'window', description: '打开后不按时间段拦截；关闭后只在下面的时间段里发送', format: onOff },
    windowStart: { label: '允许发送开始时间', section: 'window', input: 'time', description: '每天从这个时间开始发送', disabledWhen: { field: 'windowAllDay', equals: true }, format: String },
    windowEnd: { label: '允许发送结束时间', section: 'window', input: 'time', description: '到这个时间停止；早于开始时间表示跨午夜', disabledWhen: { field: 'windowAllDay', equals: true }, format: String },
    minIntervalSec: { label: '随机间隔最小值', section: 'pace', unit: '秒', min: MIN_FLOOR, description: '主动消息（开场白、跟进、再次联系）之间至少等这么久；正式版不低于 30 秒', format: seconds },
    maxIntervalSec: { label: '随机间隔最大值', section: 'pace', unit: '秒', description: '主动消息之间最多等这么久，实际在最小值和最大值之间随机', format: seconds },
    replyMinIntervalSec: { label: '回复间隔最小值', section: 'pace', unit: '秒', min: REPLY_FLOOR, max: 600, description: '对方 24 小时内发过消息后，我方回复（草稿、AI 自动回复、临时指令）之间至少等这么久', format: seconds },
    replyMaxIntervalSec: { label: '回复间隔最大值', section: 'pace', unit: '秒', min: REPLY_FLOOR, max: 600, description: '回复之间最多等这么久', format: seconds },
    dailyUnlimited: { label: '每日不限条数', section: 'limits', description: '打开后不按每日上限拦截，新号预热和异常减半也不起作用；时间段、间隔、急停照常。一天发太多有被 WhatsApp 封号的风险', format: onOff },
    dailyLimit: { label: '每日上限', section: 'limits', unit: '条', min: 1, max: 1000, description: '一天最多发多少条（主动消息和回复都算）', disabledWhen: { field: 'dailyUnlimited', equals: true }, format: String },
    perCreatorUnlimited: { label: '同一个人的自动消息不限条数', section: 'limits', description: '打开后 AI 自动回复和自动发送不再按下面的条数拦截', format: onOff },
    perCreatorDailyAuto: {
      label: '每个达人每天最多自动消息数',
      section: 'limits',
      unit: '条',
      min: 1,
      max: 50,
      description: 'AI 自动回复和自动发送都算；到上限后 AI 只写草稿，自动任务顺延到明天（v0.7.1 起和「每位达人每天最多 AI 消息」合并）',
      disabledWhen: { field: 'perCreatorUnlimited', equals: true },
      format: String
    },
    warmupEnabled: { label: '新号预热', section: 'warmup', description: '前 14 天每日上限从 10 条逐步升到设定值', format: onOff },
    warmupStartedAt: {
      label: '预热开始日期',
      section: 'warmup',
      input: 'date',
      description: '不填为今天',
      showWhen: { field: 'warmupEnabled', equals: true },
      format: (v) => (typeof v === 'number' ? localDate(v) : '无')
    },
    maxFailureRate: { label: '失败率阈值', advanced: true, input: 'percent', min: 0, max: 100, step: 5, description: '近期新建联的发送失败率超过这个值，每日上限减半', format: pct },
    maxRefusalRate: { label: '拒绝率阈值', advanced: true, input: 'percent', min: 0, max: 100, step: 5, description: '近期新建联被拒绝的比例超过这个值，每日上限减半', format: pct },
    healthSampleSize: { label: '失败率样本数', advanced: true, unit: '条', min: 10, max: 500, description: '按最近多少条新建联算失败率和拒绝率', format: String },
    healthMinSamples: { label: '最少样本数', advanced: true, unit: '条', min: 5, max: 500, description: '样本不到这么多条时不降速', format: String }
  },
  read: (get) => {
    const stored = get(CONFIG_KEY)
    const merged = { ...DEFAULT_SAFETY_CONFIG, ...(stored && typeof stored === 'object' ? stored : {}) }
    const parsed = safetyConfigSchema.safeParse(merged)
    return parsed.success ? parsed.data : DEFAULT_SAFETY_CONFIG
  },
  // 开启预热没给开始日期时用今天；关闭预热时清掉开始日期
  normalize: (merged, { now }) => {
    const m = { ...merged }
    if (m.warmupEnabled && m.warmupStartedAt === null) m.warmupStartedAt = startOfLocalDay(now)
    if (m.warmupStartedAt !== null && typeof m.warmupStartedAt === 'number') m.warmupStartedAt = startOfLocalDay(m.warmupStartedAt)
    if (!m.warmupEnabled) m.warmupStartedAt = null
    return m
  },
  problems: (cfg, { now, dev }) => safetyConfigProblems(cfg, now, { dev }),
  finalize: (cfg) => safetyConfigSchema.parse(cfg)
})

/** 修改记录里用的中文名称（从注册表来） */
export const SAFETY_LABELS: Partial<Record<keyof SafetyConfig, string>> = Object.fromEntries(
  Object.entries(SAFETY_SETTINGS.fields).map(([k, f]) => [k, f!.label])
)

export function getSafetyConfig(db: Db): SafetyConfig {
  return readSettings(db, SAFETY_SETTINGS)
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
  const { previous: current, config: next, changes } = saveSettings(db, clock, SAFETY_SETTINGS, patch, { dev: opts.dev ?? false })
  const state = getSafetyState(db)
  if (next.maxIntervalSec < current.maxIntervalSec && state.nextAllowedAt !== null && state.nextAllowedAt > now) {
    const last = (db.prepare('SELECT MAX(at) AS at FROM safety_log').get() as { at: number | null }).at
    if (last !== null) setSafetyState(db, clock, { nextAllowedAt: Math.min(state.nextAllowedAt, last + next.maxIntervalSec * 1000) })
  }
  if (next.replyMaxIntervalSec < current.replyMaxIntervalSec && state.replyNextAllowedAt !== null && state.replyNextAllowedAt > now) {
    const last = (db.prepare('SELECT MAX(at) AS at FROM safety_log').get() as { at: number | null }).at
    if (last !== null) setSafetyState(db, clock, { replyNextAllowedAt: Math.min(state.replyNextAllowedAt, last + next.replyMaxIntervalSec * 1000) })
  }
  return { config: next, changes }
}

export interface SafetyState {
  stopped: boolean
  stopReason: string | null
  stoppedAt: number | null
  /** 上一次判断时是否处于「上限减半」（用于只在变化时通知） */
  throttled: boolean
  /** 随机间隔：在这之前不发下一条主动消息（开场白、跟进、再次联系） */
  nextAllowedAt: number | null
  /** 回复间隔：在这之前不发下一条回复 */
  replyNextAllowedAt: number | null
}

const DEFAULT_STATE: SafetyState = { stopped: false, stopReason: null, stoppedAt: null, throttled: false, nextAllowedAt: null, replyNextAllowedAt: null }

export function getSafetyState(db: Db): SafetyState {
  const stored = getSetting(db, STATE_KEY)
  return { ...DEFAULT_STATE, ...(stored && typeof stored === 'object' ? (stored as Partial<SafetyState>) : {}) }
}

export function setSafetyState(db: Db, clock: Clock, patch: Partial<SafetyState>): SafetyState {
  const next = { ...getSafetyState(db), ...patch }
  setSetting(db, clock, STATE_KEY, next)
  return next
}
