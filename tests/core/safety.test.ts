import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { openDatabase } from '../../src/core/db'
import {
  checkSend,
  dailyLimit,
  emergencyStop,
  getSafetyState,
  recordSend,
  resume,
  saveSafetyConfig,
  windowCheck,
  DEFAULT_SAFETY_CONFIG
} from '../../src/core/safety'

/** 本地时间 2026-12-09 hh:mm */
const at = (h: number, m = 0, day = 9) => new Date(2026, 11, day, h, m).getTime()
const never = (_phone: string): boolean => false

function setup(start = at(10)) {
  const clock = createManualClock(start)
  const { db } = openDatabase({ file: ':memory:', clock })
  saveSafetyConfig(db, clock, { minIntervalSec: 60, maxIntervalSec: 120, dailyLimit: 5 })
  return { clock, db }
}

const send = (db: ReturnType<typeof setup>['db'], clock: ReturnType<typeof setup>['clock'], phone = '15550001', outcome: 'sent' | 'failed' = 'sent', kind: 'open' | 'follow' = 'open', isRefused = never) =>
  recordSend(db, clock, { phone, kind, auto: true, outcome, isRefused }, () => 0)

describe('允许发送的时间段', () => {
  it('普通时间段与跨午夜时间段', () => {
    const cfg = { ...DEFAULT_SAFETY_CONFIG, windowStart: '09:00', windowEnd: '21:00' }
    expect(windowCheck(cfg, at(8, 59))).toEqual({ inside: false, nextStart: at(9) })
    expect(windowCheck(cfg, at(9)).inside).toBe(true)
    expect(windowCheck(cfg, at(21))).toEqual({ inside: false, nextStart: at(9, 0, 10) })
    const night = { ...cfg, windowStart: '22:00', windowEnd: '02:00' }
    expect(windowCheck(night, at(23)).inside).toBe(true)
    expect(windowCheck(night, at(1, 59)).inside).toBe(true)
    expect(windowCheck(night, at(12)).inside).toBe(false)
  })

  it('不在时间段内：等到下一次开始', () => {
    const { db, clock } = setup(at(22))
    expect(checkSend(db, clock, { phone: '15550001', auto: true, isRefused: never })).toMatchObject({ ok: false, gate: 'window', retryAt: at(9, 0, 10) })
  })
})

describe('随机间隔与上限', () => {
  it('每发一条后随机间隔（最小到最大秒数之间）', () => {
    const { db, clock } = setup()
    recordSend(db, clock, { phone: '15550001', kind: 'open', auto: true, outcome: 'sent', isRefused: never }, () => 0.5)
    expect(getSafetyState(db).nextAllowedAt).toBe(at(10) + 90_000)
    expect(checkSend(db, clock, { phone: '15550002', auto: true, isRefused: never })).toMatchObject({ ok: false, gate: 'interval' })
    clock.advance(90_000)
    expect(checkSend(db, clock, { phone: '15550002', auto: true, isRefused: never }).ok).toBe(true)
  })

  it('每日上限按本地自然日计算，第二天清零', () => {
    const { db, clock } = setup()
    for (let i = 0; i < 5; i++) {
      send(db, clock, `1555000${i}`)
      clock.advance(60_000)
    }
    expect(checkSend(db, clock, { phone: '15550009', auto: true, isRefused: never })).toMatchObject({ gate: 'daily', retryAt: at(0, 0, 10) })
    clock.set(at(9, 0, 10))
    expect(checkSend(db, clock, { phone: '15550009', auto: true, isRefused: never }).ok).toBe(true)
  })

  it('每个达人每天的自动消息上限（人工确认的不算）', () => {
    const { db, clock } = setup()
    saveSafetyConfig(db, clock, { perCreatorDailyAuto: 2, dailyLimit: 100 })
    send(db, clock, '15550001', 'sent', 'follow')
    send(db, clock, '15550001', 'sent', 'follow')
    clock.advance(10 * 60_000)
    expect(checkSend(db, clock, { phone: '15550001', auto: true, isRefused: never })).toMatchObject({ gate: 'per_creator' })
    expect(checkSend(db, clock, { phone: '15550001', auto: false, isRefused: never }).ok).toBe(true)
    expect(checkSend(db, clock, { phone: '15550002', auto: true, isRefused: never }).ok).toBe(true)
  })

  it('新号预热：前 14 天每日上限从 10 逐步升到设定值', () => {
    const { db, clock } = setup()
    saveSafetyConfig(db, clock, { dailyLimit: 40, warmupEnabled: true })
    const limits: number[] = []
    for (let day = 0; day < 15; day++) {
      clock.set(at(10, 0, 9 + day))
      limits.push(dailyLimit(db, clock, never).limit!)
    }
    expect(limits[0]).toBe(10)
    expect(limits[6]).toBe(24)
    expect(limits[13]).toBe(40)
    expect(limits[14]).toBe(40)
    expect(limits.every((l, i) => i === 0 || l >= limits[i - 1]!)).toBe(true)
    clock.set(at(10, 0, 9))
    expect(dailyLimit(db, clock, never).warmupDay).toBe(1)
    saveSafetyConfig(db, clock, { warmupEnabled: false })
    expect(dailyLimit(db, clock, never)).toMatchObject({ limit: 40, warmupDay: null })
  })
})

describe('异常减半与急停', () => {
  it('近 50 条新建联失败率异常时上限减半，恢复后取消', () => {
    const { db, clock } = setup()
    saveSafetyConfig(db, clock, { dailyLimit: 40 })
    const changes: (string | null)[] = []
    for (let i = 0; i < 20; i++) changes.push(send(db, clock, `155500${10 + i}`, i < 5 ? 'failed' : 'sent'))
    expect(changes.filter(Boolean)).toEqual(['throttled'])
    expect(dailyLimit(db, clock, never)).toMatchObject({ limit: 20, throttled: true })
    for (let i = 0; i < 40; i++) changes.push(send(db, clock, `155501${10 + i}`))
    expect(changes.filter(Boolean)).toEqual(['throttled', 'recovered'])
    expect(dailyLimit(db, clock, never).limit).toBe(40)
  })

  it('拒绝率异常也减半', () => {
    const { db, clock } = setup()
    saveSafetyConfig(db, clock, { dailyLimit: 40 })
    const refused = new Set<string>()
    for (let i = 0; i < 20; i++) {
      const phone = `155500${10 + i}`
      if (i < 8) refused.add(phone)
      send(db, clock, phone, 'sent', 'open', (p) => refused.has(p))
    }
    expect(dailyLimit(db, clock, (p) => refused.has(p)).throttled).toBe(true)
  })

  it('急停后不发送，恢复后继续', () => {
    const { db, clock } = setup()
    emergencyStop(db, clock, '手动急停')
    expect(checkSend(db, clock, { phone: '15550001', auto: true, isRefused: never })).toMatchObject({ ok: false, gate: 'stopped', retryAt: null })
    resume(db, clock)
    expect(checkSend(db, clock, { phone: '15550001', auto: true, isRefused: never }).ok).toBe(true)
  })

  it('设置校验：最大间隔不能小于最小间隔', () => {
    const { db, clock } = setup()
    expect(() => saveSafetyConfig(db, clock, { minIntervalSec: 100, maxIntervalSec: 50 })).toThrow()
  })
})
