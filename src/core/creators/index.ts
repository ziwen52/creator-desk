/** creators：达人资料。creators 表归本模块所有。 */
import type { Clock } from '../clock'
import type { Db } from '../db'

export interface Creator {
  id: number
  phone: string
  name: string | null
  createdAt: number
}

interface CreatorRow {
  id: number
  phone: string
  name: string | null
  created_at: number
}

const toCreator = (r: CreatorRow): Creator => ({ id: r.id, phone: r.phone, name: r.name, createdAt: r.created_at })

/** 新增达人；号码已存在时只在传了名字时更新名字。号码须已用 normalizePhone 整理。 */
export function upsertCreator(db: Db, clock: Clock, phone: string, name: string | null = null): Creator {
  db.prepare(
    `INSERT INTO creators (phone, name, created_at) VALUES (?, ?, ?)
     ON CONFLICT(phone) DO UPDATE SET name = COALESCE(excluded.name, creators.name)`
  ).run(phone, name, clock.now())
  return getCreatorByPhone(db, phone)!
}

export function getCreatorByPhone(db: Db, phone: string): Creator | null {
  const row = db.prepare('SELECT * FROM creators WHERE phone = ?').get(phone) as CreatorRow | undefined
  return row ? toCreator(row) : null
}

export function listCreators(db: Db): Creator[] {
  return (db.prepare('SELECT * FROM creators ORDER BY created_at, id').all() as CreatorRow[]).map(toCreator)
}

/** 号码 → 名字，供界面显示。 */
export function creatorNames(db: Db): Map<string, string> {
  const rows = db.prepare('SELECT phone, name FROM creators WHERE name IS NOT NULL').all() as { phone: string; name: string }[]
  return new Map(rows.map((r) => [r.phone, r.name]))
}
