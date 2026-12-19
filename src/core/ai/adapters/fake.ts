/**
 * 测试用适配器：按预设顺序返回固定内容，能模拟所有错误类型；记录每次调用。
 * 所有自动化测试都用它，不调用真实模型。
 */
import type { AdapterErrorKind, AdapterRequest, AdapterResult, ModelAdapter, VisionRequest } from '../model'

export type FakeStep =
  | { text: string; delayMs?: number }
  | { error: AdapterErrorKind; message?: string; delayMs?: number }
  /** 由测试手动放行：调用会一直挂起，直到 release() */
  | { hold: true }

export interface FakeAdapter extends ModelAdapter {
  calls: AdapterRequest[]
  /** 追加预设结果（按顺序用完；用完后重复最后一个，没有就报 other 错误） */
  push(...steps: FakeStep[]): void
  /** 放行挂起的调用 */
  release(step: Exclude<FakeStep, { hold: true }>): void
  readonly pending: number
  /** 看图调用（see）；也会记进 calls。vision 为 false 时不支持看图 */
  seen: VisionRequest[]
  vision: boolean
}

export function createFakeAdapter(kind: 'fake' = 'fake', model = 'fake-model', options: { vision?: boolean } = {}): FakeAdapter {
  const queue: FakeStep[] = []
  let last: FakeStep | null = null
  const waiting: ((s: Exclude<FakeStep, { hold: true }>) => void)[] = []
  const calls: AdapterRequest[] = []
  const seen: VisionRequest[] = []

  const result = (s: Exclude<FakeStep, { hold: true }>, req: AdapterRequest): AdapterResult => {
    if ('error' in s) {
      return { ok: false, text: '', durationMs: 1, tokensIn: null, tokensOut: null, model, errorKind: s.error, error: s.message ?? `模拟错误：${s.error}` }
    }
    return { ok: true, text: s.text, durationMs: 1, tokensIn: req.system.length + req.user.length, tokensOut: s.text.length, model, errorKind: null, error: null }
  }

  const fake: FakeAdapter = {
    kind,
    calls,
    seen,
    vision: options.vision ?? true,
    supportsVision: async () => fake.vision,
    async see(req) {
      seen.push(req)
      return fake.call(req)
    },
    push: (...steps) => void queue.push(...steps),
    release(step) {
      const w = waiting.shift()
      if (w) w(step)
    },
    get pending() {
      return waiting.length
    },
    async call(req) {
      calls.push(req)
      const step = queue.shift() ?? last
      if (step) last = step
      if (!step) return result({ error: 'other', message: '没有预设结果' }, req)
      if ('hold' in step) return result(await new Promise<Exclude<FakeStep, { hold: true }>>((r) => waiting.push(r)), req)
      if (step.delayMs) await new Promise((r) => setTimeout(r, step.delayMs))
      return result(step, req)
    }
  }
  return fake
}
