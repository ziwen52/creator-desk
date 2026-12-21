/**
 * 发件箱的设置：发送模式默认值、过期任务不补发的时限、默认称呼（{客户名} 为空时用）。
 * 登记在设置注册表里（OUTBOX_SETTINGS）；改完立即生效，发件箱每次 tick 都重新读取。
 */
import type { Clock } from '../clock'
import { defineSettings, readSettings, saveSettings, withUnit, type Db, type SettingChange } from '../db'
import { MAX_EXPIRE_HOURS, type OutboxSettings, type SendMode } from './model'

export { MAX_EXPIRE_HOURS, type OutboxSettings }

export const DEFAULT_NAME_KEY = 'templates.defaultName'
const SETTINGS_KEY = 'outbox.settings'

export const DEFAULT_OUTBOX_SETTINGS: OutboxSettings = { defaultMode: 'manual', expireHours: 72, defaultName: 'there' }

const isMode = (v: unknown): v is SendMode => v === 'manual' || v === 'auto'
const validHours = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_EXPIRE_HOURS

export function outboxSettingsProblems(s: Record<keyof OutboxSettings, unknown>): string[] {
  const p: string[] = []
  if (!isMode(s.defaultMode)) p.push('发送模式默认值只能是「人工确认」或「全自动」')
  if (typeof s.expireHours !== 'number' || !Number.isInteger(s.expireHours)) p.push('过期时限必须是整数小时')
  else if (!validHours(s.expireHours)) p.push(`过期时限应在 1–${MAX_EXPIRE_HOURS} 小时之间`)
  if (typeof s.defaultName !== 'string' || s.defaultName.trim() === '') p.push('默认称呼不能为空')
  else if (s.defaultName.trim().length > 50) p.push('默认称呼不能超过 50 个字')
  return p
}

/** 发件箱设置在注册表里的登记。默认称呼存在旧键 templates.defaultName（v0.3 起一直用这个键，不改）。 */
export const OUTBOX_SETTINGS = defineSettings<OutboxSettings>({
  keys: [SETTINGS_KEY, DEFAULT_NAME_KEY],
  scope: '发送节奏与安全',
  page: 'send',
  defaults: DEFAULT_OUTBOX_SETTINGS,
  fields: {
    expireHours: { label: '过期任务不补发的时限', unit: '小时', min: 1, max: MAX_EXPIRE_HOURS, advanced: true, description: '发件箱里的任务过了这么久还没发出（如电脑关着），就不再补发', format: withUnit('小时') },
    defaultMode: {
      label: '发送模式默认值',
      advanced: true,
      input: 'choice',
      choices: [
        { value: 'manual', label: '人工确认' },
        { value: 'auto', label: '全自动' }
      ],
      description: '「发送开场白」时默认选哪种（每次发送前还能改）',
      format: (v) => (v === 'auto' ? '全自动' : '人工确认')
    },
    defaultName: { label: '默认称呼', advanced: true, description: '话术里 {客户名} 为空时用这个称呼', format: String }
  },
  read: (get) => {
    const stored = get(SETTINGS_KEY)
    const s = stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : {}
    const name = get(DEFAULT_NAME_KEY)
    return {
      defaultMode: isMode(s.defaultMode) ? s.defaultMode : DEFAULT_OUTBOX_SETTINGS.defaultMode,
      expireHours: validHours(s.expireHours) ? s.expireHours : DEFAULT_OUTBOX_SETTINGS.expireHours,
      defaultName: typeof name === 'string' && name.trim() !== '' ? name : DEFAULT_OUTBOX_SETTINGS.defaultName
    }
  },
  normalize: (merged) => (typeof merged.defaultName === 'string' ? { ...merged, defaultName: merged.defaultName.trim() } : merged),
  problems: (s) => outboxSettingsProblems(s),
  store: (s) => ({ [SETTINGS_KEY]: { defaultMode: s.defaultMode, expireHours: s.expireHours }, [DEFAULT_NAME_KEY]: s.defaultName })
})

export function getOutboxSettings(db: Db): OutboxSettings {
  return readSettings(db, OUTBOX_SETTINGS)
}

/** 保存（部分字段）。不合理时抛 SettingsInvalidError，不保存；每项修改都写进设置修改记录。 */
export function saveOutboxSettings(db: Db, clock: Clock, patch: Partial<OutboxSettings>): { config: OutboxSettings; changes: SettingChange[] } {
  const { config, changes } = saveSettings(db, clock, OUTBOX_SETTINGS, patch)
  return { config, changes }
}
