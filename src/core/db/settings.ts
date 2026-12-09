import { z } from 'zod'
import type { Clock } from '../clock'
import type { Db } from './database'

export const settingKeySchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z][a-zA-Z0-9_.-]*$/, '设置项 key 只能包含字母、数字、下划线、点和短横线')

/** settings 表归 db 模块所有，其他模块只能调用这里的函数读写。 */
export function getSetting(db: Db, key: string): unknown {
  const k = settingKeySchema.parse(key)
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(k) as { value: string } | undefined
  return row === undefined ? undefined : (JSON.parse(row.value) as unknown)
}

export function setSetting(db: Db, clock: Clock, key: string, value: unknown): void {
  const k = settingKeySchema.parse(key)
  const json = JSON.stringify(value)
  if (json === undefined) throw new TypeError('设置值必须可以序列化为 JSON')
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(k, json, clock.now())
}
