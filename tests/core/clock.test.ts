import { describe, expect, it } from 'vitest'
import { createManualClock, systemClock } from '../../src/core/clock'

describe('clock', () => {
  it('systemClock 返回当前真实时间', () => {
    const before = Date.now()
    const now = systemClock.now()
    expect(now).toBeGreaterThanOrEqual(before)
    expect(now).toBeLessThanOrEqual(Date.now())
  })

  it('手动时钟可以快进和直接设置', () => {
    const clock = createManualClock(1_000)
    expect(clock.now()).toBe(1_000)
    clock.advance(24 * 60 * 60 * 1000)
    expect(clock.now()).toBe(1_000 + 86_400_000)
    clock.set(5)
    expect(clock.now()).toBe(5)
  })

  it('不允许倒退或无效值', () => {
    const clock = createManualClock()
    expect(() => clock.advance(-1)).toThrow(RangeError)
    expect(() => clock.set(Number.NaN)).toThrow(RangeError)
    expect(() => createManualClock(Number.POSITIVE_INFINITY)).toThrow(RangeError)
    expect(clock.now()).toBe(0)
  })
})
