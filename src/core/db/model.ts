/** db 对外的数据结构（只依赖 zod）。 */
import { z } from 'zod'

/** 设置项的键 */
export const settingKeySchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z][a-zA-Z0-9_.-]*$/, '设置项 key 只能包含字母、数字、下划线、点和短横线')

/** 设置页上的一格（由设置注册表生成，经过 IPC 给界面） */
export interface SettingFieldView {
  /** 设置组编号（组的第一个键，或单个值的键） */
  group: string
  /** 组里的字段名；单个值的设置是 value */
  field: string
  /** group.field */
  id: string
  page: string
  section: string | null
  label: string
  description: string | null
  unit: string | null
  advanced: boolean
  input: 'toggle' | 'number' | 'percent' | 'text' | 'time' | 'date' | 'choice' | 'lines' | 'custom'
  widget: string | null
  choices: { value: string; label: string }[] | null
  min: number | null
  max: number | null
  step: number | null
  disabledWhen: { field: string; equals: unknown } | null
  showWhen: { field: string; equals: unknown } | null
}

/** 设置页要的全部内容：分页、每一格、当前值、最近修改 */
export interface SettingsCatalogView {
  tabs: { id: string; label: string }[]
  fields: SettingFieldView[]
  /** 设置组编号 → 字段 → 当前值 */
  values: Record<string, Record<string, unknown>>
  recentChanges: { id: number; at: number; scope: string; label: string; from: string; to: string }[]
}

/** 设置页「保存」提交的修改：设置组编号 → 改了的字段 → 新值 */
export const settingsPagePatchSchema = z.record(z.string().max(100), z.record(z.string().max(60), z.json()))
export type SettingsPagePatch = z.infer<typeof settingsPagePatchSchema>
