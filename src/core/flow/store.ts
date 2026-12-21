/** flow 自己的表：flow_log（变化记录）、flow_alerts（给我的通知和草稿）、flow_ignored（忽略名单）。 */
import type { Clock } from '../clock'
import type { CreatorPatch } from '../creators'
import type { Db } from '../db'
import { type AlertKind, type DraftPayload, type FlowAlert, type FlowLogEntry, type IgnoredPhone, type LogKind } from './model'

export { type AlertKind, type DraftPayload, type FlowAlert, type FlowLogEntry, type IgnoredPhone, type LogKind }

// ---------- 变化记录 ----------

interface LogRow {
  id: number
  creator_id: number
  at: number
  kind: LogKind
  from_value: string | null
  to_value: string | null
  reason: string
  auto: number
  undo: string | null
  undone_at: number | null
}

const toEntry = (r: LogRow): FlowLogEntry => ({
  id: r.id,
  creatorId: r.creator_id,
  at: r.at,
  kind: r.kind,
  from: r.from_value,
  to: r.to_value,
  reason: r.reason,
  auto: r.auto === 1,
  undoable: r.undo !== null && r.undone_at === null,
  undoneAt: r.undone_at
})

export interface NewLog {
  creatorId: number
  kind: LogKind
  from: string | null
  to: string | null
  reason: string
  auto: boolean
  /** 撤销时恢复的字段；为空表示不能撤销 */
  undo?: CreatorPatch | null
}

export function addLog(db: Db, clock: Clock, e: NewLog): number {
  const res = db
    .prepare('INSERT INTO flow_log (creator_id, at, kind, from_value, to_value, reason, auto, undo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(e.creatorId, clock.now(), e.kind, e.from, e.to, e.reason, e.auto ? 1 : 0, e.undo ? JSON.stringify(e.undo) : null)
  return Number(res.lastInsertRowid)
}

/** 最近的记录，新的在前 */
export function listLog(db: Db, creatorId: number, limit = 10): FlowLogEntry[] {
  return (db.prepare('SELECT * FROM flow_log WHERE creator_id = ? ORDER BY at DESC, id DESC LIMIT ?').all(creatorId, limit) as LogRow[]).map(toEntry)
}

export function getLogWithUndo(db: Db, id: number): { entry: FlowLogEntry; undo: CreatorPatch | null } | null {
  const row = db.prepare('SELECT * FROM flow_log WHERE id = ?').get(id) as LogRow | undefined
  if (!row) return null
  return { entry: toEntry(row), undo: row.undo ? (JSON.parse(row.undo) as CreatorPatch) : null }
}

export function markUndone(db: Db, clock: Clock, id: number): void {
  db.prepare('UPDATE flow_log SET undone_at = ? WHERE id = ?').run(clock.now(), id)
}

// ---------- 通知和草稿 ----------

interface AlertRow {
  id: number
  key: string
  creator_id: number | null
  kind: AlertKind
  title: string
  body: string
  payload: string | null
  created_at: number
  done_at: number | null
  reminders: number
  notified_at: number | null
}

const toAlert = (r: AlertRow): FlowAlert => ({
  id: r.id,
  key: r.key,
  creatorId: r.creator_id,
  kind: r.kind,
  title: r.title,
  body: r.body,
  draft: r.payload ? (JSON.parse(r.payload) as DraftPayload) : null,
  createdAt: r.created_at,
  doneAt: r.done_at,
  reminders: r.reminders,
  notifiedAt: r.notified_at
})

export interface NewAlert {
  key: string
  creatorId: number | null
  kind: AlertKind
  title: string
  body?: string
  draft?: DraftPayload
}

/** 加一条通知；编号已存在时忽略，返回 null。 */
export function addAlert(db: Db, clock: Clock, a: NewAlert): FlowAlert | null {
  const res = db
    .prepare('INSERT INTO flow_alerts (key, creator_id, kind, title, body, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO NOTHING')
    .run(a.key, a.creatorId, a.kind, a.title, a.body ?? '', a.draft ? JSON.stringify(a.draft) : null, clock.now())
  return res.changes > 0 ? getAlert(db, Number(res.lastInsertRowid)) : null
}

export function getAlert(db: Db, id: number): FlowAlert | null {
  const row = db.prepare('SELECT * FROM flow_alerts WHERE id = ?').get(id) as AlertRow | undefined
  return row ? toAlert(row) : null
}

export function alertsByPrefix(db: Db, prefix: string): FlowAlert[] {
  const like = `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  return (db.prepare(`SELECT * FROM flow_alerts WHERE key LIKE ? ESCAPE '\\' ORDER BY id`).all(like) as AlertRow[]).map(toAlert)
}

/** 还没处理的通知；creatorId 给了就只看这位达人的 */
export function listOpenAlerts(db: Db, creatorId?: number): FlowAlert[] {
  const rows = (
    creatorId === undefined
      ? db.prepare('SELECT * FROM flow_alerts WHERE done_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 500').all()
      : db.prepare('SELECT * FROM flow_alerts WHERE done_at IS NULL AND creator_id = ? ORDER BY created_at DESC, id DESC').all(creatorId)
  ) as AlertRow[]
  return rows.map(toAlert)
}

/** 某一类还没处理的通知；creatorId 给了就只看这位达人的 */
export function openAlertsOfKind(db: Db, kind: AlertKind, creatorId?: number): FlowAlert[] {
  const rows =
    creatorId === undefined
      ? db.prepare('SELECT * FROM flow_alerts WHERE kind = ? AND done_at IS NULL ORDER BY created_at DESC, id DESC').all(kind)
      : db.prepare('SELECT * FROM flow_alerts WHERE kind = ? AND done_at IS NULL AND creator_id = ? ORDER BY created_at DESC, id DESC').all(kind, creatorId)
  return (rows as AlertRow[]).map(toAlert)
}

export function countAlertsByPrefix(db: Db, prefix: string): number {
  const like = `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  return (db.prepare(`SELECT COUNT(*) AS n FROM flow_alerts WHERE key LIKE ? ESCAPE '\\'`).get(like) as { n: number }).n
}

/** 改一条通知的标题和内容（同一位达人只保留一条「需要你处理」，原因换成最新的） */
export function updateAlertText(db: Db, id: number, title: string, body: string): void {
  db.prepare('UPDATE flow_alerts SET title = ?, body = ? WHERE id = ?').run(title, body, id)
}

export function markAlertNotified(db: Db, id: number, at: number, reminders: number): void {
  db.prepare('UPDATE flow_alerts SET notified_at = ?, reminders = ? WHERE id = ?').run(at, reminders, id)
}

export function resolveAlert(db: Db, clock: Clock, id: number): boolean {
  return db.prepare('UPDATE flow_alerts SET done_at = ? WHERE id = ? AND done_at IS NULL').run(clock.now(), id).changes > 0
}

export function resolveAlertsFor(db: Db, clock: Clock, creatorId: number, kinds: readonly AlertKind[]): number {
  if (kinds.length === 0) return 0
  return db
    .prepare(`UPDATE flow_alerts SET done_at = ? WHERE creator_id = ? AND done_at IS NULL AND kind IN (${kinds.map(() => '?').join(', ')})`)
    .run(clock.now(), creatorId, ...kinds).changes
}

/** 删除达人时一起删掉这位达人的流程记录和通知 */
/** 合并记录：把一位达人的变化记录和通知移到另一位名下 */
export function moveFlowData(db: Db, fromId: number, toId: number): void {
  db.prepare('UPDATE flow_log SET creator_id = ? WHERE creator_id = ?').run(toId, fromId)
  db.prepare('UPDATE flow_alerts SET creator_id = ? WHERE creator_id = ?').run(toId, fromId)
  db.prepare('DELETE FROM flow_todo WHERE creator_id = ?').run(fromId)
}

export function deleteFlowDataFor(db: Db, creatorId: number): void {
  db.prepare('DELETE FROM flow_log WHERE creator_id = ?').run(creatorId)
  db.prepare('DELETE FROM flow_alerts WHERE creator_id = ?').run(creatorId)
  db.prepare('DELETE FROM flow_todo WHERE creator_id = ?').run(creatorId)
}

// ---------- 待办状态（不用回复、稍后提醒） ----------

export interface TodoState {
  creatorId: number
  dismissedAt: number | null
  snoozeUntil: number | null
}

export function listTodoStates(db: Db): TodoState[] {
  const rows = db.prepare('SELECT creator_id, dismissed_at, snooze_until FROM flow_todo').all() as { creator_id: number; dismissed_at: number | null; snooze_until: number | null }[]
  return rows.map((r) => ({ creatorId: r.creator_id, dismissedAt: r.dismissed_at, snoozeUntil: r.snooze_until }))
}

export function setTodoState(db: Db, creatorId: number, patch: { dismissedAt?: number | null; snoozeUntil?: number | null }): void {
  db.prepare('INSERT INTO flow_todo (creator_id) VALUES (?) ON CONFLICT(creator_id) DO NOTHING').run(creatorId)
  if (patch.dismissedAt !== undefined) db.prepare('UPDATE flow_todo SET dismissed_at = ? WHERE creator_id = ?').run(patch.dismissedAt, creatorId)
  if (patch.snoozeUntil !== undefined) db.prepare('UPDATE flow_todo SET snooze_until = ? WHERE creator_id = ?').run(patch.snoozeUntil, creatorId)
}

// ---------- 忽略名单 ----------

export function addIgnored(db: Db, clock: Clock, phone: string, note: string | null): void {
  db.prepare('INSERT INTO flow_ignored (phone, note, created_at) VALUES (?, ?, ?) ON CONFLICT(phone) DO UPDATE SET note = excluded.note').run(
    phone,
    note,
    clock.now()
  )
}

export function removeIgnored(db: Db, phone: string): boolean {
  return db.prepare('DELETE FROM flow_ignored WHERE phone = ?').run(phone).changes > 0
}

export function isIgnored(db: Db, phone: string): boolean {
  return db.prepare('SELECT 1 FROM flow_ignored WHERE phone = ?').get(phone) !== undefined
}

export function listIgnored(db: Db): IgnoredPhone[] {
  const rows = db.prepare('SELECT phone, note, created_at FROM flow_ignored ORDER BY created_at DESC').all() as {
    phone: string
    note: string | null
    created_at: number
  }[]
  return rows.map((r) => ({ phone: r.phone, note: r.note, createdAt: r.created_at }))
}
