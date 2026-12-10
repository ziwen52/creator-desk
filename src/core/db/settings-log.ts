import type { Clock } from '../clock'
import type { Db } from './database'

/** 一项设置的修改：改了什么、从多少改成多少（都是给人看的文字）。 */
export interface SettingChange {
  scope: string
  field: string
  label: string
  from: string
  to: string
}

export interface SettingChangeRecord extends SettingChange {
  id: number
  at: number
}

/**
 * 比较修改前后的设置，返回变化的项。
 * labels 里没有的字段不比较；format 把值转成给人看的文字。
 */
export function diffSettings<T extends object>(
  scope: string,
  before: T,
  after: T,
  labels: Partial<Record<keyof T & string, string>>,
  format: (field: keyof T & string, value: unknown) => string = (_f, v) => String(v)
): SettingChange[] {
  const changes: SettingChange[] = []
  for (const field of Object.keys(labels) as (keyof T & string)[]) {
    const label = labels[field]
    if (label === undefined) continue
    const from = format(field, before[field])
    const to = format(field, after[field])
    if (from !== to) changes.push({ scope, field, label, from, to })
  }
  return changes
}

export function logSettingChanges(db: Db, clock: Clock, changes: readonly SettingChange[]): void {
  const insert = db.prepare('INSERT INTO settings_log (at, scope, field, label, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?)')
  const now = clock.now()
  for (const c of changes) insert.run(now, c.scope, c.field, c.label, c.from, c.to)
}

/** 最近的修改：新的在前；同一时刻保存的按修改顺序 */
export function listSettingChanges(db: Db, limit = 20): SettingChangeRecord[] {
  const rows = db
    .prepare('SELECT id, at, scope, field, label, old_value, new_value FROM settings_log ORDER BY at DESC, id ASC LIMIT ?')
    .all(limit) as { id: number; at: number; scope: string; field: string; label: string; old_value: string; new_value: string }[]
  return rows.map((r) => ({ id: r.id, at: r.at, scope: r.scope, field: r.field, label: r.label, from: r.old_value, to: r.new_value }))
}

/** 设置不合理时抛出；message 是给人看的、用「；」连起来的全部问题。 */
export class SettingsInvalidError extends Error {
  readonly problems: string[]
  constructor(problems: string[]) {
    super(problems.join('；'))
    this.name = 'SettingsInvalidError'
    this.problems = problems
  }
}
