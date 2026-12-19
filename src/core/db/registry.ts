/**
 * 设置注册表：每个模块用 defineSettings / defineSetting 登记自己的设置项（键、默认值、中文名称、说明、单位、属于哪一页、是否高级）。
 * 读取（含旧字段兼容）、校验、保存、修改日志都走这里的 readSettings / saveSettings，各模块不再各写一遍。
 * 模块自己的规则（旧数据怎么兼容、什么值不合理、保存前怎么整理）作为回调登记在定义里。
 * v0.6.2 的设置页按注册表生成（见 main 的 settings-catalog）。
 */
import type { z } from 'zod'
import type { Clock } from '../clock'
import type { Db } from './database'
import { getSetting, setSetting } from './settings'
import { diffSettings, logSettingChanges, SettingsInvalidError, type SettingChange } from './settings-log'

/** 设置页上的分区（v0.6.2 整理设置页时用） */
export const SETTING_PAGES = {
  send: '发送节奏与安全',
  flow: '流程',
  ai: 'AI',
  templates: '素材库',
  creators: '达人',
  app: '应用'
} as const
export type SettingPage = keyof typeof SETTING_PAGES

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
