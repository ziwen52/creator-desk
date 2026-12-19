/**
 * 可注入的时钟。core 中所有「当前时间」都必须从 Clock 取，不允许直接调用 Date.now() / new Date()。
 * 生产环境用 systemClock；测试用 createManualClock() 自由快进。
 */
export interface Clock {
  /** 当前时间，Unix 毫秒时间戳 */
  now(): number
}

export const systemClock: Clock = {
  now: () => Date.now()
}

export interface ManualClock extends Clock {
  /** 时间前进 ms 毫秒（不能为负） */
  advance(ms: number): void
  /** 直接设为某一时刻 */
  set(epochMs: number): void
}

export function createManualClock(startEpochMs = 0): ManualClock {
  assertFiniteTime(startEpochMs)
  let current = startEpochMs
  return {
    now: () => current,
    advance(ms: number) {
      assertFiniteTime(ms)
      if (ms < 0) throw new RangeError('时钟不能倒退：advance() 的参数必须 >= 0')
      current += ms
    },
    set(epochMs: number) {
      assertFiniteTime(epochMs)
      current = epochMs
    }
  }
}

function assertFiniteTime(value: number): void {
  if (!Number.isFinite(value)) throw new RangeError(`无效的时间值：${value}`)
}

export { addLocalDays, localDate, localDateStart, nextLocalDay, startOfLocalDay } from './days'
