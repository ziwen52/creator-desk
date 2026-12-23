import { z } from 'zod'
import type { Clock } from '../clock'
import type { Db } from '../db'
import { TASK_STATUSES, TASK_STATUS_LABELS, type OutboxTask, type PartState, type SendMode, type TaskKind, type TaskStatus } from './model'
import { initialParts, legacyParts, ownsMessage } from './parts'

export { TASK_STATUSES, TASK_STATUS_LABELS, type OutboxTask, type SendMode, type TaskKind, type TaskStatus }

interface TaskRow {
  id: number
  task_key: string
  kind: TaskKind
  creator_id: number | null
  phone: string
  scheduled_at: number
  body: string
  images: string
  template_id: number | null
  source: string
  mode: SendMode
  status: TaskStatus
  attempts: number
  parts_sent: number
  reason: string | null
  next_try_at: number | null
  sending_at: number | null
  sent_at: number | null
  created_at: number
  updated_at: number
  meta: string | null
  parts: string | null
}

const toTask = (r: TaskRow): OutboxTask => ({
  id: r.id,
  key: r.task_key,
  kind: r.kind,
  creatorId: r.creator_id,
  phone: r.phone,
  scheduledAt: r.scheduled_at,
  body: r.body,
  images: (JSON.parse(r.images) as unknown[]).map(String),
  templateId: r.template_id,
  source: r.source,
  mode: r.mode,
  status: r.status,
  attempts: r.attempts,
  partsSent: r.parts_sent,
  parts: r.parts
    ? (JSON.parse(r.parts) as PartState[])
    : legacyParts({ body: r.body, images: (JSON.parse(r.images) as unknown[]).map(String), partsSent: r.parts_sent }),
  reason: r.reason,
  nextTryAt: r.next_try_at,
  sendingAt: r.sending_at,
  sentAt: r.sent_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  meta: r.meta ? (JSON.parse(r.meta) as Record<string, unknown>) : null
})

export const kindOfKey = (key: string): TaskKind => (key.startsWith('open:') ? 'open' : key.startsWith('follow:') ? 'follow' : 'other')

export const newTaskSchema = z.object({
  key: z.string().min(1).max(200),
  creatorId: z.number().int().nullable().default(null),
  phone: z.string().regex(/^\d{7,15}$/),
  scheduledAt: z.number().int(),
  body: z.string().max(5000),
  images: z.array(z.string()).max(5).default([]),
  templateId: z.number().int().nullable().default(null),
  source: z.string().min(1).max(40),
  mode: z.enum(['auto', 'manual']).default('auto'),
  meta: z.record(z.string(), z.unknown()).nullable().default(null)
})
export type NewTask = z.input<typeof newTaskSchema>

/** 加入发件箱；编号已存在时直接忽略，返回 null。 */
export function enqueue(db: Db, clock: Clock, input: NewTask): OutboxTask | null {
  const t = newTaskSchema.parse(input)
  if (!t.body.trim() && t.images.length === 0) throw new Error('消息内容为空')
  const now = clock.now()
  const res = db
    .prepare(
      `INSERT INTO outbox (task_key, kind, creator_id, phone, scheduled_at, body, images, template_id, source, mode, status, created_at, updated_at, meta, parts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?) ON CONFLICT(task_key) DO NOTHING`
    )
    .run(
      t.key, kindOfKey(t.key), t.creatorId, t.phone, t.scheduledAt, t.body, JSON.stringify(t.images), t.templateId, t.source, t.mode, now, now,
      t.meta ? JSON.stringify(t.meta) : null, JSON.stringify(initialParts(t))
    )
  return res.changes > 0 ? getTask(db, Number(res.lastInsertRowid)) : null
}

const fmtAt = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 因为和 dup 重复而不发的任务：也留一条在发件箱里（已取消，meta.skippedBy），写明和哪条重复；我可以点「重新发送」 */
export function recordSkipped(db: Db, clock: Clock, input: NewTask, dup: OutboxTask, note = ''): OutboxTask {
  return db.transaction(() => {
    let task: OutboxTask | null = null
    for (let n = 1; task === null; n++) task = enqueue(db, clock, { ...input, key: `${input.key}:skip${n}`, meta: { ...(input.meta ?? {}), skippedBy: dup.id } })
    cancelTask(db, clock, task.id, `被跳过：与 #${dup.id}（${dup.key}，${TASK_STATUS_LABELS[dup.status]}，${fmtAt(dup.sentAt ?? dup.createdAt)}）重复${note}`)
    return getTask(db, task.id)!
  })()
}

/**
 * 加入发件箱；编号撞上已有任务时：同一次 AI 调用重复触发 → 就是那条任务；否则留一条「被跳过」的记录，不能悄悄当成已发。
 */
export function enqueueOrSkip(db: Db, clock: Clock, input: NewTask): { task: OutboxTask; skipped: boolean } {
  const task = enqueue(db, clock, input)
  if (task) return { task, skipped: false }
  const dup = getTaskByKey(db, input.key)!
  if (dup.creatorId === (input.creatorId ?? null) && dup.meta?.aiRunId !== undefined && dup.meta.aiRunId === input.meta?.aiRunId) return { task: dup, skipped: false }
  return { task: recordSkipped(db, clock, input, dup), skipped: true }
}

export function getTask(db: Db, id: number): OutboxTask | null {
  const row = db.prepare('SELECT * FROM outbox WHERE id = ?').get(id) as TaskRow | undefined
  return row ? toTask(row) : null
}

export function getTaskByKey(db: Db, key: string): OutboxTask | null {
  const row = db.prepare('SELECT * FROM outbox WHERE task_key = ?').get(key) as TaskRow | undefined
  return row ? toTask(row) : null
}

export function listTasks(db: Db, filter: { statuses?: TaskStatus[]; limit?: number } = {}): OutboxTask[] {
  const statuses = filter.statuses ?? []
  const where = statuses.length ? `WHERE status IN (${statuses.map(() => '?').join(', ')})` : ''
  const rows = db
    .prepare(`SELECT * FROM outbox ${where} ORDER BY CASE status WHEN 'sending' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, scheduled_at DESC, id DESC LIMIT ?`)
    .all(...statuses, filter.limit ?? 1000) as TaskRow[]
  return rows.map(toTask)
}

export function countByStatus(db: Db): Record<TaskStatus, number> {
  const out: Record<TaskStatus, number> = { pending: 0, sending: 0, sent: 0, failed: 0, cancelled: 0 }
  for (const r of db.prepare('SELECT status, COUNT(*) AS n FROM outbox GROUP BY status').all() as { status: TaskStatus; n: number }[]) {
    out[r.status] = r.n
  }
  return out
}

/** 可以由软件发出的待发任务：全自动，或者「人工确认」的我已经点了「确认发送」 */
const SENDABLE = `status = 'pending' AND (mode = 'auto' OR json_extract(meta, '$.confirmedAt') IS NOT NULL)`

/** 到时间、等我点「确认发送」的任务（人工确认模式） */
export function awaitingConfirm(db: Db, now: number): OutboxTask[] {
  const rows = db
    .prepare(`SELECT * FROM outbox WHERE status = 'pending' AND mode = 'manual' AND json_extract(meta, '$.confirmedAt') IS NULL AND scheduled_at <= ? ORDER BY scheduled_at, id`)
    .all(now) as TaskRow[]
  return rows.map(toTask)
}

/** 我点了「确认发送」：之后由软件按正常节奏发出文字和图片。返回是否确认了 */
export function confirmTask(db: Db, clock: Clock, id: number): boolean {
  const now = clock.now()
  const res = db
    .prepare(
      `UPDATE outbox SET meta = json_set(COALESCE(meta, '{}'), '$.confirmedAt', ?), next_try_at = NULL, reason = NULL, updated_at = ?
       WHERE id = ? AND status = 'pending' AND mode = 'manual' AND json_extract(meta, '$.confirmedAt') IS NULL`
    )
    .run(now, now, id)
  return res.changes > 0
}

/** 我点「确认发送」的时间；没确认过（或全自动）返回 null */
export const confirmedAt = (t: Pick<OutboxTask, 'meta'>): number | null => (typeof t.meta?.confirmedAt === 'number' ? t.meta.confirmedAt : null)

/** 下一条到时间的待发任务（按计划时间先后） */
export function nextDue(db: Db, now: number): OutboxTask | null {
  const row = db
    .prepare(
      `SELECT * FROM outbox WHERE ${SENDABLE} AND scheduled_at <= ? AND (next_try_at IS NULL OR next_try_at <= ?)
       ORDER BY scheduled_at, id LIMIT 1`
    )
    .get(now, now) as TaskRow | undefined
  return row ? toTask(row) : null
}

/** 到时间、可以由软件发、但还没发出的任务（在等时间段、每日上限、间隔、连接……），原因写在 reason 里 */
export function waitingTasks(db: Db, now: number): OutboxTask[] {
  return (db.prepare(`SELECT * FROM outbox WHERE ${SENDABLE} AND scheduled_at <= ? ORDER BY scheduled_at, id`).all(now) as TaskRow[]).map(toTask)
}

/** 被安全阀拦住时，把原因写到所有在等的任务上（不然点了发送却看不出为什么没发）。返回改了几条 */
export function noteWaiting(db: Db, clock: Clock, reason: string): number {
  const now = clock.now()
  return db.prepare(`UPDATE outbox SET reason = ?, updated_at = ? WHERE ${SENDABLE} AND scheduled_at <= ? AND next_try_at IS NULL AND reason IS NOT ?`).run(reason, now, now, reason).changes
}

/** 「每个达人每天上限」顺延到明天、还没试过发送的任务，改回现在就能发（我把上限设成不限之后） */
export function releaseDeferred(db: Db, clock: Clock): void {
  db.prepare(`UPDATE outbox SET next_try_at = NULL, reason = NULL, updated_at = ? WHERE status = 'pending' AND attempts = 0 AND next_try_at IS NOT NULL`).run(clock.now())
}

/** 最早一条待发任务可以发的时间（计划时间和重试时间取较晚的）；没有待发任务返回 null */
export function earliestPendingAt(db: Db): number | null {
  const row = db
    .prepare(`SELECT MIN(MAX(scheduled_at, COALESCE(next_try_at, 0))) AS at FROM outbox WHERE ${SENDABLE}`)
    .get() as { at: number | null }
  return row.at
}

export function tasksWithStatus(db: Db, status: TaskStatus): OutboxTask[] {
  return (db.prepare('SELECT * FROM outbox WHERE status = ? ORDER BY id').all(status) as TaskRow[]).map(toTask)
}

/** 计划时间早于 before 的待发任务（过期判断用） */
export function pendingBefore(db: Db, before: number): OutboxTask[] {
  return (db.prepare(`SELECT * FROM outbox WHERE status = 'pending' AND scheduled_at < ? ORDER BY id`).all(before) as TaskRow[]).map(toTask)
}

type Patch = Partial<{
  status: TaskStatus
  attempts: number
  partsSent: number
  reason: string | null
  nextTryAt: number | null
  sendingAt: number | null
  sentAt: number | null
  parts: PartState[]
}>

const COLS: Record<keyof Patch, string> = {
  status: 'status',
  attempts: 'attempts',
  partsSent: 'parts_sent',
  reason: 'reason',
  nextTryAt: 'next_try_at',
  sendingAt: 'sending_at',
  sentAt: 'sent_at',
  parts: 'parts'
}

export function updateTask(db: Db, clock: Clock, id: number, patch: Patch): void {
  const keys = Object.keys(patch) as (keyof Patch)[]
  if (keys.length === 0) return
  db.prepare(`UPDATE outbox SET ${keys.map((k) => `${COLS[k]} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(
    ...keys.map((k) => (k === 'parts' ? JSON.stringify(patch.parts) : (patch[k] ?? null))),
    clock.now(),
    id
  )
}

/** 编号以 prefix 开头的任务（流程引擎判断某一轮发没发过） */
export function tasksByKeyPrefix(db: Db, prefix: string): OutboxTask[] {
  const like = `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  return (db.prepare(`SELECT * FROM outbox WHERE task_key LIKE ? ESCAPE '\\' ORDER BY id`).all(like) as TaskRow[]).map(toTask)
}

/** 这位达人已经收到（或正在等发）这条素材的任务。号码也要对上：旧版本删掉达人后 ID 会分给别人 */
export function templateTaskFor(db: Db, creator: { id: number; phone: string }, templateId: number): OutboxTask | null {
  const row = db
    .prepare(`SELECT * FROM outbox WHERE creator_id = ? AND phone = ? AND template_id = ? AND status IN ('pending', 'sending', 'sent') ORDER BY id DESC LIMIT 1`)
    .get(creator.id, creator.phone, templateId) as TaskRow | undefined
  return row ? toTask(row) : null
}

/** 这位达人建档之后的开场白任务（不管什么状态）：重复点「发送开场白」不会重复加 */
export function openerTaskFor(db: Db, creator: { id: number; createdAt: number }): OutboxTask | null {
  const row = db.prepare(`SELECT * FROM outbox WHERE creator_id = ? AND kind = 'open' AND created_at >= ? ORDER BY id DESC LIMIT 1`).get(creator.id, creator.createdAt) as TaskRow | undefined
  return row ? toTask(row) : null
}

/** 任务属于流程的这一步：编号就是它（旧版本），或后面带着 AI 调用编号（step:r57.xxx:0） */
export const isStepTask = (taskKey: string, step: string): boolean => taskKey === step || taskKey.startsWith(`${step}:r`)

/**
 * 取消这位达人还没发（待发）的任务。prefixes 为空 = 全部；否则只取消编号以其中之一开头的。
 * 「发送中」的不动（可能已经发出，由发件箱核对）。返回取消的条数。
 */
export function cancelPendingFor(db: Db, clock: Clock, creatorId: number, reason: string, prefixes: readonly string[] = []): number {
  const rows = db.prepare(`SELECT id, task_key FROM outbox WHERE creator_id = ? AND status = 'pending'`).all(creatorId) as { id: number; task_key: string }[]
  let n = 0
  for (const r of rows) {
    if (prefixes.length > 0 && !prefixes.some((p) => r.task_key.startsWith(p))) continue
    if (cancelTask(db, clock, r.id, reason)) n++
  }
  return n
}

/** 我在界面上明确点了发送的任务（「发产品图」「选话术发送」）：人工参与期间、历史达人也照常发 */
export const isExplicitKey = (key: string): boolean => key.startsWith('product:') || key.startsWith('manual:')

/** 取消还没发的任务（待发 / 发送中），返回是否取消了。 */
export function cancelTask(db: Db, clock: Clock, id: number, reason: string): boolean {
  const res = db
    .prepare(`UPDATE outbox SET status = 'cancelled', reason = ?, next_try_at = NULL, updated_at = ? WHERE id = ? AND status IN ('pending', 'sending')`)
    .run(reason, clock.now(), id)
  return res.changes > 0
}

/**
 * 把失败 / 已取消的任务重新排队：立即发送；计划时间和创建时间都改成现在
 * （过期从现在算；「对方在任务创建后回复过」也从现在算，因为是我确认要重发的）。
 * 已经发出的部分（比如文字）保留，只补发没发出的部分（比如失败的图片）。
 */
export function requeueTask(db: Db, clock: Clock, id: number): boolean {
  const now = clock.now()
  const task = getTask(db, id)
  // 达人已删除的任务只留作记录，不能再发
  if (!task || task.meta?.deletedCreatorId !== undefined) return false
  const parts = task.parts.map((p) => (p.status === 'failed' ? { ...p, status: 'pending' as const, reason: null } : p))
  const res = db
    .prepare(
      `UPDATE outbox SET status = 'pending', reason = NULL, attempts = 0, next_try_at = NULL, scheduled_at = ?, created_at = ?, updated_at = ?, parts = ?
       WHERE id = ? AND status IN ('failed', 'cancelled')`
    )
    .run(now, now, now, JSON.stringify(parts), id)
  return res.changes > 0
}

/** 这位达人的全部任务（新的在后） */
export function tasksOfCreator(db: Db, creatorId: number): OutboxTask[] {
  return (db.prepare('SELECT * FROM outbox WHERE creator_id = ? ORDER BY id').all(creatorId) as TaskRow[]).map(toTask)
}

/** 这个号码最近改动过的任务（新的在前） */
export function recentTasksForPhone(db: Db, phone: string, since: number): OutboxTask[] {
  return (db.prepare('SELECT * FROM outbox WHERE phone = ? AND updated_at >= ? ORDER BY id DESC LIMIT 50').all(phone, since) as TaskRow[]).map(toTask)
}

/** 这条「自己发出的消息」是本应用发件箱发送（或发送失败）留下的：返回那条任务，否则 null */
export function ownTaskForMessage(db: Db, msg: { phone: string; waId: string; at: number; type: string; text: string }): OutboxTask | null {
  return recentTasksForPhone(db, msg.phone, msg.at - 24 * 3_600_000).find((t) => ownsMessage(t.parts, msg)) ?? null
}

/** 合并记录：把一位达人的发件箱任务（含已发记录）移到另一位名下，并改成真实手机号。 */
export function moveTasks(db: Db, fromId: number, toId: number, phone: string): number {
  return db.prepare('UPDATE outbox SET creator_id = ?, phone = ? WHERE creator_id = ?').run(toId, phone, fromId).changes
}
