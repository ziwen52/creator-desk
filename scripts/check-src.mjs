// 源代码目录（src/ tests/ docs/）里不许出现生成的文件。
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { ROOT } from './lib/fs-utils.mjs'

const GENERATED = [/\.js$/, /\.mjs$/, /\.cjs$/, /\.map$/, /\.sqlite$/, /\.db$/, /\.db-(wal|shm)$/, /\.log$/, /\.tsbuildinfo$/, /\.exe$/, /\.node$/]
const ALLOWED_DIRS = new Set(['node_modules'])

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (ALLOWED_DIRS.has(name) || ['out', 'dist', 'coverage', 'test-output'].includes(name)) out.push(full)
      else walk(full, out)
    } else if (GENERATED.some((re) => re.test(name))) out.push(full)
  }
}

const found = []
for (const dir of ['src', 'tests', 'docs']) if (existsSync(join(ROOT, dir))) walk(join(ROOT, dir), found)
if (found.length > 0) {
  console.error('源代码目录中发现生成的文件/目录，请删除：')
  for (const f of found) console.error('  ' + relative(ROOT, f))
  process.exit(1)
}
console.log('check:src 通过：src/ tests/ docs/ 中没有生成的文件')
