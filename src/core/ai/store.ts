/** ai 自己的表：ai_runs（每次调用的记录、草稿）、ai_triggers（已经调用过的触发，保证同一条只调用一次）。 */
import type { Clock } from '../clock'
import { nextId, type Db } from '../db'
import type { Suggestion } from './model'
import type { RunTrigger, Tier } from './model'

export type RunStatus = 'running' | 'done' | 'superseded' | 'skipped'
/** applied：草稿只应用了建议、没有回复 */
export type RunOutcome = 'logged' | 'queued' | 'draft' | 'sent' | 'edited' | 'discarded' | 'void' | 'failed' | 'applied'

export interface AiRun {
  id: number
  creatorId: number
  trigger: RunTrigger
  triggerRef: string
  refs: string[]
  info: Record<string, unknown> | null
  status: RunStatus
  tier: Tier
  adapter: string | null
  model: string | null
  durationMs: number | null
  tokensIn: number | null
  tokensOut: number | null
  baselineOn: boolean
  prompt: string | null
  rawOutput: string | null
  parsed: Record<string, unknown> | null
  error: string | null
  blocked: string[]
  actions: string[]
  /** AI 的建议（我确认前不写入资料） */
  suggestions: Suggestion[]
  outcome: RunOutcome | null
  draftText: string | null
  finalText: string | null
  editRatio: number | null
  taskKey: string | null
  stage: string | null
  createdAt: number
  updatedAt: number
  decidedAt: number | null
}

interface RunRow {
  id: number
  creator_id: number
  trigger: RunTrigger
  trigger_ref: string
  refs: string
  info: string | null
  status: RunStatus
  tier: Tier
  adapter: string | null
  model: string | null
  duration_ms: number | null
  tokens_in: number | null
  tokens_out: number | null
  baseline_on: number
  prompt: string | null
  raw_output: string | null
  parsed: string | null
  error: string | null
  blocked: string
  actions: string
  suggestions: string
  outcome: RunOutcome | null
  draft_text: string | null
  final_text: string | null
  edit_ratio: number | null
  task_key: string | null
  stage: string | null
  created_at: number
  updated_at: number
  decided_at: number | null
}

const arr = (s: string): string[] => (JSON.parse(s) as unknown[]).map(String)
const obj = (s: string | null): Record<string, unknown> | null => (s ? (JSON.parse(s) as Record<string, unknown>) : null)

const toRun = (r: RunRow): AiRun => ({
  id: r.id,
  creatorId: r.creator_id,
  trigger: r.trigger,
  triggerRef: r.trigger_ref,
  refs: arr(r.refs),
  info: obj(r.info),
  status: r.status,
  tier: r.tier,
  adapter: r.adapter,
  model: r.model,
  durationMs: r.duration_ms,
  tokensIn: r.tokens_in,
  tokensOut: r.tokens_out,
  baselineOn: r.baseline_on === 1,
  prompt: r.prompt,
  rawOutput: r.raw_output,
  parsed: obj(r.parsed),
  error: r.error,
  blocked: arr(r.blocked),
  actions: arr(r.actions),
  suggestions: JSON.parse(r.suggestions) as Suggestion[],
  outcome: r.outcome,
  draftText: r.draft_text,
  finalText: r.final_text,
  editRatio: r.edit_ratio,
  taskKey: r.task_key,
  stage: r.stage,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  decidedAt: r.decided_at
})

export interface NewRun {
  creatorId: number
  trigger: RunTrigger
  triggerRef: string
  refs: string[]
  info: Record<string, unknown>
  status: RunStatus
  tier: Tier
  baselineOn: boolean
  stage: string
  error?: string | null
  outcome?: RunOutcome | null
}

export function insertRun(db: Db, clock: Clock, r: NewRun): AiRun {
  const now = clock.now()
  const res = db
    .prepare(
      `INSERT INTO ai_runs (id, creator_id, trigger, trigger_ref, refs, info, status, tier, baseline_on, stage, error, outcome, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(nextId(db, 'ai_runs'), r.creatorId, r.trigger, r.triggerRef, JSON.stringify(r.refs), JSON.stringify(r.info), r.status, r.tier, r.baselineOn ? 1 : 0, r.stage, r.error ?? null, r.outcome ?? null, now, now)
  return getRun(db, Number(res.lastInsertRowid))!
}

export function getRun(db: Db, id: number): AiRun | null {
  const row = db.prepare('SELECT * FROM ai_runs WHERE id = ?').get(id) as RunRow | undefined
  return row ? toRun(row) : null
}

export type RunPatch = Partial<{
  info: Record<string, unknown> | null
  status: RunStatus
  tier: Tier
  adapter: string | null
  model: string | null
  durationMs: number | null
  tokensIn: number | null
  tokensOut: number | null
  prompt: string | null
  rawOutput: string | null
  parsed: Record<string, unknown> | null
  error: string | null
  blocked: string[]
  actions: string[]
  suggestions: Suggestion[]
  outcome: RunOutcome | null
  draftText: string | null
  finalText: string | null
  editRatio: number | null
  taskKey: string | null
  decidedAt: number | null
}>

const COLS: Record<keyof RunPatch, string> = {
  info: 'info',
  status: 'status',
  tier: 'tier',
  adapter: 'adapter',
  model: 'model',
  durationMs: 'duration_ms',
  tokensIn: 'tokens_in',
  tokensOut: 'tokens_out',
  prompt: 'prompt',
  rawOutput: 'raw_output',
  parsed: 'parsed',
  error: 'error',
  blocked: 'blocked',
  actions: 'actions',
  suggestions: 'suggestions',
  outcome: 'outcome',
  draftText: 'draft_text',
  finalText: 'final_text',
  editRatio: 'edit_ratio',
  taskKey: 'task_key',
  decidedAt: 'decided_at'
}

export function updateRun(db: Db, clock: Clock, id: number, patch: RunPatch): void {
  const keys = Object.keys(patch) as (keyof RunPatch)[]
  if (keys.length === 0) return
  const val = (k: keyof RunPatch): unknown => {
    const v = patch[k]
    if (k === 'blocked' || k === 'actions' || k === 'suggestions' || k === 'parsed' || k === 'info') return v === null || v === undefined ? (k === 'parsed' || k === 'info' ? null : '[]') : JSON.stringify(v)
    return v ?? null
  }
  db.prepare(`UPDATE ai_runs SET ${keys.map((k) => `${COLS[k]} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map(val), clock.now(), id)
}

// ---------- 触发去重 ----------

/** 认领一批触发编号：返回这次新认领到的（已经被别的调用认领过的不返回） */
export function claimRefs(db: Db, clock: Clock, refs: string[], runId: number): string[] {
  const ins = db.prepare('INSERT INTO ai_triggers (ref, run_id, created_at) VALUES (?, ?, ?) ON CONFLICT(ref) DO NOTHING')
  return refs.filter((r) => ins.run(r, runId, clock.now()).changes > 0)
}

export function refUsed(db: Db, ref: string): boolean {
  return db.prepare('SELECT 1 FROM ai_triggers WHERE ref = ?').get(ref) !== undefined
}

/** 放回触发编号（调用作废时，没处理完的阶段通知要交给下一次调用） */
export function releaseRefs(db: Db, refs: string[]): void {
  const del = db.prepare('DELETE FROM ai_triggers WHERE ref = ?')
  for (const r of refs) del.run(r)
}

/** 认领了这个触发编号的调用 */
export function runForRef(db: Db, ref: string): AiRun | null {
  const row = db.prepare('SELECT r.* FROM ai_triggers t JOIN ai_runs r ON r.id = t.run_id WHERE t.ref = ?').get(ref) as RunRow | undefined
  return row ? toRun(row) : null
}

// ---------- 查询 ----------

export function listRuns(db: Db, filter: { creatorId?: number; limit?: number } = {}): AiRun[] {
  const rows =
    filter.creatorId === undefined
      ? db.prepare('SELECT * FROM ai_runs ORDER BY created_at DESC, id DESC LIMIT ?').all(filter.limit ?? 200)
      : db.prepare('SELECT * FROM ai_runs WHERE creator_id = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(filter.creatorId, filter.limit ?? 50)
  return (rows as RunRow[]).map(toRun)
}

/** 还没处理的草稿 */
export function openDrafts(db: Db, creatorId?: number): AiRun[] {
  const rows =
    creatorId === undefined
      ? db.prepare(`SELECT * FROM ai_runs WHERE outcome = 'draft' ORDER BY created_at, id`).all()
      : db.prepare(`SELECT * FROM ai_runs WHERE outcome = 'draft' AND creator_id = ? ORDER BY created_at, id`).all(creatorId)
  return (rows as RunRow[]).map(toRun)
}

/** 还在显示的影子内容（「AI 会怎么写」） */
export function openShadows(db: Db, creatorId?: number): AiRun[] {
  const q = `SELECT * FROM ai_runs WHERE ${creatorId === undefined ? '' : 'creator_id = ? AND '}tier = 'shadow' AND trigger != 'vision' AND outcome IN ('logged', 'failed')`
  const rows = (creatorId === undefined ? db.prepare(q).all() : db.prepare(q).all(creatorId)) as RunRow[]
  return rows.map(toRun)
}

/** 这位达人还有「等消息发出后应用」的建议的调用 */
export function runsWithQueued(db: Db, creatorId?: number): AiRun[] {
  const q = `SELECT * FROM ai_runs WHERE ${creatorId === undefined ? '' : 'creator_id = ? AND '}suggestions LIKE '%"status":"queued"%' ORDER BY id`
  const rows = (creatorId === undefined ? db.prepare(q).all() : db.prepare(q).all(creatorId)) as RunRow[]
  return rows.map(toRun)
}

/** 已经排进发件箱、还没核对完各部分结果的回复 */
export function runsToSettle(db: Db): AiRun[] {
  const rows = db
    .prepare(`SELECT * FROM ai_runs WHERE outcome IN ('queued', 'sent', 'edited') AND json_extract(info, '$.sends') IS NOT NULL AND json_extract(info, '$.settled') IS NULL ORDER BY id`)
    .all() as RunRow[]
  return rows.map(toRun)
}

/** 从 since 起实际调用模型回复的次数（没调用的 skipped 不算；看图另算） */
export function callsSince(db: Db, since: number): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM ai_runs WHERE created_at >= ? AND status != 'skipped' AND trigger != 'vision'`).get(since) as { n: number }).n
}

/** 从 since 起看图的次数 */
export function visionCallsSince(db: Db, since: number): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM ai_runs WHERE created_at >= ? AND trigger = 'vision' AND status != 'skipped'`).get(since) as { n: number }).n
}

/** 从 since 起这位达人收到（或将收到）的 AI 消息条数 */
export function messagesSince(db: Db, creatorId: number, since: number): number {
  return (
    db.prepare(`SELECT COUNT(*) AS n FROM ai_runs WHERE creator_id = ? AND created_at >= ? AND outcome IN ('queued', 'sent', 'edited')`).get(creatorId, since) as {
      n: number
    }
  ).n
}

/** 最近 limit 条处理过的同类草稿（采纳率用） */
export function decidedDrafts(db: Db, trigger: RunTrigger | null, stage: string | null, limit = 30): { outcome: RunOutcome; editRatio: number | null }[] {
  const where = [`outcome IN ('sent', 'edited', 'discarded')`, `draft_text IS NOT NULL`]
  const params: unknown[] = []
  if (trigger) {
    where.push('trigger = ?')
    params.push(trigger)
  }
  if (stage) {
    where.push('stage = ?')
    params.push(stage)
  }
  const rows = db.prepare(`SELECT outcome, edit_ratio FROM ai_runs WHERE ${where.join(' AND ')} ORDER BY decided_at DESC, id DESC LIMIT ?`).all(...params, limit) as {
    outcome: RunOutcome
    edit_ratio: number | null
  }[]
  return rows.map((r) => ({ outcome: r.outcome, editRatio: r.edit_ratio }))
}

/** 删除 before 之前的记录（保留期） */
export function pruneRuns(db: Db, before: number): number {
  return db.transaction(() => {
    db.prepare(`DELETE FROM ai_triggers WHERE run_id IN (SELECT id FROM ai_runs WHERE created_at < ? AND outcome != 'draft')`).run(before)
    return db.prepare(`DELETE FROM ai_runs WHERE created_at < ? AND outcome IS NOT 'draft' AND status != 'running'`).run(before).changes
  })()
}

/** 合并达人：AI 记录移到目标达人 */
export function moveRuns(db: Db, fromId: number, toId: number): void {
  db.prepare('UPDATE ai_runs SET creator_id = ? WHERE creator_id = ?').run(toId, fromId)
}

/** 删除达人时一起删掉 */
export function deleteRunsFor(db: Db, creatorId: number): void {
  db.prepare('DELETE FROM ai_triggers WHERE run_id IN (SELECT id FROM ai_runs WHERE creator_id = ?)').run(creatorId)
  db.prepare('DELETE FROM ai_runs WHERE creator_id = ?').run(creatorId)
}
