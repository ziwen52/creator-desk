import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { STAGES } from '../../src/core/stages'

const ROOT = resolve(__dirname, '../..')

function listSource(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return listSource(full)
    return /\.(ts|tsx|mts)$/.test(name) ? [full] : []
  })
}

/** 允许写阶段名的地方：阶段配置表本身、迁移（迁移要写当时的数据）、迁移的测试 */
const ALLOWED = [/^src\/core\/stages\//, /^src\/core\/db\/migrations\//, /^tests\/core\/migration-\d+\.test\.ts$/]

describe('阶段名只写在阶段配置表里（见 CLAUDE.md）', () => {
  it('src/ 和 tests/ 里除了配置表和迁移，不出现阶段名字面量', () => {
    const literal = new RegExp(`(['"\`])(${STAGES.join('|')})\\1`)
    const offenders: string[] = []
    for (const file of [...listSource(join(ROOT, 'src')), ...listSource(join(ROOT, 'tests'))]) {
      const rel = relative(ROOT, file).split('\\').join('/')
      if (ALLOWED.some((re) => re.test(rel))) continue
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          const m = literal.exec(line)
          if (m) offenders.push(`${rel}:${i + 1} ${m[0]}`)
        })
    }
    expect(offenders).toEqual([])
  })
})
