/**
 * 流程设置：存在 settings 表的 flow.settings（通过 db 的 getSetting / setSetting）。每次用时重新读取，保存后立即生效。
 * 程序不用关键词判断对方回复的意思：收货、拒绝都由我在详情页点按钮。
 */
import type { Clock } from '../clock'
import { diffSettings, getSetting, logSettingChanges, setSetting, SettingsInvalidError, type Db, type SettingChange } from '../db'
export interface FlowSettings {
  /** 自动给主动联系的号码建档 */
  autoCreateInbound: boolean
  /** 人工参与时长（小时）：我手动发消息后，AI 只写草稿的时长，到期回到全局档位 */
  takeoverHours: number
  /** 人工参与直到我点「恢复自动」 */
  takeoverForever: boolean
  /** 「需要你处理」的桌面通知带提示音 */
  attentionSound: boolean
  /** 暂不感兴趣时默认多少天后再联系 */
  recontactDays: number
  /** 我自己的号码（这些号码发来的消息不建档） */
  ownPhones: string[]
}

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

export function getFlowSettings(db: Db): FlowSettings {
  const raw = getSetting(db, KEY)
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

const LABELS: Partial<Record<keyof FlowSettings, string>> = {
  autoCreateInbound: '自动给主动联系的号码建档',
  takeoverHours: '人工参与时长',
  takeoverForever: '人工参与直到我点恢复自动',
  attentionSound: '「需要你处理」提示音',
  recontactDays: '默认再联系天数',
  ownPhones: '我的号码'
}
function format(field: keyof FlowSettings, v: unknown): string {
  if (typeof v === 'boolean') return v ? '开' : '关'
  if (field === 'takeoverHours') return `${String(v)} 小时`
  if (field === 'recontactDays') return `${String(v)} 天`
  if (Array.isArray(v)) return v.join('、')
  if (v && typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/** 保存（部分字段）。不合理时抛 SettingsInvalidError；每项修改写进设置修改记录。 */
export function saveFlowSettings(db: Db, clock: Clock, patch: Partial<FlowSettings>): { config: FlowSettings; changes: SettingChange[] } {
  const current = getFlowSettings(db)
  const merged: FlowSettings = { ...current, ...patch }
  merged.ownPhones = (strList(merged.ownPhones) ?? []).map((x) => x.replace(/\D/g, '')).filter((x) => x !== '')
  const problems = flowSettingsProblems(merged)
  if (problems.length > 0) throw new SettingsInvalidError(problems)
  const { autoCreateInbound, takeoverHours, takeoverForever, attentionSound, recontactDays, ownPhones } = merged
  setSetting(db, clock, KEY, { autoCreateInbound, takeoverHours, takeoverForever, attentionSound, recontactDays, ownPhones })
  const changes = diffSettings('流程', current, merged, LABELS, format)
  logSettingChanges(db, clock, changes)
  return { config: merged, changes }
}
