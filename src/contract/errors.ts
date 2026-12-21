/**
 * 校验错误 → 一句中文（0.7.0）。zod 的错误默认 message 是一整段 JSON（所有问题的数组），界面上不能直接显示。
 * 主进程（IPC 处理函数抛错前）和界面（errorText）都用这一个函数。不 import zod（界面打包不带 zod），按结构判断。
 */

interface IssueLike {
  message?: unknown
  path?: unknown
}

/** zod 的问题列表：取第一条的 message（同一句不重复） */
function firstIssue(issues: unknown): string | null {
  if (!Array.isArray(issues) || issues.length === 0) return null
  const msgs = [...new Set((issues as IssueLike[]).map((i) => (typeof i?.message === 'string' ? i.message.trim() : '')).filter(Boolean))]
  if (msgs.length === 0) return null
  return msgs.length === 1 ? msgs[0]! : `${msgs[0]!}（还有 ${msgs.length - 1} 处问题）`
}

/** 消息本身是 zod 那样的 JSON 数组（经过 IPC 之后只剩字符串） */
function fromJsonText(text: string): string | null {
  const start = text.indexOf('[')
  if (start < 0) return null
  try {
    return firstIssue(JSON.parse(text.slice(start)))
  } catch {
    return null
  }
}

/** 把任意错误变成给人看的一句话；zod 的校验错误取它自己的 message（schema 里写的中文） */
export function friendlyError(e: unknown): string {
  if (e && typeof e === 'object' && 'issues' in e) {
    const m = firstIssue((e as { issues: unknown }).issues)
    if (m) return m
  }
  const raw = e instanceof Error ? e.message : String(e)
  // ipcRenderer.invoke 的错误带前缀 "Error invoking remote method 'xxx': Error: "
  const text = raw.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
  return fromJsonText(text) ?? text
}

/** 校验错误换成只带一句中文的普通错误（主进程 IPC 抛给界面前用）；不是校验错误原样返回 */
export function toFriendlyError(e: unknown): unknown {
  if (e && typeof e === 'object' && 'issues' in e) return new Error(friendlyError(e))
  return e
}
