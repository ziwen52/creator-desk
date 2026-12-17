/**
 * 主用 + 备用：
 * - 主用超时、限流 / 额度用完，或连续失败 2 次 → 切到备用并通知我；30 分钟后再试主用。
 * - 并发：CLI 一次只跑一个（其他排队），API 最多同时 3 个。
 */
import type { Clock } from '../../clock'
import { isCliKind, type AdapterRequest, type AdapterResult, type ModelAdapter } from '../model'

export const BACKUP_RETRY_MS = 30 * 60_000
export const CLI_CONCURRENCY = 1
export const API_CONCURRENCY = 3

export interface RoutedResult extends AdapterResult {
  /** 实际用的适配器 */
  adapter: string | null
  /** 这次调用里切到了备用 */
  switched: boolean
}

export interface AdapterRouter {
  call(req: AdapterRequest): Promise<RoutedResult>
  /** 正在用备用（到期时间），没有返回 null */
  readonly backupUntil: number | null
  reset(): void
}

export function createSemaphore(limit: number): <T>(fn: () => Promise<T>) => Promise<T> {
  let active = 0
  const queue: (() => void)[] = []
  return async (fn) => {
    if (active >= limit) await new Promise<void>((r) => queue.push(r))
    active++
    try {
      return await fn()
    } finally {
      active--
      queue.shift()?.()
    }
  }
}

export interface RouterOptions {
  clock: Clock
  adapters: () => { primary: ModelAdapter | null; backup: ModelAdapter | null }
  /** 切到备用时通知我 */
  onSwitch: (reason: string) => void
}

export function createRouter(o: RouterOptions): AdapterRouter {
  const cli = createSemaphore(CLI_CONCURRENCY)
  const api = createSemaphore(API_CONCURRENCY)
  let failures = 0
  let backupUntil: number | null = null

  const run = (a: ModelAdapter, req: AdapterRequest): Promise<AdapterResult> => (isCliKind(a.kind) ? cli : api)(() => a.call(req))
  const tag = (r: AdapterResult, a: ModelAdapter, switched: boolean): RoutedResult => ({ ...r, adapter: a.kind, switched })
  const none = (): RoutedResult => ({ ok: false, text: '', durationMs: 0, tokensIn: null, tokensOut: null, model: null, errorKind: 'other', error: '没有设置模型', adapter: null, switched: false })

  return {
    get backupUntil() {
      return backupUntil !== null && backupUntil > o.clock.now() ? backupUntil : null
    },
    reset() {
      failures = 0
      backupUntil = null
    },
    async call(req) {
      const { primary, backup } = o.adapters()
      if (backupUntil !== null && backupUntil <= o.clock.now()) backupUntil = null
      if (backupUntil !== null && backup) return tag(await run(backup, req), backup, false)
      if (!primary) return backup ? tag(await run(backup, req), backup, false) : none()

      const r = await run(primary, req)
      if (r.ok) {
        failures = 0
        return tag(r, primary, false)
      }
      failures++
      const switchNow = r.errorKind === 'timeout' || r.errorKind === 'rate_limit' || failures >= 2
      if (!switchNow || !backup) return tag(r, primary, false)
      failures = 0
      backupUntil = o.clock.now() + BACKUP_RETRY_MS
      o.onSwitch(`主用模型${r.error ? `（${r.error}）` : ''}出错，已切到备用模型，30 分钟后再试主用`)
      return tag(await run(backup, req), backup, true)
    }
  }
}
