/**
 * 只读检查：引用达人 ID 的表里，有没有已删除达人留下、被新达人的同一个 ID 关联上的旧数据（0.7.2 以前 ID 会重用）。
 * 只查询、不修改。「导出日志」和 `npm run check:creator-ids` 共用；脚本直接运行这个文件，所以只能 import type。
 * 和迁移一样跨模块看表，不经过各模块的 store。
 *
 * 怎么判断「不是这位达人的」：
 * - 记录比达人建档还早（合并达人时移过来的除外：变化记录里有合并，且记录早于合并）；
 * - 发件箱任务的号码和达人的号码不一样（合并、改号码时任务的号码会一起改，所以不会误报）。
 */
import type { Db } from './database'

export type AuditTable = 'outbox' | 'ai_runs' | 'flow_log' | 'flow_alerts' | 'flow_todo' | 'ai_triggers'
/** reused 关联到了新达人；orphan 达人已不存在，没有关联到别人；merged 合并达人时移过来的（正常）；lost_text AI 文字编号撞上旧任务，当时没发出 */
export type AuditProblem = 'reused' | 'orphan' | 'merged' | 'lost_text'

export interface AuditItem {
  table: AuditTable
  recordId: number | string
  creatorId: number | null
  problem: AuditProblem
  /** 还能操作的（待发任务、待处理草稿、没处理的通知）：可能影响到新达人 */
  active: boolean
  at: number | null
  creatorCreatedAt: number | null
  detail: string
}

export interface CreatorAudit {
  creators: number
  checked: { table: AuditTable; rows: number }[]
  items: AuditItem[]
}

interface Source {
  table: AuditTable
  id: string
  at: string
  active: string
  detail: string
}

const SOURCES: readonly Source[] = [
  { table: 'outbox', id: 'x.id', at: 'x.created_at', active: "x.status IN ('pending', 'sending')", detail: "x.kind || ' ' || x.status" },
  { table: 'ai_runs', id: 'x.id', at: 'x.created_at', active: "x.outcome = 'draft'", detail: "x.trigger || ' ' || COALESCE(x.outcome, x.status)" },
  { table: 'flow_log', id: 'x.id', at: 'x.at', active: '0', detail: 'x.kind' },
  { table: 'flow_alerts', id: 'x.id', at: 'x.created_at', active: 'x.done_at IS NULL', detail: 'x.kind' },
  { table: 'flow_todo', id: 'x.creator_id', at: 'x.dismissed_at', active: '1', detail: "'待办状态'" }
]

interface Row {
  id: number
  creator_id: number
  at: number | null
  active: number
  detail: string
  created_at: number | null
  wrong_phone: number
  merged: number
}

export function auditCreatorRefs(db: Db): CreatorAudit {
  const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name))
  const count = (t: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
  const out: CreatorAudit = { creators: tables.has('creators') ? count('creators') : 0, checked: [], items: [] }
  if (!tables.has('creators')) return out
  const mergedSql = tables.has('flow_log') ? "EXISTS (SELECT 1 FROM flow_log m WHERE m.creator_id = x.creator_id AND m.kind = 'merge' AND m.at >= COALESCE(AT, 0) AND m.at >= c.created_at)" : '0'
  for (const s of SOURCES) {
    if (!tables.has(s.table)) continue
    out.checked.push({ table: s.table, rows: count(s.table) })
    const wrongPhone = s.table === 'outbox' ? 'x.phone <> c.phone' : '0'
    const rows = db
      .prepare(
        `SELECT ${s.id} AS id, x.creator_id, ${s.at} AS at, COALESCE(${s.active}, 0) AS active, ${s.detail} AS detail, c.created_at,
                COALESCE(${wrongPhone}, 0) AS wrong_phone, ${mergedSql.replace('AT', s.at)} AS merged
         FROM ${s.table} x LEFT JOIN creators c ON c.id = x.creator_id
         WHERE x.creator_id IS NOT NULL AND (c.id IS NULL OR ${s.at} < c.created_at OR ${wrongPhone}) ORDER BY 1`
      )
      .all() as Row[]
    for (const r of rows) {
      const problem: AuditProblem = r.created_at === null ? 'orphan' : r.merged && !r.wrong_phone ? 'merged' : 'reused'
      out.items.push({
        table: s.table,
        recordId: r.id,
        creatorId: r.creator_id,
        problem,
        active: r.active === 1,
        at: r.at,
        creatorCreatedAt: r.created_at,
        detail: r.wrong_phone ? `${r.detail}，号码和达人不一致` : r.detail
      })
    }
  }
  if (tables.has('ai_triggers') && tables.has('ai_runs')) {
    out.checked.push({ table: 'ai_triggers', rows: count('ai_triggers') })
    // 触发编号留着、AI 记录已经没了：只会让同一个触发不再调用，不关联达人
    const refs = db.prepare('SELECT t.rowid AS id, t.run_id, t.created_at FROM ai_triggers t LEFT JOIN ai_runs r ON r.id = t.run_id WHERE r.id IS NULL ORDER BY 1').all() as { id: number; run_id: number; created_at: number }[]
    for (const t of refs) out.items.push({ table: 'ai_triggers', recordId: t.id, creatorId: null, problem: 'orphan', active: false, at: t.created_at, creatorCreatedAt: null, detail: `AI 记录 #${t.run_id} 已不存在` })
  }
  if (tables.has('outbox') && tables.has('ai_runs')) {
    // 记成已发 / 已进发件箱，但编号对应的任务比这次 AI 调用还早：那是别的任务，这次的文字当时没发出
    const lost = db
      .prepare(
        `SELECT r.id, r.creator_id, r.created_at AS at, c.created_at, o.id AS task FROM ai_runs r JOIN outbox o ON o.task_key = r.task_key LEFT JOIN creators c ON c.id = r.creator_id
         WHERE r.outcome IN ('queued', 'sent', 'edited') AND o.created_at < r.created_at ORDER BY r.id`
      )
      .all() as { id: number; creator_id: number; at: number; created_at: number | null; task: number }[]
    for (const r of lost) out.items.push({ table: 'ai_runs', recordId: r.id, creatorId: r.creator_id, problem: 'lost_text', active: false, at: r.at, creatorCreatedAt: r.created_at, detail: `编号和更早的发件箱 #${r.task} 相同` })
  }
  return out
}

const TABLE_LABELS: Record<AuditTable, string> = { outbox: '发件箱', ai_runs: 'AI 记录（含建议、草稿）', flow_log: '变化记录', flow_alerts: '通知 / 需要你处理', flow_todo: '待办状态', ai_triggers: 'AI 触发编号' }
const PROBLEM_LABELS: Record<AuditProblem, string> = {
  reused: '可疑：旧达人的数据关联到了现在的达人',
  lost_text: '可疑：AI 回复的文字当时没有发出（编号重复）',
  orphan: '残留：达人或 AI 记录已删除，没有关联到别人',
  merged: '正常：合并达人时移过来的'
}
/** 每类最多列这么多条，免得日志太长 */
const MAX_LISTED = 200

const pad = (n: number): string => String(n).padStart(2, '0')
const time = (ms: number | null): string => {
  if (ms === null) return '—'
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 给人看的结果：只有记录编号、达人 ID 和时间，不含号码、名字和消息内容 */
export function creatorAuditLines(a: CreatorAudit): string[] {
  const lines = [`达人 ${a.creators} 位；检查了 ${a.checked.map((c) => `${TABLE_LABELS[c.table]} ${c.rows} 条`).join('、')}`]
  const n = a.items.filter((i) => i.problem === 'reused' || i.problem === 'lost_text').length
  lines.push(n === 0 ? '没有发现可疑记录' : `发现 ${n} 条可疑记录（只列出，没有修改）`)
  for (const p of ['reused', 'lost_text', 'orphan', 'merged'] as const) {
    const items = a.items.filter((i) => i.problem === p)
    if (items.length === 0) continue
    lines.push(`${PROBLEM_LABELS[p]}（${items.length} 条）`)
    for (const i of items.slice(0, MAX_LISTED)) {
      lines.push(`  ${TABLE_LABELS[i.table]} #${i.recordId} · 达人 ID ${i.creatorId ?? '—'}（建档 ${time(i.creatorCreatedAt)}）· 记录时间 ${time(i.at)} · ${i.detail}${i.active ? ' · 还能操作，请先处理' : ''}`)
    }
    if (items.length > MAX_LISTED) lines.push(`  …还有 ${items.length - MAX_LISTED} 条`)
  }
  return lines
}
