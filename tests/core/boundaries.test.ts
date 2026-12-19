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

/** src 下所有 .ts / .tsx */
function listSource(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return listSource(full)
    return name.endsWith('.ts') || name.endsWith('.tsx') ? [full] : []
  })
}

const IMPORT_RE = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g

describe('core 架构约束（见 CLAUDE.md）', () => {
  const files = listTs(CORE)

  it('core/ 不能依赖 electron', () => {
    const offenders = files.filter((f) => /['"]electron['"]|['"]electron\//.test(readFileSync(f, 'utf8')))
    expect(offenders.map((f) => relative(ROOT, f))).toEqual([])
  })

  it('模块之间只能通过对方的 index.ts（或纯类型定义 model.ts）引用', () => {
    const offenders: string[] = []
    for (const file of files) {
      const ownModule = relative(CORE, file).split(/[\\/]/)[0]
      for (const [, spec] of readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
        if (!spec || !spec.startsWith('.')) continue
        const target = relative(CORE, resolve(file, '..', spec)).split(/[\\/]/)
        if (target[0] === '..' || target[0] === ownModule) continue
        if (target.length > 1 && !(target.length === 2 && (target[1] === 'index' || target[1] === 'model'))) {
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

  it('整个 src/ 里只有 outbox 调用发送函数（连接层自身的实现除外）', () => {
    const ALLOWED = ['src/core/outbox/', 'src/core/connection/', 'src/main/whatsapp/']
    const all = listSource(join(ROOT, 'src'))
    const offenders = all.filter((f) => {
      const rel = relative(ROOT, f).split('\\').join('/')
      if (ALLOWED.some((dir) => rel.startsWith(dir))) return false
      return /\.(sendText|sendImage)\s*\(/.test(readFileSync(f, 'utf8'))
    })
    expect(offenders.map((f) => relative(ROOT, f))).toEqual([])
  })

  it('model.ts 只依赖 zod、阶段配置表和别的 model.ts（界面和 preload 用 import type 引用它们）', () => {
    const offenders: string[] = []
    for (const file of files.filter((f) => /[\\/]model\.ts$/.test(f))) {
      for (const [, spec] of readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
        if (!spec || spec === 'zod' || spec === '../stages' || /^\.\.\/[a-z]+\/model$/.test(spec)) continue
        offenders.push(`${relative(ROOT, file)} -> ${spec}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('阶段配置表（core/stages）不 import 任何东西（界面也直接用它）', () => {
    const offenders = listTs(join(CORE, 'stages')).filter((f) => [...readFileSync(f, 'utf8').matchAll(IMPORT_RE)].length > 0)
    expect(offenders.map((f) => relative(ROOT, f))).toEqual([])
  })

  it('界面只能在运行时引用 core 的阶段配置表（其他只能 import type）', () => {
    const offenders: string[] = []
    for (const file of listSource(join(ROOT, 'src/renderer'))) {
      for (const m of readFileSync(file, 'utf8').matchAll(/^import\s+(type\s+)?[^'"]*from\s+['"]([^'"]+)['"]/gm)) {
        const [, isType, spec] = m
        if (isType || !spec || !spec.startsWith('.')) continue
        const target = relative(ROOT, resolve(file, '..', spec)).split('\\').join('/')
        if (target.startsWith('src/core/') && target !== 'src/core/stages') offenders.push(`${relative(ROOT, file)} -> ${spec}`)
      }
    }
    expect(offenders).toEqual([])
  })

  /**
   * 分层（见 docs/architecture.md）：只允许上层调用下层。下层要通知上层用事件总线（core/events）。
   * 各模块的 model.ts 只是数据结构定义，不算调用，不受分层限制（见上面的 model.ts 约束）。
   */
  const LAYERS: Record<string, number> = {
    stages: 0,
    clock: 0,
    db: 0,
    events: 0,
    creators: 1,
    messages: 1,
    templates: 1,
    safety: 2,
    outbox: 2,
    connection: 2,
    flow: 3,
    ai: 4,
    // 还没有内容的占位模块，放在最上层
    review: 5,
    scheduler: 5
  }
  /** 同一层里允许的调用（单向） */
  const SAME_LAYER: Record<string, readonly string[]> = {
    db: ['clock'],
    messages: ['creators'],
    outbox: ['safety', 'connection']
  }

  it('每个 core 模块都在分层表里', () => {
    const modules = readdirSync(CORE).filter((n) => statSync(join(CORE, n)).isDirectory())
    expect(modules.filter((m) => LAYERS[m] === undefined)).toEqual([])
  })

  it('只允许上层调用下层（同层只允许表里列出的）', () => {
    const offenders: string[] = []
    for (const file of files) {
      const own = relative(CORE, file).split(/[\\/]/)[0]!
      for (const [, spec] of readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
        if (!spec || !spec.startsWith('.')) continue
        const target = relative(CORE, resolve(file, '..', spec)).split(/[\\/]/)
        const mod = target[0]!
        if (mod === '..' || mod === own || target[1] === 'model') continue
        const ok = LAYERS[mod]! < LAYERS[own]! || (LAYERS[mod] === LAYERS[own] && (SAME_LAYER[own] ?? []).includes(mod))
        if (!ok) offenders.push(`${relative(ROOT, file)} -> ${spec}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('事件总线只引用 model.ts 里的类型', () => {
    const offenders = listTs(join(CORE, 'events')).flatMap((f) =>
      [...readFileSync(f, 'utf8').matchAll(IMPORT_RE)].map((m) => m[1]!).filter((spec) => !/^\.\.\/[a-z]+\/model$/.test(spec)).map((spec) => `${relative(ROOT, f)} -> ${spec}`)
    )
    expect(offenders).toEqual([])
  })

  it('core 不直接读取系统时间（必须用 clock）', () => {
    const offenders = files.filter((f) => {
      if (relative(CORE, f).startsWith('clock')) return false
      return /Date\.now\(\)|new Date\(\s*\)|performance\.now\(\)/.test(readFileSync(f, 'utf8'))
    })
    expect(offenders.map((f) => relative(ROOT, f))).toEqual([])
  })
})
