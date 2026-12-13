/**
 * 导入达人：二维表 + 列映射 → 预览 → 写入。按清洗后的号码去重（文件内重复、库里已有都跳过）。
 * 收件地址列一律不导入（样品通过亚马逊寄出，应用里不记录地址）。
 * 映射了飞书表格的「状态 / 意向 / 阶段」任何一列时为「历史数据」导入：按 historyStage 规则得出合作阶段，
 * 标记「来自历史数据」，合作类型默认「TK 视频」，品牌留空。
 */
import { z } from 'zod'
import type { Clock } from '../clock'
import type { Db } from '../db'
import { historyStage } from './history'
import { cleanPhone } from './phone'
import { existingPhones, insertCreator } from './store'
import type { Table } from './table'
import { DEFAULT_COOP_TYPE, STAGES, type CreatorPatch, type Stage } from './types'

export const IMPORT_FIELDS = [
  'ignore',
  'phone',
  'name',
  'tkAccount',
  'followers',
  'country',
  'brand',
  'coopType',
  'stage',
  'note',
  'historyStatus',
  'historyIntent',
  'historyStage'
] as const
export type ImportField = (typeof IMPORT_FIELDS)[number]

export const IMPORT_FIELD_LABELS: Record<ImportField, string> = {
  ignore: '不导入',
  phone: '手机号',
  name: '名字',
  tkAccount: 'TK 账号',
  followers: '粉丝数',
  country: '国家',
  brand: '品牌',
  coopType: '合作类型',
  stage: '合作阶段',
  note: '备注',
  historyStatus: '历史状态（飞书「状态」）',
  historyIntent: '历史意向（飞书「意向」）',
  historyStage: '历史阶段（飞书「阶段」）'
}

const ADDRESS_HEADER = /地址|address|收件|收货|邮编|zip|postcode|postal/i
const DETECT: [ImportField, RegExp][] = [
  ['phone', /^(手机号码?|手机|号码|电话|whatsapp|phone|mobile|tel)/i],
  ['tkAccount', /tk|tiktok|抖音|账号/i],
  ['name', /^(名字|姓名|达人名?|客户名|昵称|name)/i],
  ['followers', /粉丝|followers?/i],
  ['country', /国家|country/i],
  ['brand', /品牌|brand/i],
  ['coopType', /合作类型/],
  ['stage', /合作阶段/],
  ['note', /^(备注|note)/i],
  ['historyStatus', /^(状态|status)$/i],
  ['historyIntent', /^(意向|intent)$/i],
  ['historyStage', /^(阶段|stage)$/i]
]

export const mappingSchema = z.array(z.enum(IMPORT_FIELDS)).max(200)
export type Mapping = ImportField[]

export const isAddressHeader = (h: string): boolean => ADDRESS_HEADER.test(h)

/** 按表头自动识别列；收件地址列固定为「不导入」；同一字段只认第一列。 */
export function detectMapping(header: string[]): Mapping {
  const used = new Set<ImportField>()
  return header.map((h) => {
    const text = h.trim()
    if (!text || isAddressHeader(text)) return 'ignore'
    const hit = DETECT.find(([field, re]) => !used.has(field) && re.test(text))
    if (!hit) return 'ignore'
    used.add(hit[0])
    return hit[0]
  })
}

/** 粉丝数：12,345 / 12.3k / 1.2M / 3.5万 / 1亿 → 整数；认不出返回 null。 */
export function parseFollowers(v: string): number | null {
  const m = /^([\d.,]+)\s*([kKmMwW万亿]?)\+?$/.exec(v.trim())
  if (!m) return null
  const n = Number(m[1]!.replace(/,/g, ''))
  if (!Number.isFinite(n)) return null
  const unit = { k: 1e3, K: 1e3, m: 1e6, M: 1e6, w: 1e4, W: 1e4, 万: 1e4, 亿: 1e8 }[m[2] ?? ''] ?? 1
  return Math.round(n * unit)
}

export type RowStatus = 'new' | 'invalid' | 'duplicate' | 'exists'

export interface PreviewRow {
  /** 文件里的行号（表头是第 1 行） */
  line: number
  rawPhone: string
  phone: string
  status: RowStatus
  reason: string
  fields: CreatorPatch
  /** 得出的合作阶段；需要用户选时为 null */
  stage: Stage | null
  /** 对不上的历史值（标黄） */
  unknown: string | null
  blacklist: boolean
}

export interface ImportPreview {
  history: boolean
  rows: PreviewRow[]
  counts: Record<RowStatus, number> & { needsStage: number }
  /** 被识别为收件地址、不会导入的列 */
  addressColumns: string[]
}

export interface ImportOptions {
  defaultCountryCode?: string
}

const isStage = (v: string): v is Stage => (STAGES as readonly string[]).includes(v)

export function previewImport(db: Db, table: Table, mappingInput: Mapping, options: ImportOptions = {}): ImportPreview {
  const [header = [], ...data] = table
  const mapping = header.map((h, i) => (isAddressHeader(h) ? 'ignore' : (mappingInput[i] ?? 'ignore')))
  const col = (f: ImportField): number => mapping.indexOf(f)
  if (col('phone') < 0) throw new Error('没有选择「手机号」列')
  const history = col('historyStatus') >= 0 || col('historyIntent') >= 0 || col('historyStage') >= 0
  const existing = existingPhones(db)
  const seen = new Set<string>()
  const counts = { new: 0, invalid: 0, duplicate: 0, exists: 0, needsStage: 0 }

  const rows = data.map((cells, i): PreviewRow => {
    const get = (f: ImportField): string => {
      const c = col(f)
      return c >= 0 ? (cells[c] ?? '').trim() : ''
    }
    const rawPhone = get('phone')
    const cleaned = cleanPhone(rawPhone, { defaultCountryCode: options.defaultCountryCode })
    const fields: CreatorPatch = {}
    const notes: string[] = []
    for (const f of ['name', 'tkAccount', 'country', 'brand', 'coopType'] as const) {
      const v = get(f)
      if (v) fields[f] = v.slice(0, 100)
    }
    const followers = get('followers')
    if (followers) {
      const n = parseFollowers(followers)
      if (n === null) notes.push(`粉丝数：${followers}`)
      else fields.followers = n
    }
    let stage: Stage | null = '未联系'
    let unknown: string | null = null
    let blacklist = false
    if (history) {
      const r = historyStage({ status: get('historyStatus'), stage: get('historyStage'), intent: get('historyIntent') })
      stage = r.stage
      unknown = r.unknown
      blacklist = r.blacklist
      notes.push(...r.notes)
      fields.coopType ??= DEFAULT_COOP_TYPE
      fields.fromHistory = true
    }
    const direct = get('stage')
    if (direct && isStage(direct)) {
      stage = direct
      unknown = null
    } else if (direct) notes.push(`原合作阶段：${direct}`)
    const note = [get('note'), ...notes].filter(Boolean).join('\n')
    if (note) fields.note = note.slice(0, 5000)
    if (blacklist) fields.blacklisted = true

    let status: RowStatus = 'new'
    let reason = ''
    if (!cleaned.valid) [status, reason] = ['invalid', cleaned.reason]
    else if (seen.has(cleaned.phone)) [status, reason] = ['duplicate', '文件里重复']
    else if (existing.has(cleaned.phone)) [status, reason] = ['exists', '已有这个达人']
    if (cleaned.valid) seen.add(cleaned.phone)
    counts[status]++
    if (status === 'new' && stage === null) counts.needsStage++
    return { line: i + 2, rawPhone, phone: cleaned.phone, status, reason, fields, stage, unknown, blacklist }
  })
  const addressColumns = header.filter((h) => isAddressHeader(h))
  return { history, rows, counts, addressColumns }
}

export interface ImportResult {
  inserted: number
  skipped: number
}

/**
 * 写入「新」的行。stageChoices：行号 → 用户为标黄的行选的阶段；有标黄的行没选会报错，什么都不写。
 * 选「明确拒绝」的同时加入黑名单。所有导入的达人来源记为「导入」。
 */
export function applyImport(
  db: Db,
  clock: Clock,
  table: Table,
  mapping: Mapping,
  stageChoices: Record<number, string>,
  options: ImportOptions = {}
): ImportResult {
  const preview = previewImport(db, table, mapping, options)
  const missing = preview.rows.filter((r) => r.status === 'new' && r.stage === null && !isStage(stageChoices[r.line] ?? ''))
  if (missing.length > 0) throw new Error(`还有 ${missing.length} 行没选合作阶段（第 ${missing.slice(0, 10).map((r) => r.line).join('、')} 行）`)
  let inserted = 0
  db.transaction(() => {
    for (const r of preview.rows) {
      if (r.status !== 'new') continue
      const stage = r.stage ?? (stageChoices[r.line] as Stage)
      const fields: CreatorPatch = { ...r.fields, stage, source: '导入' }
      if (stage === '明确拒绝') fields.blacklisted = true
      if (insertCreator(db, clock, { phone: r.phone, ...fields })) inserted++
    }
  })()
  return { inserted, skipped: preview.rows.length - inserted }
}
