/**
 * 发件箱的设置：发送模式默认值、过期任务不补发的时限、默认称呼（{客户名} 为空时用）。
 * 存在 settings 表（通过 db 的 getSetting / setSetting）；改完立即生效，发件箱每次 tick 都重新读取。
 */
import type { Clock } from '../clock'
import { diffSettings, getSetting, logSettingChanges, setSetting, SettingsInvalidError, type Db, type SettingChange } from '../db'
import type { SendMode } from './store'

export const DEFAULT_NAME_KEY = 'templates.defaultName'
const SETTINGS_KEY = 'outbox.settings'

export interface OutboxSettings {
  /** 「发送开场白」默认选中的模式 */
  defaultMode: SendMode
  /** 计划时间超过这么多小时还没发的任务改为已取消，不补发 */
  expireHours: number
  /** {客户名} 为空时使用的称呼 */
  defaultName: string
}

export const DEFAULT_OUTBOX_SETTINGS: OutboxSettings = { defaultMode: 'manual', expireHours: 72, defaultName: 'there' }
export const MAX_EXPIRE_HOURS = 720

const isMode = (v: unknown): v is SendMode => v === 'manual' || v === 'auto'
const validHours = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_EXPIRE_HOURS

export function getOutboxSettings(db: Db): OutboxSettings {
  const stored = getSetting(db, SETTINGS_KEY)
  const s = stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : {}
  const name = getSetting(db, DEFAULT_NAME_KEY)
  return {
    defaultMode: isMode(s.defaultMode) ? s.defaultMode : DEFAULT_OUTBOX_SETTINGS.defaultMode,
    expireHours: validHours(s.expireHours) ? s.expireHours : DEFAULT_OUTBOX_SETTINGS.expireHours,
    defaultName: typeof name === 'string' && name.trim() !== '' ? name : DEFAULT_OUTBOX_SETTINGS.defaultName
  }
}

export function outboxSettingsProblems(s: Record<keyof OutboxSettings, unknown>): string[] {
  const p: string[] = []
  if (!isMode(s.defaultMode)) p.push('发送模式默认值只能是「人工确认」或「全自动」')
  if (typeof s.expireHours !== 'number' || !Number.isInteger(s.expireHours)) p.push('过期时限必须是整数小时')
  else if (!validHours(s.expireHours)) p.push(`过期时限应在 1–${MAX_EXPIRE_HOURS} 小时之间`)
  if (typeof s.defaultName !== 'string' || s.defaultName.trim() === '') p.push('默认称呼不能为空')
  else if (s.defaultName.trim().length > 50) p.push('默认称呼不能超过 50 个字')
  return p
}

const LABELS: Record<keyof OutboxSettings, string> = {
  defaultMode: '发送模式默认值',
  expireHours: '过期任务不补发的时限',
  defaultName: '默认称呼'
}
const format = (field: keyof OutboxSettings, v: unknown): string => {
  if (field === 'defaultMode') return v === 'auto' ? '全自动' : '人工确认'
  if (field === 'expireHours') return `${String(v)} 小时`
  return String(v)
}

/** 保存（部分字段）。不合理时抛 SettingsInvalidError，不保存；每项修改都写进设置修改记录。 */
export function saveOutboxSettings(db: Db, clock: Clock, patch: Partial<OutboxSettings>): { config: OutboxSettings; changes: SettingChange[] } {
  const current = getOutboxSettings(db)
  const merged = { ...current, ...patch }
  if (typeof merged.defaultName === 'string') merged.defaultName = merged.defaultName.trim()
  const problems = outboxSettingsProblems(merged)
  if (problems.length > 0) throw new SettingsInvalidError(problems)
  setSetting(db, clock, SETTINGS_KEY, { defaultMode: merged.defaultMode, expireHours: merged.expireHours })
  setSetting(db, clock, DEFAULT_NAME_KEY, merged.defaultName)
  const changes = diffSettings('发送节奏与安全', current, merged, LABELS, format)
  logSettingChanges(db, clock, changes)
  return { config: merged, changes }
}
