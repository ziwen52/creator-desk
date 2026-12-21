/**
 * 设置注册表：每个模块用 defineSettings / defineSetting 登记自己的设置项（键、默认值、中文名称、说明、单位、属于哪一页、是否高级）。
 * 读取（含旧字段兼容）、校验、保存、修改日志都走这里的 readSettings / saveSettings，各模块不再各写一遍。
 * 模块自己的规则（旧数据怎么兼容、什么值不合理、保存前怎么整理）作为回调登记在定义里。
 * 设置页按注册表生成（见 main 的 settings-catalog 和 catalog-view.ts）：v0.7.1 起左侧分页，
 * 每项的页面、小节、输入方式、单位、说明都写在这里，新增设置项只需要登记。
 */
import type { z } from 'zod'
import type { Clock } from '../clock'
import type { Db } from './database'
import { getSetting, setSetting } from './settings'
import { diffSettings, logSettingChanges, SettingsInvalidError, type SettingChange } from './settings-log'

/** 设置页左侧的分页（v0.7.1），按「我要做什么」分；templates 是在「素材库」页里编辑的设置，不在设置页出现 */
export const SETTING_PAGES = {
  ai: 'AI 回复',
  followup: '跟进与提醒',
  send: '发送与安全',
  phones: '号码',
  about: '关于与诊断',
  templates: '素材库'
} as const
export type SettingPage = keyof typeof SETTING_PAGES
/** 设置页左侧显示的分页（顺序即显示顺序） */
export const SETTINGS_TABS = ['ai', 'followup', 'send', 'phones', 'about'] as const satisfies readonly SettingPage[]
export type SettingsTab = (typeof SETTINGS_TABS)[number]

/**
 * 界面上怎么编辑：不写时按默认值推断（布尔 = 开关，数字 = 数字框，字符串 = 文本框，字符串数组 = 一行一个）。
 * percent：存 0–1，界面按百分比显示；custom：由界面的专门组件编辑（widget 写组件名）。
 */
export type SettingInput = 'toggle' | 'number' | 'percent' | 'text' | 'time' | 'date' | 'choice' | 'lines' | 'custom'

/** 一个设置项（界面上的一格） */
export interface SettingField {
  /** 中文名称（修改记录里也用它） */
  label: string
  description?: string
  /** 单位（界面显示用；修改记录的写法由 format 决定） */
  unit?: string
  /** 放在「高级」里 */
  advanced?: boolean
  /** 修改记录里怎么写这个值；不写 = 默认写法（开/关、用「、」连接、数字原样） */
  format?: (value: unknown) => string
  /** 不写进修改记录（例如运行状态） */
  noLog?: boolean
  /** 放在哪一页；不写 = 所在设置组的页（同一组的字段可以分在不同页） */
  page?: SettingPage
  /** 页内的小节（界面按小节排）；不写 = 「其他」 */
  section?: string
  input?: SettingInput
  /** input = custom 时由哪个界面组件编辑（几个字段可以共用一个组件） */
  widget?: string
  /** input = choice 的选项 */
  choices?: readonly { value: string; label: string }[]
  min?: number
  max?: number
  step?: number
  /** 同组另一个字段等于这个值时变灰（例如「全天可发送」打开时时间段变灰） */
  disabledWhen?: { field: string; equals: unknown }
  /** 同组另一个字段等于这个值时才显示 */
  showWhen?: { field: string; equals: unknown }
}

/** 保存时的上下文：当前时间、是否开发模式 */
export interface SettingsContext {
  now: number
  dev: boolean
}

/** 一组设置：一起读、一起保存，存在一个（或几个）settings 键里 */
export interface SettingsGroup<T extends object> {
  readonly kind: 'group'
  /** 存放的键（第一个是主键） */
  readonly keys: readonly string[]
  /** 修改记录里的「范围」 */
  readonly scope: string
  readonly page: SettingPage
  readonly defaults: T
  readonly fields: { readonly [K in keyof T & string]?: SettingField }
  /** 从 settings 表读出来（旧字段兼容、不合法的字段回退默认值）；get 读某个键 */
  readonly read: (get: (key: string) => unknown) => T
  /** 合并修改后、校验前整理（去空格、补默认、类型检查）；可以抛错 */
  readonly normalize?: (merged: T, ctx: SettingsContext) => T
  /** 不合理之处（给人看的文字）；有问题就不保存 */
  readonly problems?: (value: T, ctx: SettingsContext) => string[]
  /** 校验通过后、写入前的最后整理（如去掉多余字段） */
  readonly finalize?: (value: T) => T
  /** 写进哪些键；不写 = 整组写进第一个键 */
  readonly store?: (value: T) => Record<string, unknown>
}

/** 单个值的设置（存在一个键里，保存时不写修改记录） */
export interface ScalarSetting<T> extends SettingField {
  readonly kind: 'scalar'
  readonly key: string
  readonly page: SettingPage
  readonly schema: z.ZodType<T>
  readonly defaultValue: T
}

export type SettingDefinition = SettingsGroup<object> | ScalarSetting<unknown>

export function defineSettings<T extends object>(def: Omit<SettingsGroup<T>, 'kind'>): SettingsGroup<T> {
  return { kind: 'group', ...def }
}

export function defineSetting<T>(def: Omit<ScalarSetting<T>, 'kind'>): ScalarSetting<T> {
  return { kind: 'scalar', ...def }
}

/** 默认的修改记录写法 */
export function formatSettingValue(v: unknown): string {
  if (typeof v === 'boolean') return v ? '开' : '关'
  if (Array.isArray(v)) return v.join('、')
  if (v && typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/** 带单位的写法，如 `24 小时` */
export const withUnit =
  (unit: string) =>
  (v: unknown): string =>
    `${String(v)} ${unit}`

export function readSettings<T extends object>(db: Db, group: SettingsGroup<T>): T {
  return group.read((key) => getSetting(db, key))
}

export interface SaveSettingsResult<T> {
  /** 保存前 */
  previous: T
  config: T
  changes: SettingChange[]
}

/**
 * 保存一组设置（部分字段）：合并 → 整理 → 校验（不合理时抛 SettingsInvalidError，不保存）→ 写入 → 每项修改写进修改记录。
 */
export function saveSettings<T extends object>(
  db: Db,
  clock: Clock,
  group: SettingsGroup<T>,
  patch: Partial<T>,
  opts: { dev?: boolean } = {}
): SaveSettingsResult<T> {
  const ctx: SettingsContext = { now: clock.now(), dev: opts.dev ?? false }
  const previous = readSettings(db, group)
  const merged = { ...previous, ...patch }
  const candidate = group.normalize ? group.normalize(merged, ctx) : merged
  const problems = group.problems?.(candidate, ctx) ?? []
  if (problems.length > 0) throw new SettingsInvalidError(problems)
  const config = group.finalize ? group.finalize(candidate) : candidate
  const stored = group.store ? group.store(config) : { [group.keys[0]!]: config }
  for (const [key, value] of Object.entries(stored)) setSetting(db, clock, key, value)
  const changes = diffSettings(group.scope, previous, config, labelsOf(group), (field, v) => (group.fields[field]?.format ?? formatSettingValue)(v))
  logSettingChanges(db, clock, changes)
  return { previous, config, changes }
}

function labelsOf<T extends object>(group: SettingsGroup<T>): Partial<Record<keyof T & string, string>> {
  const out: Partial<Record<keyof T & string, string>> = {}
  for (const [field, f] of Object.entries(group.fields) as [keyof T & string, SettingField | undefined][]) {
    if (f && !f.noLog) out[field] = f.label
  }
  return out
}

/** 读单个值：没存过或不合法时用默认值 */
export function readValue<T>(db: Db, def: ScalarSetting<T>): T {
  const parsed = def.schema.safeParse(getSetting(db, def.key))
  return parsed.success ? parsed.data : def.defaultValue
}

/** 写单个值（先按 schema 校验） */
export function writeValue<T>(db: Db, clock: Clock, def: ScalarSetting<T>, value: T): T {
  const v = def.schema.parse(value)
  setSetting(db, clock, def.key, v)
  return v
}
