/** 0.7.4 启动整理：第一次整理前自动备份，只备份一次；备份失败不整理。数据都是虚构的。 */
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { getCreator, insertCreator } from '../../src/core/creators'
import { backupOnce, builtinMigrations, openDatabase, parseMigrationFiles } from '../../src/core/db'
import { listOpenAlerts, type FlowContext } from '../../src/core/flow'
import { enqueue } from '../../src/core/outbox'
import { STAGE } from '../../src/core/stages'
import { TIDY_BACKUP_LABEL, tidyOnStartup } from '../../src/main/startup-tidy'
import { createTestDir } from '../helpers/test-dir'

const START = Date.UTC(2026, 11, 28)
afterEach(() => vi.restoreAllMocks())

function setup(withData = true) {
  const dir = createTestDir()
  const clock = createManualClock(START)
  const { db } = openDatabase({ file: join(dir, 'app.sqlite'), clock })
  const ctx: FlowContext = { db, clock, random: () => 0 }
  const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const logs = (): string => [...info.mock.calls, ...warn.mock.calls].map((c) => c.join(' ')).join('\n')
  const backups = join(dir, 'backups')
  const files = (): string[] => (existsSync(backups) ? readdirSync(backups) : [])
  let id = 0
  if (withData) {
    id = insertCreator(db, clock, { phone: '15557001', name: '示例', videoStatus: '通过' })!.id
    const t = enqueue(db, clock, { key: `open:${id}:x`, creatorId: id, phone: '15557001', scheduledAt: START, body: '测试', source: '开场白' })!
    db.prepare(`UPDATE outbox SET status = 'failed', reason = '号码未注册 WhatsApp' WHERE id = ?`).run(t.id)
    db.prepare(`INSERT INTO flow_alerts (key, creator_id, kind, title, body, created_at) VALUES ('hint:video:m1', ?, 'hint', '提示', '', ?)`).run(id, START)
  }
  return { dir, db, clock, ctx, logs, backups, files, id }
}

describe('启动整理前备份', () => {
  it('第一次：先备份再整理，备份里是整理前的数据，日志写路径；之后不重复备份', () => {
    const s = setup()
    tidyOnStartup(s.ctx)
    expect(s.files()).toHaveLength(1)
    const [file] = s.files()
    expect(file).toMatch(/^before-0\.7\.4整理前-.+\.sqlite$/)
    expect(s.logs()).toContain(join(s.backups, file!))
    expect(getCreator(s.db, s.id)!.stage).toBe(STAGE.notRegistered)
    expect(listOpenAlerts(s.db, s.id)).toEqual([])

    const old = new Database(join(s.backups, file!), { readonly: true })
    expect(old.prepare('SELECT stage FROM creators WHERE id = ?').get(s.id)).toEqual({ stage: STAGE.uncontacted })
    expect(old.prepare('SELECT done_at FROM flow_alerts').get()).toEqual({ done_at: null })
    old.close()

    s.clock.advance(60_000)
    tidyOnStartup(s.ctx)
    expect(s.files()).toEqual([file])
    s.db.close()
  })

  it('上次备份后没整理完就退出：沿用原来那份', () => {
    const s = setup()
    const first = backupOnce(s.db, s.clock, TIDY_BACKUP_LABEL)
    s.clock.advance(60_000)
    tidyOnStartup(s.ctx)
    expect(s.files()).toHaveLength(1)
    expect(s.logs()).toContain(first!)
    expect(getCreator(s.db, s.id)!.stage).toBe(STAGE.notRegistered)
    s.db.close()
  })

  it('备份失败：什么都不改，下次启动再试', () => {
    const s = setup()
    writeFileSync(s.backups, '占住目录名')
    tidyOnStartup(s.ctx)
    expect(s.logs()).toContain('备份失败')
    expect(getCreator(s.db, s.id)!.stage).toBe(STAGE.uncontacted)
    expect(listOpenAlerts(s.db, s.id)).toHaveLength(1)
    s.db.close()
  })

  it('全新安装没有达人：不备份，以后也不会再备份', () => {
    const s = setup(false)
    tidyOnStartup(s.ctx)
    insertCreator(s.db, s.clock, { phone: '15557002' })
    tidyOnStartup(s.ctx)
    expect(s.files()).toEqual([])
    s.db.close()
  })

  it('备份满 10 份时删最早的，不会删掉刚做的整理前备份', () => {
    const s = setup()
    for (let i = 0; i < 10; i++) {
      s.clock.advance(1000)
      backupOnce(s.db, s.clock, `0${10 + i}`)
    }
    s.clock.advance(1000)
    tidyOnStartup(s.ctx)
    expect(s.files()).toHaveLength(10)
    expect(s.files().some((f) => f.includes(TIDY_BACKUP_LABEL))).toBe(true)
    expect(s.files().some((f) => f.startsWith('before-010-'))).toBe(false)
    s.db.close()
  })

  it('同时有数据库迁移：迁移的备份照常另做一份', () => {
    const s = setup()
    s.db.close()
    s.clock.advance(1000)
    const extra = parseMigrationFiles({ '900_x.sql': 'CREATE TABLE x (id INTEGER);' })
    const { db } = openDatabase({ file: join(s.dir, 'app.sqlite'), clock: s.clock, migrations: [...builtinMigrations(), ...extra] })
    tidyOnStartup({ ...s.ctx, db })
    expect(s.files().map((f) => f.split('-')[1]).sort()).toEqual(['0.7.4整理前', '900'])
    db.close()
  })
})
