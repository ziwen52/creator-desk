import type { AdapterErrorKind, AdapterResult } from '../model'

export const failure = (errorKind: AdapterErrorKind, error: string): AdapterResult => ({
  ok: false,
  text: '',
  durationMs: 0,
  tokensIn: null,
  tokensOut: null,
  model: null,
  errorKind,
  error
})

export const sinceStart = (now: () => number, start: number): number => Math.max(0, now() - start)

/** 按 HTTP 状态归类错误 */
export function kindOfStatus(status: number): AdapterErrorKind {
  if (status === 401 || status === 403) return 'auth'
  if (status === 429 || status === 529 || status === 402) return 'rate_limit'
  if (status === 408 || status === 504) return 'timeout'
  return 'other'
}

/** 带超时的 fetch；超时返回 timeout 错误 */
export async function fetchJson(
  url: string,
  init: { headers: Record<string, string>; body: unknown },
  timeoutMs: number
): Promise<{ ok: true; json: unknown } | { ok: false; result: AdapterResult }> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...init.headers }, body: JSON.stringify(init.body), signal: ctl.signal })
    if (!res.ok) return { ok: false, result: failure(kindOfStatus(res.status), `接口返回 ${res.status}`) }
    try {
      return { ok: true, json: await res.json() }
    } catch {
      return { ok: false, result: failure('format', '接口返回的不是 JSON') }
    }
  } catch (e) {
    if (ctl.signal.aborted) return { ok: false, result: failure('timeout', '请求超时') }
    return { ok: false, result: failure('other', e instanceof Error ? e.message : String(e)) }
  } finally {
    clearTimeout(timer)
  }
}
