import type { WebContents } from 'electron'
import { z } from 'zod'

/** 页面桥发来的消息一律先用 zod 校验（页面内容不可信）。 */
const responseSchema = z.object({
  dir: z.literal('res'),
  id: z.number().int(),
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z.string().optional()
})
const eventSchema = z.object({ dir: z.literal('evt'), event: z.string(), data: z.unknown() })

export class BridgeError extends Error {
  constructor(
    message: string,
    readonly timedOut = false
  ) {
    super(message)
    this.name = 'BridgeError'
  }
}

interface Pending {
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  timer: NodeJS.Timeout
}

/** 主进程这一侧：通过视图 preload 给页面桥发请求、收事件。 */
export class BridgeClient {
  private seq = 0
  private readonly pending = new Map<number, Pending>()
  private readonly listeners = new Map<string, Set<(data: unknown) => void>>()

  constructor(private readonly wc: WebContents) {
    // webContents.ipc 只收这个视图自己的消息，主窗口发不进来
    wc.ipc.on('wa-bridge:message', (_e, raw: unknown) => this.receive(raw))
  }

  request<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
    if (this.wc.isDestroyed()) return Promise.reject(new BridgeError('WhatsApp 视图已关闭'))
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new BridgeError(`页面桥 ${method} 超时`, true))
      }, timeoutMs)
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
      this.wc.send('wa-bridge:request', { id, method, params })
    })
  }

  on(event: string, cb: (data: unknown) => void): () => void {
    const set = this.listeners.get(event) ?? new Set()
    set.add(cb)
    this.listeners.set(event, set)
    return () => void set.delete(cb)
  }

  /** 页面重新加载后，之前的请求都不会再有响应 */
  failAll(reason: string): void {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer)
      p.reject(new BridgeError(reason))
      this.pending.delete(id)
    }
  }

  private receive(raw: unknown): void {
    const res = responseSchema.safeParse(raw)
    if (res.success) {
      const p = this.pending.get(res.data.id)
      if (!p) return
      this.pending.delete(res.data.id)
      clearTimeout(p.timer)
      if (res.data.ok) p.resolve(res.data.result)
      else p.reject(new BridgeError(res.data.error ?? '页面桥返回错误'))
      return
    }
    const evt = eventSchema.safeParse(raw)
    if (!evt.success) return
    for (const cb of this.listeners.get(evt.data.event) ?? []) cb(evt.data.data)
  }
}
