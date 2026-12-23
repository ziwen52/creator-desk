// 只读检查：已删除达人的旧数据有没有关联到新达人（规则见 src/core/db/creator-audit.ts）。
// 用法：npm run check:creator-ids -- [数据库文件…]；不写文件时检查正式版和开发版的数据库。
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROOT } from './lib/fs-utils.mjs'

const require = createRequire(import.meta.url)
if (!process.env.ELECTRON_RUN_AS_NODE) {
  // better-sqlite3 是按 Electron 编译的，用 Electron 自带的 Node 运行
  const r = spawnSync(require('electron'), [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_NO_WARNINGS: '1' } })
  process.exit(r.status ?? 1)
}

const Database = require('better-sqlite3')
const { auditCreatorRefs, creatorAuditLines } = await import('../src/core/db/creator-audit.ts')
const args = process.argv.slice(2)
const defaults = [process.env.APPDATA && join(process.env.APPDATA, 'Creator Desk', 'data', 'creator-desk.sqlite'), join(ROOT, 'dev-data', 'data', 'creator-desk.sqlite')]
const files = args.length > 0 ? args : defaults.filter((f) => f && existsSync(f))
if (files.length === 0) console.log('没有找到数据库')
for (const [i, file] of files.entries()) {
  const db = new Database(file, { readonly: true, fileMustExist: true })
  const { v } = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()
  console.log(`数据库 ${i + 1}（${file.includes('dev-data') ? '开发版' : args.length ? '指定的文件' : '正式版'}，版本 ${v}）`)
  for (const l of creatorAuditLines(auditCreatorRefs(db))) console.log(`  ${l}`)
  db.close()
}
