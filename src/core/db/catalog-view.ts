/**
 * 把设置注册表变成设置页要的样子（每一格的页面、小节、输入方式、单位、说明 + 当前值），
 * 以及按页保存：每组只保存改了的字段，整体在一个事务里，任何一组不合理都不保存。
 */
import type { Clock } from '../clock'
import type { Db } from './database'
import type { SettingFieldView, SettingsCatalogView, SettingsPagePatch } from './model'
import { readSettings, readValue, saveSettings, SETTING_PAGES, SETTINGS_TABS, writeValue, type SettingDefinition, type SettingField, type SettingInput } from './registry'
import { listSettingChanges, SettingsInvalidError, type SettingChange } from './settings-log'

/** 设置组编号：组的第一个键，或单个值的键 */
export const settingIdOf = (d: { kind: 'group'; keys: readonly string[] } | { kind: 'scalar'; key: string }): string => (d.kind === 'group' ? d.keys[0]! : d.key)
/** 单个值的设置在界面上的字段名 */
export const SCALAR_FIELD = 'value'

function inferInput(f: SettingField, def: unknown): SettingInput {
  if (f.input) return f.input
  if (typeof def === 'boolean') return 'toggle'
  if (typeof def === 'number') return 'number'
  if (typeof def === 'string') return 'text'
  if (Array.isArray(def) && def.every((x) => typeof x === 'string')) return 'lines'
  return 'custom'
}

function fieldView(group: string, field: string, page: string, f: SettingField, def: unknown): SettingFieldView {
  const input = inferInput(f, def)
  return {
    group,
    field,
    id: `${group}.${field}`,
    page: f.page ?? page,
    section: f.section ?? null,
    label: f.label,
    description: f.description ?? null,
    unit: f.unit ?? (input === 'percent' ? '%' : null),
    advanced: f.advanced ?? false,
    input,
    widget: f.widget ?? null,
    choices: f.choices ? f.choices.map((c) => ({ ...c })) : null,
    min: f.min ?? null,
    max: f.max ?? null,
    step: f.step ?? null,
    disabledWhen: f.disabledWhen ?? null,
    showWhen: f.showWhen ?? null
  }
}

/** 注册表里的每一格（顺序 = 设置组登记顺序，组内按 fields 里写的顺序） */
export function describeSettings(catalog: readonly SettingDefinition[]): SettingFieldView[] {
  return catalog.flatMap((d) => {
    const id = settingIdOf(d)
    if (d.kind === 'scalar') return [fieldView(id, SCALAR_FIELD, d.page, d, d.defaultValue)]
    const defaults = d.defaults as Record<string, unknown>
    const order = [...new Set([...Object.keys(d.fields), ...Object.keys(defaults)])].filter((k) => k in defaults)
    return order.flatMap((k) => {
      const f = d.fields[k as never] as SettingField | undefined
      return f ? [fieldView(id, k, d.page, f, defaults[k])] : []
    })
  })
}

export function readAllSettings(db: Db, catalog: readonly SettingDefinition[]): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  for (const d of catalog) {
    out[settingIdOf(d)] = d.kind === 'group' ? { ...(readSettings(db, d) as Record<string, unknown>) } : { [SCALAR_FIELD]: readValue(db, d) }
  }
  return out
}

export function settingsCatalogView(db: Db, catalog: readonly SettingDefinition[]): SettingsCatalogView {
  return {
    tabs: SETTINGS_TABS.map((id) => ({ id, label: SETTING_PAGES[id] })),
    fields: describeSettings(catalog),
    values: readAllSettings(db, catalog),
    recentChanges: listSettingChanges(db, 10).map(({ id, at, scope, label, from, to }) => ({ id, at, scope, label, from, to }))
  }
}

/**
 * 某一组设置的保存方式：不登记 = 通用的 saveSettings / writeValue。
 * 需要额外动作的组（如安全阀改小间隔时收紧下一条时间）登记自己的 save；after 在整个事务提交后调用。
 */
export interface SettingsSaver {
  save?: (patch: Record<string, unknown>) => SettingChange[]
  after?: () => void
}

/** 按页保存：只认注册表里有的组和字段；任何一组不合理都整体不保存（抛 SettingsInvalidError） */
export function saveSettingsPage(
  db: Db,
  clock: Clock,
  catalog: readonly SettingDefinition[],
  patch: SettingsPagePatch,
  opts: { dev: boolean; savers?: Readonly<Record<string, SettingsSaver>> }
): SettingChange[] {
  const byId = new Map(catalog.map((d) => [settingIdOf(d), d]))
  const problems: string[] = []
  for (const [id, p] of Object.entries(patch)) {
    const d = byId.get(id)
    if (!d) problems.push(`不认识的设置：${id}`)
    else {
      const known = d.kind === 'group' ? Object.keys(d.defaults) : [SCALAR_FIELD]
      for (const k of Object.keys(p)) if (!known.includes(k)) problems.push(`不认识的设置：${id}.${k}`)
    }
  }
  if (problems.length > 0) throw new SettingsInvalidError(problems)
  const touched: string[] = []
  const changes = db.transaction((): SettingChange[] =>
    Object.entries(patch).flatMap(([id, p]) => {
      if (Object.keys(p).length === 0) return []
      touched.push(id)
      const custom = opts.savers?.[id]?.save
      if (custom) return custom(p)
      const d = byId.get(id)!
      if (d.kind === 'group') return saveSettings(db, clock, d, p as never, { dev: opts.dev }).changes
      const parsed = d.schema.safeParse(p[SCALAR_FIELD])
      if (!parsed.success) throw new SettingsInvalidError(parsed.error.issues.map((i) => `${d.label}：${i.message}`))
      writeValue(db, clock, d, parsed.data)
      return []
    })
  )()
  for (const id of touched) opts.savers?.[id]?.after?.()
  return changes
}
