/**
 * 流程设置：存在 settings 表的 flow.settings（通过 db 的 getSetting / setSetting）。每次用时重新读取，保存后立即生效。
 * 关键词默认值只是通用的说法（不含任何品牌话术），设置里可编辑。
 */
import type { Clock } from '../clock'
import { diffSettings, getSetting, logSettingChanges, setSetting, SettingsInvalidError, type Db, type SettingChange } from '../db'
import { INTENTS, type Intent } from './intents'

export type EntrySend = 'draft' | 'outbox' | 'off'

export interface FlowSettings {
  /** 自动给主动联系的号码建档 */
  autoCreateInbound: boolean
  /** 进入「资料收集中 / 待验证视频 / 待填表」时：弹出草稿由我确认 / 直接进发件箱 / 不发 */
  entrySend: EntrySend
  /** 人工接管时长（小时） */
  takeoverHours: number
  /** 人工接管改为永久（直到我点「结束接管」） */
  takeoverForever: boolean
  /** 暂不感兴趣时默认多少天后再联系 */
  recontactDays: number
  /** 已寄样时，对方消息里出现这些说法 → 已收货 */
  receivedKeywords: string[]
  /** 明确的退订说法 → 明确拒绝 + 黑名单 */
  unsubscribePhrases: string[]
  /** 每个意向值的含义说明（M4 的 AI 提示词会引用） */
  intentDescriptions: Record<Intent, string>
  /** 我自己的号码（这些号码发来的消息不建档） */
  ownPhones: string[]
}

export const DEFAULT_FLOW_SETTINGS: FlowSettings = {
  autoCreateInbound: true,
  entrySend: 'draft',
  takeoverHours: 24,
  takeoverForever: false,
  recontactDays: 60,
  receivedKeywords: ['received', 'got it', 'got the package', 'it arrived', 'has arrived', 'arrived today', '收到了', '已收到', '到货了'],
  unsubscribePhrases: [
    'stop',
    'unsubscribe',
    "don't contact me",
    'do not contact me',
    "don't message me",
    'do not message me',
    'stop messaging me',
    'stop texting me',
    'leave me alone',
    '别再发了',
    '不要再发了',
    '不要再联系我',
    '别联系我',
    '退订'
  ],
  intentDescriptions: {
    有兴趣: '对方明确表示愿意合作，或主动询问合作细节。',
    犹豫: '对方没有拒绝，但表示要考虑、要看情况或提出顾虑。',
    想要其他产品: '对方对当前产品不感兴趣，但询问或指定了别的产品。',
    暂不感兴趣: '对方表示现在不方便或不需要，但没有说以后也不要联系。',
    明确拒绝: '对方明确表示不合作、不要再联系。',
    无法判断: '信息不足，看不出对方的意图。'
  },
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
  const desc = s.intentDescriptions && typeof s.intentDescriptions === 'object' ? (s.intentDescriptions as Record<string, unknown>) : {}
  return {
    autoCreateInbound: typeof s.autoCreateInbound === 'boolean' ? s.autoCreateInbound : d.autoCreateInbound,
    entrySend: s.entrySend === 'draft' || s.entrySend === 'outbox' || s.entrySend === 'off' ? s.entrySend : d.entrySend,
    takeoverHours: validHours(s.takeoverHours) ? s.takeoverHours : d.takeoverHours,
    takeoverForever: typeof s.takeoverForever === 'boolean' ? s.takeoverForever : d.takeoverForever,
    recontactDays: validDays(s.recontactDays) ? s.recontactDays : d.recontactDays,
    receivedKeywords: strList(s.receivedKeywords) ?? d.receivedKeywords,
    unsubscribePhrases: strList(s.unsubscribePhrases) ?? d.unsubscribePhrases,
    intentDescriptions: Object.fromEntries(
      INTENTS.map((i) => [i, typeof desc[i] === 'string' ? desc[i] : d.intentDescriptions[i]])
    ) as Record<Intent, string>,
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
  if (!validHours(s.takeoverHours)) p.push('人工接管时长应在 0.05–8760 小时之间')
  if (!validDays(s.recontactDays)) p.push('默认再联系天数应是 1–3650 的整数')
  if (s.unsubscribePhrases.length === 0) p.push('退订说法不能为空')
  for (const [label, list] of [['已收货关键词', s.receivedKeywords], ['退订说法', s.unsubscribePhrases], ['我的号码', s.ownPhones]] as const) {
    if (list.length > MAX_LIST) p.push(`${label}最多 ${MAX_LIST} 条`)
    if (list.some((x) => x.length > 100)) p.push(`${label}每条不能超过 100 个字`)
  }
  if (Object.values(s.intentDescriptions).some((x) => x.length > 500)) p.push('意向说明每条不能超过 500 个字')
  return p
}

const LABELS: Partial<Record<keyof FlowSettings, string>> = {
  autoCreateInbound: '自动给主动联系的号码建档',
  entrySend: '进入等待阶段时发送话术',
  takeoverHours: '人工接管时长',
  takeoverForever: '人工接管永久',
  recontactDays: '默认再联系天数',
  receivedKeywords: '已收货关键词',
  unsubscribePhrases: '退订说法',
  intentDescriptions: '意向说明',
  ownPhones: '我的号码'
}
const ENTRY_LABELS: Record<EntrySend, string> = { draft: '弹出草稿由我确认', outbox: '直接进发件箱', off: '不发' }
function format(field: keyof FlowSettings, v: unknown): string {
  if (typeof v === 'boolean') return v ? '开' : '关'
  if (field === 'entrySend') return ENTRY_LABELS[v as EntrySend]
  if (field === 'takeoverHours') return `${String(v)} 小时`
  if (field === 'recontactDays') return `${String(v)} 天`
  if (Array.isArray(v)) return v.join('、')
  if (v && typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/** 保存（部分字段）。不合理时抛 SettingsInvalidError；每项修改写进设置修改记录。 */
export function saveFlowSettings(db: Db, clock: Clock, patch: Partial<FlowSettings>): { config: FlowSettings; changes: SettingChange[] } {
  const current = getFlowSettings(db)
  const merged: FlowSettings = {
    ...current,
    ...patch,
    intentDescriptions: { ...current.intentDescriptions, ...(patch.intentDescriptions ?? {}) }
  }
  merged.receivedKeywords = strList(merged.receivedKeywords) ?? []
  merged.unsubscribePhrases = strList(merged.unsubscribePhrases) ?? []
  merged.ownPhones = (strList(merged.ownPhones) ?? []).map((x) => x.replace(/\D/g, '')).filter((x) => x !== '')
  const problems = flowSettingsProblems(merged)
  if (problems.length > 0) throw new SettingsInvalidError(problems)
  setSetting(db, clock, KEY, merged)
  const changes = diffSettings('流程', current, merged, LABELS, format)
  logSettingChanges(db, clock, changes)
  return { config: merged, changes }
}
