import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3'
import type { Clock } from '../clock'
import { builtinMigrations, type Migration } from './migrations'

export type Db = Database.Database

export interface MigrationResult {
  applied: number[]
  backupPath: string | null
  schemaVersion: number
}

export interface OpenDatabaseOptions {
  /** 数据库文件路径；':memory:' 用于测试 */
  file: string
  clock: Clock
  /** 默认使用内置迁移，测试可注入 */
  migrations?: Migration[]
  /** 备份目录，默认为数据库同目录下的 backups/ */
  backupDir?: string
  /** 最多保留多少份迁移前备份，默认 10 */
  keepBackups?: number
}

export function openDatabase(options: OpenDatabaseOptions): { db: Db; migration: MigrationResult } {
  if (options.file !== ':memory:') mkdirSync(dirname(options.file), { recursive: true })
  const db = new Database(options.file)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  try {
    const migration = runMigrations(db, options)
    return { db, migration }
  } catch (error) {
    db.close()
    throw error
  }
}

function ensureMigrationTable(db: Db): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    INTEGER PRIMARY KEY NOT NULL,
    name       TEXT NOT NULL,
    applied_at INTEGER NOT NULL
  ) STRICT`)
}

export function getSchemaVersion(db: Db): number {
  ensureMigrationTable(db)
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null }
  return row.v ?? 0
}

/**
 * 执行尚未运行过的迁移。只要有待执行的迁移且数据库已有内容，就先用 VACUUM INTO 做一份完整备份。
 * 每个迁移在自己的事务中执行，失败则回滚该迁移并抛错（之前成功的保留）。
 */
export function runMigrations(db: Db, options: OpenDatabaseOptions): MigrationResult {
  ensureMigrationTable(db)
  const migrations = options.migrations ?? builtinMigrations()
  const done = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map((r) => r.version)
  )
  const pending = migrations.filter((m) => !done.has(m.version))
  if (pending.length === 0) return { applied: [], backupPath: null, schemaVersion: getSchemaVersion(db) }

  const backupPath = backupBeforeMigration(db, options, pending[0]!.version)

  const record = db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
  const applied: number[] = []
  for (const m of pending) {
    db.transaction(() => {
      db.exec(m.sql)
      record.run(m.version, m.name, options.clock.now())
    })()
    applied.push(m.version)
  }
  return { applied, backupPath, schemaVersion: getSchemaVersion(db) }
}

function backupBeforeMigration(db: Db, options: OpenDatabaseOptions, firstPending: number): string | null {
  if (options.file === ':memory:') return null
  if (!existsSync(options.file)) return null
  if (getSchemaVersion(db) === 0 && isEmpty(db)) return null // 全新数据库，无需备份

  return writeBackup(db, options.clock, options.backupDir ?? join(dirname(options.file), 'backups'), String(firstPending).padStart(3, '0'), options.keepBackups)
}

/** 完整备份成 before-<说明>-<时间>.sqlite；先写临时文件再改名，中途失败不会留下看着像好的半份备份 */
function writeBackup(db: Db, clock: Clock, dir: string, label: string, keep = 10): string {
  mkdirSync(dir, { recursive: true })
  const stamp = new Date(clock.now()).toISOString().replace(/[:.]/g, '-')
  const target = join(dir, `before-${label}-${stamp}.sqlite`)
  const temp = `${target}.tmp`
  rmSync(temp, { force: true })
  try {
    db.prepare('VACUUM INTO ?').run(temp)
    renameSync(temp, target)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }
  pruneBackups(dir, keep)
  return target
}

/**
 * 启动时整理数据之前的备份（不是 SQL 迁移，但同样会改现有数据）：放在同一个 backups/ 目录。
 * 同一个说明只备份一次，已经有了就返回那一份（整理到一半退出后再启动，留着的仍是整理前的）。内存数据库返回 null。
 */
export function backupOnce(db: Db, clock: Clock, label: string): string | null {
  if (db.memory) return null
  const dir = join(dirname(db.name), 'backups')
  const existing = existsSync(dir) ? readdirSync(dir).find((f) => f.startsWith(`before-${label}-`) && f.endsWith('.sqlite')) : undefined
  return existing ? join(dir, existing) : writeBackup(db, clock, dir, label)
}

function isEmpty(db: Db): boolean {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT IN ('schema_migrations') AND name NOT LIKE 'sqlite_%'")
    .get() as { n: number }
  return row.n === 0
}

/** 文件名末尾的备份时间（说明有编号也有文字，不能直接按文件名排先后） */
const stampOf = (f: string): string => f.slice(-'0000-00-00T00-00-00-000Z.sqlite'.length)

function pruneBackups(dir: string, keep: number): void {
  const files = readdirSync(dir)
    .filter((f) => f.startsWith('before-') && f.endsWith('.sqlite'))
    .sort((a, b) => stampOf(a).localeCompare(stampOf(b)) || a.localeCompare(b))
  for (const f of files.slice(0, Math.max(0, files.length - keep))) rmSync(join(dir, f), { force: true })
}
