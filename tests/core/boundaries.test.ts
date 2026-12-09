import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../..')
const CORE = join(ROOT, 'src/core')

function listTs(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return listTs(full)
    return name.endsWith('.ts') ? [full] : []
  })
}

const IMPORT_RE = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g

describe('core 架构约束（见 CLAUDE.md）', () => {
  const files = listTs(CORE)

  it('core/ 不能依赖 electron', () => {
    const offenders = files.filter((f) => /['"]electron['"]|['"]electron\//.test(readFileSync(f, 'utf8')))
    expect(offenders.map((f) => relative(ROOT, f))).toEqual([])
  })

  it('模块之间只能通过对方的 index.ts 引用', () => {
    const offenders: string[] = []
    for (const file of files) {
      const ownModule = relative(CORE, file).split(/[\\/]/)[0]
      for (const [, spec] of readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
        if (!spec || !spec.startsWith('.')) continue
        const target = relative(CORE, resolve(file, '..', spec)).split(/[\\/]/)
        if (target[0] === '..' || target[0] === ownModule) continue
        if (target.length > 1 && !(target.length === 2 && target[1] === 'index')) {
          offenders.push(`${relative(ROOT, file)} -> ${spec}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('只有 outbox 可以引用 connection', () => {
    const offenders = files.filter((f) => {
      const mod = relative(CORE, f).split(/[\\/]/)[0]
      return mod !== 'outbox' && mod !== 'connection' && /['"]\.\.\/connection/.test(readFileSync(f, 'utf8'))
    })
    expect(offenders.map((f) => relative(ROOT, f))).toEqual([])
  })

  it('core 不直接读取系统时间（必须用 clock）', () => {
    const offenders = files.filter((f) => {
      if (relative(CORE, f).startsWith('clock')) return false
      return /Date\.now\(\)|new Date\(\s*\)|performance\.now\(\)/.test(readFileSync(f, 'utf8'))
    })
    expect(offenders.map((f) => relative(ROOT, f))).toEqual([])
  })
})
