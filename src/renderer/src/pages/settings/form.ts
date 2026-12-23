/**
 * 设置页的表单状态：每一格的草稿值、已保存的值、哪些改了；其他要一起保存的部分（密钥、流程规则表）。
 * 整个设置页只有一个「保存」：先保存改了的设置（一个事务），再保存其他部分。
 */
import { createContext, useContext, useEffect, useRef } from 'react'
import type { SettingFieldView, SettingsCatalogView } from '../../../../preload/api'

export type Values = Record<string, Record<string, unknown>>

/** 页里除了设置项之外、也要跟着「保存」一起保存的部分 */
export interface SavePart {
  dirty: boolean
  /** 在哪个分区（左侧导航上标出没保存的修改） */
  page?: string
  /** 有几处没保存（显示在保存栏） */
  count?: number
  /** 保存前检查（任何一部分有问题就什么都不保存）；有问题抛错 */
  check?: () => void
  save: () => Promise<void>
  reset: () => void
}

export interface SettingsForm {
  catalog: SettingsCatalogView
  draft: Values
  set: (group: string, field: string, value: unknown) => void
  isDirty: (f: SettingFieldView) => boolean
  registerPart: (id: string, part: SavePart | null) => void
  /** 每次保存成功后加 1：页里自己读的辅助信息（AI 用量、发送状态……）跟着刷新 */
  savedVersion: number
}

/** 当前分区的 id（AI 回复、发送与安全……） */
export const PageIdContext = createContext<string>('')

export const FormContext = createContext<SettingsForm | null>(null)

export function useForm(): SettingsForm {
  const f = useContext(FormContext)
  if (!f) throw new Error('useForm 只能在设置页里用')
  return f
}

/** 某一组设置的草稿值和修改函数（专门组件用） */
export function useGroup(group: string): { values: Record<string, unknown>; set: (field: string, value: unknown) => void } {
  const f = useForm()
  return { values: f.draft[group] ?? {}, set: (field, value) => f.set(group, field, value) }
}

/** 登记一个跟着「保存」一起保存的部分；卸载时取消 */
export function useSavePart(id: string, part: SavePart): void {
  const { registerPart } = useForm()
  const page = useContext(PageIdContext)
  const latest = useRef(part)
  latest.current = part
  useEffect(() => {
    registerPart(id, { page, dirty: part.dirty, count: part.count, check: () => latest.current.check?.(), save: () => latest.current.save(), reset: () => latest.current.reset() })
  }, [id, page, registerPart, part.dirty, part.count])
  useEffect(() => () => registerPart(id, null), [id, registerPart])
}

export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** 改了的字段：设置组 → 字段 → 新值；page 为 null 时是所有分区 */
export function pagePatch(catalog: SettingsCatalogView, draft: Values, page: string | null): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  for (const f of catalog.fields) {
    if (page !== null && f.page !== page) continue
    const v = draft[f.group]?.[f.field]
    if (same(v, catalog.values[f.group]?.[f.field])) continue
    ;(out[f.group] ??= {})[f.field] = v
  }
  return out
}

export const fieldsOn = (catalog: SettingsCatalogView, page: string): SettingFieldView[] => catalog.fields.filter((f) => f.page === page)
