import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contract } from '../../src/contract'
import { eachDef } from '../../src/contract/define'

const ROOT = resolve(__dirname, '../..')
const IMPORT_RE = /(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g
const dirTs = (dir: string): string[] => readdirSync(dir).filter((n) => n.endsWith('.ts')).map((n) => join(dir, n))

const defs: { path: string; kind: string; channel: string }[] = []
eachDef(contract, (def, path) => defs.push({ path: path.join('.'), kind: def.kind, channel: def.channel }))

describe('IPC 契约（src/contract）', () => {
  it('每条都有通道名，且不重复', () => {
    const channels = defs.map((d) => d.channel)
    expect(channels.every((c) => c.length > 0)).toBe(true)
    expect(new Set(channels).size).toBe(channels.length)
  })

  it('契约里每一条调用在 src/main/ipc 里都有且只有一个处理函数', () => {
    const handled = dirTs(join(ROOT, 'src/main/ipc')).flatMap((f) =>
      [...readFileSync(f, 'utf8').matchAll(/\bhandle\(contract\.([\w.]+),/g)].map((m) => m[1])
    )
    const calls = defs.filter((d) => d.kind === 'call').map((d) => d.path)
    expect([...handled].sort()).toEqual([...calls].sort())
  })

  it('契约只依赖 zod、core 的 model.ts 和阶段配置表（preload、界面都会引用它）', () => {
    const offenders: string[] = []
    for (const file of dirTs(join(ROOT, 'src/contract'))) {
      for (const [, spec] of readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
        if (!spec || spec === 'zod' || spec.startsWith('./') || spec === '../core/stages' || /^\.\.\/core\/[a-z]+\/model$/.test(spec)) continue
        offenders.push(`${relative(ROOT, file)} -> ${spec}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('preload 只引用 electron 和契约（数据类型只能 import type）', () => {
    const offenders: string[] = []
    for (const file of dirTs(join(ROOT, 'src/preload'))) {
      for (const m of readFileSync(file, 'utf8').matchAll(/^import\s+(type\s+)?[^'"]*from\s+['"]([^'"]+)['"]/gm)) {
        const [, isType, spec] = m
        if (isType || spec === 'electron' || spec === '../contract' || spec === '../contract/define') continue
        offenders.push(`${relative(ROOT, file)} -> ${spec}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('不再有按里程碑命名的 IPC 文件（api-m2 / ipc-xxx）', () => {
    const names = [...readdirSync(join(ROOT, 'src/preload')), ...readdirSync(join(ROOT, 'src/main'))]
    expect(names.filter((n) => /^api-m\d|^ipc[-.]/.test(n))).toEqual([])
  })
})
