import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { listCreators } from '../../src/core/creators'
import { builtinMigrations, openDatabase } from '../../src/core/db'
import { listLog, listRules } from '../../src/core/flow'
import { createTestDir } from '../helpers/test-dir'

describe('迁移 009：已回复 + 有意向 → 沟通中；意向 → 意向备注；规则去掉话术用途', () => {
  it('两个旧阶段都改为沟通中并记「迁移」；意向、产品、理由合成一句备注；规则的旧阶段也改；迁移前备份', () => {
    const dir = createTestDir()
    const file = join(dir, 'app.sqlite')
    const clock = createManualClock(Date.UTC(2026, 11, 1))
    const first = openDatabase({ file, clock, migrations: builtinMigrations().filter((m) => m.version <= 8) })
    const ins = first.db.prepare(
      'INSERT INTO creators (phone, name, stage, intent, intent_products, intent_reason, intent_source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1)'
    )
    ins.run('15550901', '达人1', '已回复', null, null, null, null)
    ins.run('15550902', '达人2', '有意向', '有兴趣', null, '说想试试', 'AI')
    ins.run('15550903', '达人3', '已建联', '想要其他产品', '蓝色款', null, '手动')
    ins.run('15550904', '达人4', '已寄样', '', '', '', null)
    first.db
      .prepare("INSERT INTO flow_rules (coop_type, stage, trigger, wait_minutes, round, action, purpose, enabled, created_at, updated_at) VALUES (NULL, '有意向', 'stay', 60, 1, 'send', 'nudge', 1, 1, 1)")
      .run()
    first.db.close()

    const second = openDatabase({ file, clock })
    expect(second.migration.applied).toContain(9)
    expect(second.migration.backupPath).not.toBeNull()
    const db = second.db
    const by = (p: string) => listCreators(db).find((c) => c.phone === p)!
    expect([by('15550901').stage, by('15550902').stage, by('15550903').stage, by('15550904').stage]).toEqual(['沟通中', '沟通中', '已建联', '已寄样'])
    expect(by('15550901').intentNote).toBeNull()
    expect(by('15550902')).toMatchObject({ intentNote: '有兴趣（说想试试）', intentSource: 'AI' })
    expect(by('15550903')).toMatchObject({ intentNote: '想要其他产品：蓝色款', intentSource: '手动' })
    expect(by('15550904').intentNote).toBeNull()
    for (const p of ['15550901', '15550902']) {
      expect(listLog(db, by(p).id, 5)[0]).toMatchObject({ kind: 'stage', to: '沟通中', reason: '迁移：已回复、有意向合并为沟通中' })
    }
    expect(listLog(db, by('15550903').id, 5)).toHaveLength(0)
    const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name)
    expect(cols('creators')).not.toEqual(expect.arrayContaining(['intent']))
    expect(cols('creators')).toContain('intent_note')
    expect(cols('flow_rules')).not.toContain('purpose')
    expect(listRules(db).filter((r) => r.stage === '沟通中' && r.trigger === 'stay')).toHaveLength(1)
    db.close()
  })
})
