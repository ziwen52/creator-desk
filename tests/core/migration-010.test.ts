import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { listCreators } from '../../src/core/creators'
import { builtinMigrations, openDatabase } from '../../src/core/db'
import { getFlowSettings } from '../../src/core/flow'
import { createTestDir } from '../helpers/test-dir'

describe('迁移 010：人工接管 → 人工参与；暂停 AI；建议；待办再提醒', () => {
  it('现有的人工接管记录原样成为人工参与（到期时间不变）；新列有默认值；旧流程设置照常读取', () => {
    const dir = createTestDir()
    const file = join(dir, 'app.sqlite')
    const clock = createManualClock(Date.UTC(2026, 11, 1))
    const first = openDatabase({ file, clock, migrations: builtinMigrations().filter((m) => m.version <= 9) })
    const until = Date.UTC(2026, 11, 2)
    const ins = first.db.prepare('INSERT INTO creators (phone, name, stage, takeover_until, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)')
    ins.run('15550911', '达人1', '沟通中', until)
    ins.run('15550912', '达人2', '沟通中', null)
    first.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('flow.settings', ?, 1)").run(JSON.stringify({ takeoverHours: 12, takeoverForever: false }))
    first.db.close()

    const second = openDatabase({ file, clock })
    expect(second.migration.applied).toContain(10)
    const db = second.db
    const by = (p: string) => listCreators(db).find((c) => c.phone === p)!
    expect(by('15550911')).toMatchObject({ takeoverUntil: until, engagedAt: null, aiPaused: false })
    expect(by('15550912')).toMatchObject({ takeoverUntil: null, aiPaused: false })
    expect(getFlowSettings(db)).toMatchObject({ takeoverHours: 12, attentionSound: true })
    const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name)
    expect(cols('ai_runs')).toContain('suggestions')
    expect(cols('flow_alerts')).toEqual(expect.arrayContaining(['reminders', 'notified_at']))
    db.close()
  })
})
