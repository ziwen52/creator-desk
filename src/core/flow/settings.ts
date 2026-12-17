/**
 * 流程设置：存在 settings 表的 flow.settings，登记在设置注册表里（FLOW_SETTINGS）。每次用时重新读取，保存后立即生效。
 * 程序不用关键词判断对方回复的意思：收货、拒绝都由我在详情页点按钮。
 */
import type { Clock } from '../clock'
import { defineSettings, readSettings, saveSettings, withUnit, type Db, type SettingChange } from '../db'
import { type FlowSettings } from './model'

export { type FlowSettings }
export const DEFAULT_FLOW_SETTINGS: FlowSettings = {
  autoCreateInbound: true,
  takeoverHours: 24,
  takeoverForever: false,
  attentionSound: true,
  recontactDays: 60,
  ownPhones: []
}

const KEY = 'flow.settings'
const MAX_LIST = 100

const strList = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.map((x) => x.trim()).filter((x) => x !== '') : null

function readFlowSettings(raw: unknown): FlowSettings {
  const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const d = DEFAULT_FLOW_SETTINGS
  return {
    autoCreateInbound: typeof s.autoCreateInbound === 'boolean' ? s.autoCreateInbound : d.autoCreateInbound,
    takeoverHours: validHours(s.takeoverHours) ? s.takeoverHours : d.takeoverHours,
    takeoverForever: typeof s.takeoverForever === 'boolean' ? s.takeoverForever : d.takeoverForever,
    attentionSound: typeof s.attentionSound === 'boolean' ? s.attentionSound : d.attentionSound,
    recontactDays: validDays(s.recontactDays) ? s.recontactDays : d.recontactDays,
    ownPhones: (strList(s.ownPhones) ?? d.ownPhones).map((p) => p.replace(/\D/g, '')).filter((p) => p !== '')
  }
}

function validHours(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0.05 && v <= 24 * 365
}
function validDays(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 3650
}

export function flowSettingsProblems(s: FlowSettings): string[] {
  const p: string[] = []
  if (!validHours(s.takeoverHours)) p.push('人工参与时长应在 0.05–8760 小时之间')
  if (!validDays(s.recontactDays)) p.push('默认再联系天数应是 1–3650 的整数')
  if (s.ownPhones.length > MAX_LIST) p.push(`我的号码最多 ${MAX_LIST} 条`)
  if (s.ownPhones.some((x) => x.length > 20)) p.push('我的号码每条不能超过 20 位')
  return p
}

/** 流程设置在注册表里的登记：中文名称、单位、旧数据兼容、校验 */
export const FLOW_SETTINGS = defineSettings<FlowSettings>({
  keys: [KEY],
  scope: '流程',
  page: 'flow',
  defaults: DEFAULT_FLOW_SETTINGS,
  fields: {
    autoCreateInbound: { label: '自动给主动联系的号码建档' },
    takeoverHours: { label: '人工参与时长', unit: '小时', format: withUnit('小时') },
    takeoverForever: { label: '人工参与直到我点恢复自动' },
    attentionSound: { label: '「需要你处理」提示音' },
    recontactDays: { label: '默认再联系天数', unit: '天', format: withUnit('天') },
    ownPhones: { label: '我的号码', advanced: true }
  },
  read: (get) => readFlowSettings(get(KEY)),
  normalize: (merged) => ({ ...merged, ownPhones: (strList(merged.ownPhones) ?? []).map((x) => x.replace(/\D/g, '')).filter((x) => x !== '') }),
  problems: (s) => flowSettingsProblems(s),
  store: ({ autoCreateInbound, takeoverHours, takeoverForever, attentionSound, recontactDays, ownPhones }) => ({
    [KEY]: { autoCreateInbound, takeoverHours, takeoverForever, attentionSound, recontactDays, ownPhones }
  })
})

export function getFlowSettings(db: Db): FlowSettings {
  return readSettings(db, FLOW_SETTINGS)
}

/** 保存（部分字段）。不合理时抛 SettingsInvalidError；每项修改写进设置修改记录。 */
export function saveFlowSettings(db: Db, clock: Clock, patch: Partial<FlowSettings>): { config: FlowSettings; changes: SettingChange[] } {
  const { config, changes } = saveSettings(db, clock, FLOW_SETTINGS, patch)
  return { config, changes }
}
