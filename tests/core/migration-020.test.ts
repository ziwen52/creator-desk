/** 迁移 020：清单的「亚马逊主页 + TK 账号」拆成两项；合作类型为空的变成「未定」。 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { insertCreator, listCreators, updateCreators, upsertCreator } from '../../src/core/creators'
import { builtinMigrations, openDatabase } from '../../src/core/db'
import { listLog, undoLog } from '../../src/core/flow'
import { STAGE } from '../../src/core/stages'
import { createTestDir } from '../helpers/test-dir'

const AMZ = 'https://www.amazon.com/shop/sample.m'

function migrated() {
  const file = join(createTestDir(), 'app.sqlite')
  const clock = createManualClock(Date.UTC(2026, 11, 1))
  const { db: old } = openDatabase({ file, clock, migrations: builtinMigrations().filter((m) => m.version <= 19) })
  const ins = old.prepare(
    `INSERT INTO creators (id, phone, name, stage, amazon_url, tk_account, profile_status, profile_note, profile_at, coop_type, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`
  )
  ins.run(1, '15550701', '两项都有', STAGE.prep, AMZ, '@sample.1', '通过', null, 100, null)
  ins.run(2, '15550702', '没有 TK', STAGE.prep, AMZ, null, '待审核', null, 200, '')
  ins.run(3, '15550703', 'TK 是空格', STAGE.talking, AMZ, '  ', '跳过', '跳过：老合作', 300, 'TK 直播')
  ins.run(4, '15550704', '其他类型', STAGE.received, null, '@sample.4', '未收到', '打回：打不开', 400, '其他')
  const log = old.prepare(`INSERT INTO flow_log (id, creator_id, at, kind, from_value, to_value, reason, auto, undo) VALUES (?, ?, 1, 'checklist', '旧', '新', '测试', 0, ?)`)
  log.run(1, 1, JSON.stringify({ profileStatus: '待审核', profileNote: null, profileAt: 90 }))
  log.run(2, 2, JSON.stringify({ profileStatus: '未收到', profileNote: null, profileAt: null }))
  log.run(3, 1, JSON.stringify({ intentNote: '旧备注' }))
  old.prepare(`INSERT INTO flow_alerts (key, creator_id, kind, title, created_at) VALUES ('notify:2:review:profile:1:abc', 2, 'review', '待审核太久', 5)`).run()
  old.close()
  const { db, migration } = openDatabase({ file, clock })
  return { db, clock, migration, by: (id: number) => listCreators(db).find((c) => c.id === id)! }
}

describe('迁移 020', () => {
  it('状态同时复制给两项；TK 账号是空的，TK 账号这一项是未收到；先备份', () => {
    const { db, migration, by } = migrated()
    expect(migration.applied).toEqual([20])
    expect(migration.backupPath).not.toBeNull()
    expect(by(1)).toMatchObject({ amazonStatus: '通过', amazonAt: 100, tkStatus: '通过', tkAt: 100 })
    expect(by(2)).toMatchObject({ amazonStatus: '待审核', amazonAt: 200, tkStatus: '未收到', tkAt: null })
    expect(by(3)).toMatchObject({ amazonStatus: '跳过', amazonNote: '跳过：老合作', tkStatus: '未收到', tkNote: null })
    expect(by(4)).toMatchObject({ amazonStatus: '未收到', tkStatus: '未收到', tkNote: '打回：打不开' })
    db.close()
  })

  it('合作类型为空的变成「未定」，填过的保留原值', () => {
    const { db, by } = migrated()
    expect([1, 2, 3, 4].map((id) => by(id).coopType)).toEqual(['未定', '未定', 'TK 直播', '其他'])
    db.close()
  })

  it('升级前的变化记录还能撤销；已经提醒过的待审核不会重复提醒', () => {
    const { db, clock, by } = migrated()
    const ctx = { db, clock, random: () => 0 }
    expect(db.prepare('SELECT key, done_at IS NULL AS open FROM flow_alerts ORDER BY key').all()).toEqual([
      { key: 'notify:2:review:amazon:1:abc', open: 1 },
      { key: 'notify:2:review:tk:1:abc', open: 0 }
    ])
    undoLog(ctx, 1)
    expect(by(1)).toMatchObject({ amazonStatus: '待审核', amazonAt: 90, tkStatus: '待审核', tkAt: 90 })
    undoLog(ctx, 2)
    expect(by(2)).toMatchObject({ amazonStatus: '未收到', tkStatus: '未收到' })
    undoLog(ctx, 3)
    expect(by(1).intentNote).toBe('旧备注')
    expect(listLog(db, 1, 10).filter((l) => l.kind === 'undo')).toHaveLength(2)
    db.close()
  })
})

describe('没填合作类型的都是「未定」', () => {
  it('新增、更新号码、清空都统一写成未定', () => {
    const clock = createManualClock(1)
    const { db } = openDatabase({ file: ':memory:', clock })
    expect(upsertCreator(db, clock, '15550711').coopType).toBe('未定')
    const c = insertCreator(db, clock, { phone: '15550712', coopType: null })!
    expect(c.coopType).toBe('未定')
    updateCreators(db, clock, [c.id], { coopType: '私下反馈' })
    updateCreators(db, clock, [c.id], { coopType: null })
    expect(listCreators(db).map((x) => x.coopType)).toEqual(['未定', '未定'])
    db.close()
  })
})
