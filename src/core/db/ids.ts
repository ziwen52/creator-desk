import type { Db } from './database'

/** 删掉后 ID 不再重用的表（id_floor 记着用过的最大 ID，删除时由触发器更新） */
export type FloorTable = 'creators' | 'ai_runs' | 'templates'

/**
 * 新记录的 ID：从来没用过的下一个。
 * SQLite 默认会把删掉的最大 ID 再分出去；发件箱任务、通知的编号里有这些 ID，重用就会和旧任务撞上。
 */
export function nextId(db: Db, table: FloorTable): number {
  const row = db
    .prepare(`SELECT MAX(COALESCE((SELECT MAX(id) FROM ${table}), 0), COALESCE((SELECT value FROM id_floor WHERE name = ?), 0)) + 1 AS id`)
    .get(table) as { id: number }
  return row.id
}
