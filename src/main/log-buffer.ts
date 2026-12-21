/**
 * 最近的运行日志（只在内存里，最多 LOG_LIMIT 行）：「关于与诊断 → 导出日志」时写进文件。
 * 接管 console.info / warn / error，原样照常输出。日志里本来就不写密钥（见 CLAUDE.md），这里不再过滤。
 * 不 import electron，方便测试。
 */
export const LOG_LIMIT = 2000

export interface LogBuffer {
  lines: () => string[]
  push: (level: string, args: unknown[]) => void
}

const text = (v: unknown): string => {
  if (typeof v === 'string') return v
  if (v instanceof Error) return v.stack ?? `${v.name}: ${v.message}`
  try {
    return JSON.stringify(v)
  } catch {
    return String(v)
  }
}

const pad = (n: number): string => String(n).padStart(2, '0')
export const logTime = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function createLogBuffer(now: () => number, limit = LOG_LIMIT): LogBuffer {
  const buf: string[] = []
  return {
    lines: () => [...buf],
    push(level, args) {
      buf.push(`${logTime(now())} [${level}] ${args.map(text).join(' ')}`)
      if (buf.length > limit) buf.splice(0, buf.length - limit)
    }
  }
}

let installed: LogBuffer | null = null

/** 接管 console（只接管一次），返回日志缓冲 */
export function installLogBuffer(now: () => number = Date.now): LogBuffer {
  if (installed) return installed
  const b = createLogBuffer(now)
  for (const level of ['info', 'warn', 'error'] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      b.push(level, args)
      original(...args)
    }
  }
  installed = b
  return b
}
