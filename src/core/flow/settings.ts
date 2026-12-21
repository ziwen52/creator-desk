/**
 * 流程设置：存在 settings 表的 flow.settings，登记在设置注册表里（FLOW_SETTINGS）。每次用时重新读取，保存后立即生效。
 * 程序不用关键词判断对方回复的意思：收货、拒绝都由我在详情页点按钮。
 */
import type { Clock } from '../clock'
import { defineSettings, readSettings, saveSettings, withUnit, type Db, type SettingChange } from '../db'
import { flowSettingsSchema, type FlowSettings } from './model'

export { type FlowSettings }
export const DEFAULT_FLOW_SETTINGS: FlowSettings = {
  autoCreateInbound: true,
  takeoverHours: 24,
  takeoverForever: false,
  attentionSound: true,
  attentionRemindMinutes: 30,
  attentionMaxReminders: 3,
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
  // 先逐项按类型取（类型不对的用默认值），再按各项的范围检查
  const out: Record<string, unknown> = { ...d }
  for (const k of Object.keys(d) as (keyof FlowSettings)[]) {
    if (k in s && flowSettingsSchema.shape[k].safeParse(s[k]).success) out[k] = s[k]
  }
  return {
    ...(out as FlowSettings),
    takeoverHours: validHours(s.takeoverHours) ? s.takeoverHours : d.takeoverHours,
    recontactDays: validDays(s.recontactDays) ? s.recontactDays : d.recontactDays,
    attentionRemindMinutes: validRemindMinutes(s.attentionRemindMinutes) ? s.attentionRemindMinutes : d.attentionRemindMinutes,
    attentionMaxReminders: validMaxReminders(s.attentionMaxReminders) ? s.attentionMaxReminders : d.attentionMaxReminders,
    ownPhones: (strList(s.ownPhones) ?? d.ownPhones).map((p) => p.replace(/\D/g, '')).filter((p) => p !== '')
  }
}

function validHours(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0.05 && v <= 24 * 365
}
function validRemindMinutes(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 5 && v <= 1440
}
function validMaxReminders(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10
}
function validDays(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 3650
}

export function flowSettingsProblems(s: FlowSettings): string[] {
  const p: string[] = []
  if (!validHours(s.takeoverHours)) p.push('人工参与时长应在 0.05–8760 小时之间')
  if (!validDays(s.recontactDays)) p.push('默认再联系天数应是 1–3650 的整数')
  if (!validRemindMinutes(s.attentionRemindMinutes)) p.push('「需要你处理」再提醒间隔应是 5–1440 的整数分钟')
  if (!validMaxReminders(s.attentionMaxReminders)) p.push('「需要你处理」最多再提醒次数应是 0–10 的整数')
  if (s.ownPhones.length > MAX_LIST) p.push(`我的号码最多 ${MAX_LIST} 条`)
  if (s.ownPhones.some((x) => x.length > 20)) p.push('我的号码每条不能超过 20 位')
  return p
}

/** 流程设置在注册表里的登记：中文名称、单位、旧数据兼容、校验 */
export const FLOW_SETTINGS = defineSettings<FlowSettings>({
  keys: [KEY],
  scope: '流程',
  page: 'followup',
  defaults: DEFAULT_FLOW_SETTINGS,
  fields: {
    autoCreateInbound: {
      label: '自动给主动联系的号码建档',
      page: 'phones',
      section: 'own',
      description: '陌生号码主动发消息时自动建档（群聊、广播、频道、我的号码、忽略名单除外）'
    },
    takeoverHours: {
      label: '人工参与时长',
      section: 'takeover',
      unit: '小时',
      min: 0.05,
      max: 8760,
      step: 0.05,
      description: '我手动发消息后 AI 只写草稿，到期回到全局档位；可填小数，0.1 = 6 分钟',
      disabledWhen: { field: 'takeoverForever', equals: true },
      format: withUnit('小时')
    },
    takeoverForever: { label: '人工参与直到我点恢复自动', section: 'takeover', description: '打开后不按时长到期，要我在对话里点「恢复自动」' },
    attentionSound: { label: '「需要你处理」提示音', section: 'attention', description: '「需要你处理」的桌面通知带提示音' },
    attentionRemindMinutes: { label: '「需要你处理」再提醒间隔', section: 'attention', unit: '分钟', min: 5, max: 1440, description: '还没处理时隔多久再弹一次通知', format: withUnit('分钟') },
    attentionMaxReminders: { label: '「需要你处理」最多再提醒', section: 'attention', unit: '次', min: 0, max: 10, description: '第一次通知之后最多再提醒几次；0 = 不再提醒', format: withUnit('次') },
    recontactDays: { label: '默认再联系天数', section: 'recontact', unit: '天', min: 1, max: 3650, description: '标「暂不感兴趣」时，默认多少天后再联系（标的时候还能改）', format: withUnit('天') },
    ownPhones: { label: '我的号码', page: 'phones', section: 'own', input: 'lines', description: '每行一个，这些号码发来的消息不建档' }
  },
  read: (get) => readFlowSettings(get(KEY)),
  normalize: (merged) => ({ ...merged, ownPhones: (strList(merged.ownPhones) ?? []).map((x) => x.replace(/\D/g, '')).filter((x) => x !== '') }),
  problems: (s) => flowSettingsProblems(s),
  // 只存认识的字段（顺序同默认值）
  store: (v) => ({ [KEY]: Object.fromEntries(Object.keys(DEFAULT_FLOW_SETTINGS).map((k) => [k, v[k as keyof FlowSettings]])) })
})

export function getFlowSettings(db: Db): FlowSettings {
  return readSettings(db, FLOW_SETTINGS)
}

/** 保存（部分字段）。不合理时抛 SettingsInvalidError；每项修改写进设置修改记录。 */
export function saveFlowSettings(db: Db, clock: Clock, patch: Partial<FlowSettings>): { config: FlowSettings; changes: SettingChange[] } {
  const { config, changes } = saveSettings(db, clock, FLOW_SETTINGS, patch)
  return { config, changes }
}
