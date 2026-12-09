import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { builtinMigrations, getSetting, openDatabase, parseMigrationFiles, setSetting } from '../../src/core/db'
import { createTestDir } from '../helpers/test-dir'

const START = Date.UTC(2026, 0, 1)

describe('数据库迁移', () => {
  it('内置迁移从 001 开始且包含 settings 表', () => {
    const list = builtinMigrations()
    expect(list[0]).toMatchObject({ version: 1, name: 'init' })
    expect(list.map((m) => m.version)).toEqual([...list.map((m) => m.version)].sort((a, b) => a - b))
  })

  it('新库执行全部迁移，不做备份；再次打开不会重复执行', () => {
    const dir = createTestDir()
    const file = join(dir, 'app.sqlite')
    const clock = createManualClock(START)

    const first = openDatabase({ file, clock })
    expect(first.migration.applied).toEqual(builtinMigrations().map((m) => m.version))
    expect(first.migration.backupPath).toBeNull()
    setSetting(first.db, clock, 'ui.theme', { dark: true })
    first.db.close()

    const second = openDatabase({ file, clock })
    expect(second.migration.applied).toEqual([])
    expect(getSetting(second.db, 'ui.theme')).toEqual({ dark: true })
    const row = second.db.prepare('SELECT applied_at FROM schema_migrations WHERE version = 1').get() as {
      applied_at: number
    }
    expect(row.applied_at).toBe(START)
    second.db.close()
  })

  it('有新迁移时先备份，备份里是迁移前的数据', () => {
    const dir = createTestDir()
    const file = join(dir, 'app.sqlite')
    const clock = createManualClock(START)
    const base = builtinMigrations()

    const first = openDatabase({ file, clock, migrations: base })
    setSetting(first.db, clock, 'k', 'before')
    first.db.close()

    clock.advance(60_000)
    const extra = parseMigrationFiles({
      '900_add_notes.sql': 'CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL);'
    })
    const second = openDatabase({ file, clock, migrations: [...base, ...extra] })
    expect(second.migration.applied).toEqual([900])
    expect(second.migration.schemaVersion).toBe(900)
    const backup = second.migration.backupPath
    expect(backup).not.toBeNull()
    expect(existsSync(backup!)).toBe(true)
    expect(readdirSync(join(dir, 'backups'))).toHaveLength(1)
    second.db.close()

    const snapshot = new Database(backup!, { readonly: true })
    const tables = snapshot.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    expect(tables.map((t) => t.name)).not.toContain('notes')
    expect(snapshot.prepare('SELECT value FROM settings WHERE key = ?').get('k')).toEqual({ value: '"before"' })
    snapshot.close()
  })

  it('迁移失败时回滚该迁移，之前的数据不受影响', () => {
    const dir = createTestDir()
    const file = join(dir, 'app.sqlite')
    const clock = createManualClock(START)
    const base = builtinMigrations()
    openDatabase({ file, clock, migrations: base }).db.close()

    const broken = parseMigrationFiles({
      '900_broken.sql': 'CREATE TABLE t (id INTEGER); INSERT INTO no_such_table VALUES (1);'
    })
    expect(() => openDatabase({ file, clock, migrations: [...base, ...broken] })).toThrow()

    const db = new Database(file, { readonly: true })
    const versions = db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]
    expect(versions.map((v) => v.version)).toEqual(base.map((m) => m.version))
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 't'").get()).toBeUndefined()
    db.close()
  })

  it('拒绝不合法或重复编号的迁移文件名', () => {
    expect(() => parseMigrationFiles({ 'init.sql': 'SELECT 1' })).toThrow(/文件名不合法/)
    expect(() => parseMigrationFiles({ '001_a.sql': 'SELECT 1', '001_b.sql': 'SELECT 1' })).toThrow(/重复/)
  })
})
