/**
 * 最近的运行日志（只在内存里，最多 LOG_LIMIT 行）：「关于与诊断 → 导出日志」时写进文件。
 * 接管 console.info / warn / error，原样照常输出。日志里本来就不写密钥（见 CLAUDE.md）。
 * 导出时遮盖号码（只留后四位）和邮箱（buildLogExport），内存里的原样不动。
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

// ---------- 导出时的遮盖 ----------

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
/** 一串数字（可以带 +、空格、横线、括号），数字够 7 位就当号码 */
const DIGITS = /\+?\(?\d[\d \-()]*\d/g
const MIN_PHONE_DIGITS = 7
/** 日期（2026-12-21、2026-12-21 05）不是号码 */
const DATE = /^\d{4}-\d{1,2}-\d{1,2}( \d{1,2})?$/

/** 号码只留后四位（******8437），邮箱换成 [邮箱]；WhatsApp 的 @lid / @c.us 编号按号码处理 */
export function maskSensitive(text: string): string {
  return text.replace(EMAIL, (m) => (/@(lid|c\.us|s\.whatsapp\.net|g\.us)$/i.test(m) ? m : '[邮箱]')).replace(DIGITS, (m) => {
    const digits = m.replace(/\D/g, '')
    if (digits.length < MIN_PHONE_DIGITS || DATE.test(m)) return m
    return `******${digits.slice(-4)}`
  })
}

/** 日志行开头的时间是自己写的，不遮盖；后面的内容遮盖 */
export function maskLogLine(line: string): string {
  const m = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} )(.*)$/s.exec(line)
  return m ? m[1] + maskSensitive(m[2]!) : maskSensitive(line)
}

export interface LogExportInput {
  header: string[]
  changes: { at: number; scope: string; label: string; from: string; to: string }[]
  /** 旧数据检查结果（只有记录编号和时间，不含号码） */
  audit?: string[]
  lines: string[]
}

/** 导出的文本：开头的应用信息 + 最近的设置修改 + 运行日志；设置修改和日志里的号码、邮箱都遮盖 */
export function buildLogExport(input: LogExportInput): string {
  return [
    ...input.header,
    '',
    '== 最近的设置修改 ==',
    ...input.changes.map((c) => `${logTime(c.at)} ${c.scope} · ${c.label}：${maskSensitive(c.from)} → ${maskSensitive(c.to)}`),
    '',
    ...(input.audit ? ['== 旧数据检查（已删除达人的数据有没有关联到新达人，只读）==', ...input.audit, ''] : []),
    `== 运行日志（本次启动以来，最多 ${LOG_LIMIT} 行；号码只留后四位，邮箱已遮盖）==`,
    ...input.lines.map(maskLogLine)
  ].join('\r\n')
}
