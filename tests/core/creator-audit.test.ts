/**
 * 0.7.2：已删除达人的旧数据不能关联到新达人。只读检查 + 删除时的清理 / 标记。
 * 号码、聊天内容都是虚构的测试数据。
 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { insertRun, listRuns } from '../../src/core/ai/store'
import { createManualClock } from '../../src/core/clock'
import { insertPendingCreator } from '../../src/core/creators'
import { auditCreatorRefs, builtinMigrations, creatorAuditLines, nextId, openDatabase, type Db } from '../../src/core/db'
import { forgetCreators, ignoreCreator } from '../../src/core/flow'
import { enqueue, getTask, requeueTask } from '../../src/core/outbox'
import { STAGE } from '../../src/core/stages'
import { buildLogExport } from '../../src/main/log-buffer'
import { out, setupAi } from '../helpers/ai-setup'
import { createTestDir } from '../helpers/test-dir'

const T = Date.UTC(2026, 0, 5)
const DAY = 86_400_000

/** 旧版本（018 之前）的库：1 号达人被忽略 / 删除后，ID 1 又分给了新达人 */
function legacy() {
  const file = join(createTestDir(), 'app.sqlite')
  const clock = createManualClock(T)
  const all = builtinMigrations()
  const { db } = openDatabase({ file, clock, migrations: all.filter((m) => m.version < 18) })
  const creator = (id: number, phone: string, at: number) => db.prepare('INSERT INTO creators (id, phone, stage, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, phone, STAGE.talking, at, at)
  const run = (id: number, creatorId: number, at: number, outcome: string, key: string | null = null) =>
    db.prepare("INSERT INTO ai_runs (id, creator_id, trigger, trigger_ref, status, tier, outcome, task_key, created_at, updated_at) VALUES (?, ?, 'reply', ?, 'done', 'draft', ?, ?, ?, ?)").run(id, creatorId, `msg:${id}`, outcome, key, at, at)
  const task = (id: number, key: string, creatorId: number, phone: string, at: number, status: string) =>
    db.prepare("INSERT INTO outbox (id, task_key, kind, creator_id, phone, scheduled_at, body, source, mode, status, created_at, updated_at) VALUES (?, ?, 'other', ?, ?, ?, 'x', 'AI', 'auto', ?, ?, ?)").run(id, key, creatorId, phone, at, status, at, at)
  const log = (creatorId: number, at: number, kind: string) => db.prepare("INSERT INTO flow_log (creator_id, at, kind, reason, auto) VALUES (?, ?, ?, '', 1)").run(creatorId, at, kind)
  const alert = (key: string, creatorId: number, at: number) => db.prepare("INSERT INTO flow_alerts (key, creator_id, kind, title, created_at) VALUES (?, ?, 'attention', 't', ?)").run(key, creatorId, at)
  return { file, clock, all, db, creator, run, task, log, alert }
}

const found = (db: Db, problem: string) => auditCreatorRefs(db).items.filter((i) => i.problem === problem).map((i) => `${i.table}:${i.recordId}${i.active ? '!' : ''}`)

describe('只读检查：旧达人的数据关联到新达人', () => {
  it('比建档早、号码不一致的列为可疑；达人不存在的列为残留；合并移过来的不算；不改数据', () => {
    const s = legacy()
    s.creator(1, '15556001', T + DAY)
    s.creator(2, '15556002', T + DAY)
    // 1 号：旧达人留下的
    s.run(1, 1, T, 'draft')
    s.run(2, 1, T + 2 * DAY, 'logged')
    s.task(1, 'manual:ai:9', 1, '15556999', T, 'sent')
    s.task(2, 'manual:1:1:a', 1, '15556999', T + 2 * DAY, 'pending')
    s.task(3, 'manual:1:1:b', 1, '15556001', T + 2 * DAY, 'sent')
    s.log(1, T, 'stage')
    s.alert('attention:1:1', 1, T)
    s.db.prepare('INSERT INTO flow_todo (creator_id, dismissed_at) VALUES (1, ?)').run(T)
    // 2 号：合并时移过来的，记录比建档早是正常的
    s.log(2, T, 'stage')
    s.log(2, T + 2 * DAY, 'merge')
    // 7 号不存在
    s.run(3, 7, T, 'logged')
    s.db.prepare("INSERT INTO ai_triggers (ref, run_id, created_at) VALUES ('msg:x', 99, ?)").run(T)
    // 编号撞上旧任务：文字当时没发出
    s.run(9, 2, T + 2 * DAY, 'sent', 'manual:ai:9')
    const dump = () => JSON.stringify(['outbox', 'ai_runs', 'flow_log', 'flow_alerts', 'flow_todo', 'ai_triggers', 'creators'].map((t) => s.db.prepare(`SELECT * FROM ${t}`).all()))
    const before = dump()
    expect(found(s.db, 'reused')).toEqual(['outbox:1', 'outbox:2!', 'ai_runs:1!', 'flow_log:1', 'flow_alerts:1!', 'flow_todo:1!'])
    expect(found(s.db, 'orphan')).toEqual(['ai_runs:3', 'ai_triggers:1'])
    expect(found(s.db, 'merged')).toEqual(['flow_log:2'])
    expect(found(s.db, 'lost_text')).toEqual(['ai_runs:9'])
    expect(dump()).toBe(before)

    const text = buildLogExport({ header: [], changes: [], lines: [], audit: creatorAuditLines(auditCreatorRefs(s.db)) })
    expect(text).toContain('发现 7 条可疑记录')
    expect(text).toContain('发件箱 #2 · 达人 ID 1')
    expect(text).not.toMatch(/1555600|1555699/)
    s.db.close()

    // 升级不动旧数据；检查结果一样；残留用过的 ID 不再分出去
    const { db } = openDatabase({ file: s.file, clock: s.clock, migrations: s.all })
    expect(found(db, 'reused')).toHaveLength(6)
    expect(nextId(db, 'creators')).toBe(8)
    expect(nextId(db, 'ai_runs')).toBe(100)
    db.close()
  })

  it('旧版本的库（没有后来的表）也能检查；正常使用的库没有可疑记录', async () => {
    const old = openDatabase({ file: ':memory:', clock: createManualClock(T), migrations: builtinMigrations().filter((m) => m.version <= 3) })
    expect(creatorAuditLines(auditCreatorRefs(old.db)).join()).toContain('没有发现可疑记录')
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const c = s.creator('15556010', { stage: STAGE.talking })
    s.primary.push({ text: out() })
    s.conn.simulateReply(c.phone, 'hi (test)')
    await s.advanceAi(12_000, 1000)
    await s.flush()
    expect(s.called(c.id)).toHaveLength(1)
    expect(auditCreatorRefs(s.db).items).toEqual([])
  })
})

describe('删除达人时连带清理', () => {
  const rows = (db: Db, id: number) => ['flow_log', 'flow_alerts', 'flow_todo', 'ai_runs', 'outbox'].map((t) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE creator_id = ?`).get(id) as { n: number }).n)

  for (const [name, remove] of [
    ['删除', (s: ReturnType<typeof setupAi>, id: number) => void forgetCreators(s.flowCtx, [id])],
    ['忽略此号码', (s: ReturnType<typeof setupAi>, id: number) => ignoreCreator(s.flowCtx, id, null)]
  ] as const) {
    it(`${name}：AI 记录、草稿、通知、待办都清掉；发件箱留着并标记达人已删除，不能再发`, async () => {
      const s = setupAi({ settings: { tierGlobal: 'draft' } })
      const c = s.creator('15556020', { stage: STAGE.talking })
      s.primary.push({ text: out({ needs_human: true, needs_human_reason: '测试' }) })
      s.conn.simulateReply(c.phone, 'hi (test)')
      await s.advanceAi(12_000, 1000)
      s.db.prepare('INSERT INTO flow_todo (creator_id, dismissed_at) VALUES (?, 1)').run(c.id)
      const t = enqueue(s.db, s.clock, { key: 'manual:x', creatorId: c.id, phone: c.phone, scheduledAt: s.clock.now(), body: 'test', source: '测试' })!
      expect(s.drafts(c.id)).toHaveLength(1)
      remove(s, c.id)
      expect(rows(s.db, c.id)).toEqual([0, 0, 0, 0, 0])
      expect(s.db.prepare('SELECT COUNT(*) AS n FROM ai_triggers').get()).toEqual({ n: 0 })
      expect(getTask(s.db, t.id)).toMatchObject({ creatorId: null, phone: c.phone, status: 'cancelled', meta: { deletedCreatorId: c.id } })
      expect(requeueTask(s.db, s.clock, t.id)).toBe(false)
      expect(auditCreatorRefs(s.db).items).toEqual([])
      expect(s.creator('15556021').id).toBeGreaterThan(c.id)
    })
  }

  it('号码换算后合并：AI 记录和发件箱移到目标达人，不丢', () => {
    const s = setupAi()
    const target = s.creator('15556030', { stage: STAGE.talking })
    const from = insertPendingCreator(s.db, s.clock, '900001@lid', { stage: STAGE.talking })!
    insertRun(s.db, s.clock, { creatorId: from.id, trigger: 'reply', triggerRef: 'msg:1', refs: [], info: {}, status: 'done', tier: 'draft', stage: STAGE.talking, baselineOn: true })
    const t = enqueue(s.db, s.clock, { key: 'manual:y', creatorId: from.id, phone: '15556031', scheduledAt: s.clock.now(), body: 'test', source: '测试' })!
    s.engine.onPhoneResolved('900001@lid', target.phone)
    expect(listRuns(s.db, { creatorId: target.id, limit: 5 })).toHaveLength(1)
    expect(getTask(s.db, t.id)).toMatchObject({ creatorId: target.id, phone: target.phone, status: 'pending' })
    expect(found(s.db, 'reused')).toEqual([])
  })
})
