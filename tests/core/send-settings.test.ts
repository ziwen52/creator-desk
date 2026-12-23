import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { createFakeConnection } from '../../src/core/connection'
import { upsertCreator } from '../../src/core/creators'
import { listSettingChanges, openDatabase, SettingsInvalidError } from '../../src/core/db'
import { createOutbox, enqueue, estimateNextSend, getOutboxSettings, getTask, saveOutboxSettings } from '../../src/core/outbox'
import {
  checkSend,
  dailyLimit,
  DEFAULT_SAFETY_CONFIG,
  emergencyStop,
  getSafetyConfig,
  getSafetyState,
  recordSend,
  safetyConfigProblems,
  saveSafetyConfig,
  windowCheck
} from '../../src/core/safety'

/** 本地时间 2026-12-09 hh:mm */
const at = (h: number, m = 0, day = 9) => new Date(2026, 11, day, h, m).getTime()
const never = (_phone: string): boolean => false

function setup(start = at(10)) {
  const clock = createManualClock(start)
  const { db } = openDatabase({ file: ':memory:', clock })
  return { clock, db }
}
type Ctx = ReturnType<typeof setup>
const sendOne = ({ db, clock }: Ctx, phone = '15550001') =>
  recordSend(db, clock, { phone, kind: 'open', auto: true, outcome: 'sent', isRefused: never }, () => 0)

/** 期望抛出 SettingsInvalidError，并返回全部问题 */
const problemsOf = (fn: () => unknown): string[] => {
  try {
    fn()
  } catch (e) {
    expect(e).toBeInstanceOf(SettingsInvalidError)
    return (e as SettingsInvalidError).problems
  }
  throw new Error('应该拒绝保存')
}

describe('默认值', () => {
  it('间隔 45–90 秒、每日 40、09:00–20:00、预热关闭、每人 3 条、人工确认、72 小时、there', () => {
    const { db } = setup()
    expect(getSafetyConfig(db)).toMatchObject({
      minIntervalSec: 45,
      maxIntervalSec: 90,
      dailyLimit: 40,
      windowStart: '09:00',
      windowEnd: '20:00',
      warmupEnabled: false,
      perCreatorDailyAuto: 3
    })
    expect(getOutboxSettings(db)).toEqual({ defaultMode: 'manual', expireHours: 72, defaultName: 'there' })
  })
})

describe('0.7.2 上限可以设为不限', () => {
  it('默认关闭；打开每日不限后不按上限拦，预热和异常减半不起作用，时间段和间隔照常；关闭后恢复原来的数字', () => {
    const { db, clock } = setup()
    expect(getSafetyConfig(db)).toMatchObject({ dailyUnlimited: false, perCreatorUnlimited: false })
    saveSafetyConfig(db, clock, { dailyLimit: 1, windowAllDay: true })
    const send = () => recordSend(db, clock, { phone: '15550001', kind: 'other', auto: false, outcome: 'sent', isRefused: never })
    const check = () => checkSend(db, clock, { phone: '15550002', auto: false, isRefused: never })
    send()
    expect(check()).toMatchObject({ ok: false, gate: 'interval' })
    clock.advance(120_000)
    expect(check()).toMatchObject({ ok: false, gate: 'daily' })
    saveSafetyConfig(db, clock, { dailyUnlimited: true, warmupEnabled: true })
    expect(check()).toEqual({ ok: true })
    expect(dailyLimit(db, clock, never)).toMatchObject({ limit: null, usedToday: 1 })
    saveSafetyConfig(db, clock, { dailyUnlimited: false, warmupEnabled: false })
    expect(getSafetyConfig(db).dailyLimit).toBe(1)
    expect(check()).toMatchObject({ ok: false, gate: 'daily' })
  })

  it('同一个人的自动消息不限：不再按条数拦', () => {
    const { db, clock } = setup()
    saveSafetyConfig(db, clock, { perCreatorDailyAuto: 1, windowAllDay: true })
    recordSend(db, clock, { phone: '15550001', kind: 'other', auto: true, outcome: 'sent', isRefused: never })
    clock.advance(120_000)
    const check = () => checkSend(db, clock, { phone: '15550001', auto: true, isRefused: never })
    expect(check()).toMatchObject({ ok: false, gate: 'per_creator' })
    saveSafetyConfig(db, clock, { perCreatorUnlimited: true })
    expect(check()).toEqual({ ok: true })
  })
})

describe('参数校验', () => {
  it('正式模式下随机间隔最小值不能低于 30 秒；开发模式允许低到 5 秒', () => {
    const ctx = setup()
    expect(problemsOf(() => saveSafetyConfig(ctx.db, ctx.clock, { minIntervalSec: 29 }))).toContain('正式模式下随机间隔最小值不能低于 30 秒')
    expect(saveSafetyConfig(ctx.db, ctx.clock, { minIntervalSec: 30 }).config.minIntervalSec).toBe(30)
    expect(saveSafetyConfig(ctx.db, ctx.clock, { minIntervalSec: 5, maxIntervalSec: 10 }, { dev: true }).config.minIntervalSec).toBe(5)
    expect(problemsOf(() => saveSafetyConfig(ctx.db, ctx.clock, { minIntervalSec: 4 }, { dev: true }))).toContain('随机间隔最小值不能低于 5 秒')
  })

  it('同一份设置：开发模式通过、正式模式不通过', () => {
    const cfg = { ...DEFAULT_SAFETY_CONFIG, minIntervalSec: 10, maxIntervalSec: 20 }
    expect(safetyConfigProblems(cfg, at(10), { dev: true })).toEqual([])
    expect(safetyConfigProblems(cfg, at(10))).toEqual(['正式模式下随机间隔最小值不能低于 30 秒'])
  })

  it('不合理的值一次列出全部问题，并且不保存、不记日志', () => {
    const ctx = setup()
    const before = getSafetyConfig(ctx.db)
    const problems = problemsOf(() =>
      saveSafetyConfig(ctx.db, ctx.clock, { minIntervalSec: 120, maxIntervalSec: 60, dailyLimit: 0, perCreatorDailyAuto: 0, windowStart: '10:00', windowEnd: '10:00' })
    )
    expect(problems).toEqual([
      '随机间隔最大值不能小于最小值',
      '每日上限应在 1–1000 条之间',
      '每个达人每天最多自动消息数应在 1–50 条之间',
      '允许发送的开始和结束时间不能相同'
    ])
    expect(getSafetyConfig(ctx.db)).toEqual(before)
    expect(listSettingChanges(ctx.db)).toEqual([])
  })

  it('非整数、时间格式不对、预热开始日期在未来', () => {
    const ctx = setup()
    expect(problemsOf(() => saveSafetyConfig(ctx.db, ctx.clock, { dailyLimit: 2.5 }))).toEqual(['每日上限必须是整数'])
    expect(problemsOf(() => saveSafetyConfig(ctx.db, ctx.clock, { windowEnd: '25:00' }))).toEqual(['允许发送的结束时间应为 HH:MM'])
    expect(problemsOf(() => saveSafetyConfig(ctx.db, ctx.clock, { dailyLimit: Number.NaN }))).toEqual(['每日上限必须是整数'])
    expect(problemsOf(() => saveSafetyConfig(ctx.db, ctx.clock, { warmupEnabled: true, warmupStartedAt: at(0, 0, 11) }))).toEqual(['预热开始日期不能晚于今天'])
  })

  it('发件箱设置：过期时限 1–720 小时、默认称呼不能为空、模式只能二选一', () => {
    const ctx = setup()
    expect(problemsOf(() => saveOutboxSettings(ctx.db, ctx.clock, { expireHours: 0 }))).toEqual(['过期时限应在 1–720 小时之间'])
    expect(problemsOf(() => saveOutboxSettings(ctx.db, ctx.clock, { expireHours: 721 }))).toEqual(['过期时限应在 1–720 小时之间'])
    expect(problemsOf(() => saveOutboxSettings(ctx.db, ctx.clock, { defaultName: '   ' }))).toEqual(['默认称呼不能为空'])
    expect(problemsOf(() => saveOutboxSettings(ctx.db, ctx.clock, { defaultMode: 'turbo' as never }))).toHaveLength(1)
    expect(saveOutboxSettings(ctx.db, ctx.clock, { defaultName: '  friend ', defaultMode: 'auto' }).config).toEqual({ defaultMode: 'auto', expireHours: 72, defaultName: 'friend' })
  })
})

describe('修改记录', () => {
  it('每项修改记一条：改了什么、从多少改成多少；没改的不记', () => {
    const ctx = setup()
    saveSafetyConfig(ctx.db, ctx.clock, { dailyLimit: 30, minIntervalSec: 60, maxIntervalSec: 90 })
    ctx.clock.advance(1000)
    saveSafetyConfig(ctx.db, ctx.clock, { dailyLimit: 30 })
    saveOutboxSettings(ctx.db, ctx.clock, { expireHours: 48, defaultMode: 'manual' })
    saveSafetyConfig(ctx.db, ctx.clock, { warmupEnabled: true, warmupStartedAt: at(15, 30, 7) })
    const log = listSettingChanges(ctx.db).map(({ label, from, to }) => `${label}：${from} → ${to}`)
    expect(log).toEqual([
      '过期任务不补发的时限：72 小时 → 48 小时',
      '新号预热：关 → 开',
      '预热开始日期：无 → 2026-12-07',
      '随机间隔最小值：45 秒 → 60 秒',
      '每日上限：40 → 30'
    ])
  })
})

describe('修改后立即生效', () => {
  it('每日上限改小：下一次检查就按新上限拦住', () => {
    const ctx = setup()
    saveSafetyConfig(ctx.db, ctx.clock, { minIntervalSec: 30, maxIntervalSec: 30 })
    sendOne(ctx, '15550001')
    ctx.clock.advance(31_000)
    sendOne(ctx, '15550002')
    ctx.clock.advance(31_000)
    expect(checkSend(ctx.db, ctx.clock, { phone: '15550003', auto: true, isRefused: never }).ok).toBe(true)
    saveSafetyConfig(ctx.db, ctx.clock, { dailyLimit: 2 })
    expect(checkSend(ctx.db, ctx.clock, { phone: '15550003', auto: true, isRefused: never })).toMatchObject({ ok: false, gate: 'daily' })
  })

  it('时间段改了：马上按新的时间段判断', () => {
    const ctx = setup(at(19, 30))
    expect(checkSend(ctx.db, ctx.clock, { phone: '15550001', auto: true, isRefused: never }).ok).toBe(true)
    saveSafetyConfig(ctx.db, ctx.clock, { windowStart: '09:00', windowEnd: '19:00' })
    expect(checkSend(ctx.db, ctx.clock, { phone: '15550001', auto: true, isRefused: never })).toMatchObject({ ok: false, gate: 'window', retryAt: at(9, 0, 10) })
  })

  it('随机间隔改小：已经定下的下一条最早时间跟着收紧', () => {
    const ctx = setup()
    saveSafetyConfig(ctx.db, ctx.clock, { minIntervalSec: 600, maxIntervalSec: 600 })
    sendOne(ctx)
    expect(getSafetyState(ctx.db).nextAllowedAt).toBe(at(10, 10))
    saveSafetyConfig(ctx.db, ctx.clock, { minIntervalSec: 5, maxIntervalSec: 10 }, { dev: true })
    expect(getSafetyState(ctx.db).nextAllowedAt).toBe(at(10) + 10_000)
    ctx.clock.advance(10_000)
    expect(checkSend(ctx.db, ctx.clock, { phone: '15550002', auto: true, isRefused: never }).ok).toBe(true)
  })

  it('预热：按选的开始日期算第几天和今日上限', () => {
    const ctx = setup()
    saveSafetyConfig(ctx.db, ctx.clock, { dailyLimit: 36, warmupEnabled: true, warmupStartedAt: at(8, 0, 6) })
    // 12-06 是第 1 天，12-09 是第 4 天：10 + (36-10) × 3/13 = 16
    expect(dailyLimit(ctx.db, ctx.clock, never)).toMatchObject({ warmupDay: 4, limit: 16 })
    saveSafetyConfig(ctx.db, ctx.clock, { warmupEnabled: false })
    expect(dailyLimit(ctx.db, ctx.clock, never)).toMatchObject({ warmupDay: null, limit: 36 })
    expect(getSafetyConfig(ctx.db).warmupStartedAt).toBeNull()
  })

  it('过期时限改了：下一次 tick 就按新时限取消', async () => {
    const ctx = setup()
    const conn = createFakeConnection(ctx.clock)
    conn.addContact('15550001')
    upsertCreator(ctx.db, ctx.clock, '15550001', '达人')
    const ob = createOutbox({ db: ctx.db, clock: ctx.clock, connection: conn, imagesDir: 'images', random: () => 0 })
    const task = enqueue(ctx.db, ctx.clock, { key: 'follow:1:2', phone: '15550001', scheduledAt: at(10) - 30 * 3_600_000, body: 'hi', source: '测试' })
    saveOutboxSettings(ctx.db, ctx.clock, { expireHours: 24 })
    await ob.tick() // 先核对发送中的任务
    await ob.tick()
    expect(getTask(ctx.db, task!.id)).toMatchObject({ status: 'cancelled' })
    expect(getTask(ctx.db, task!.id)?.reason).toContain('24 小时')
    expect(conn.sent).toHaveLength(0)
  })
})

describe('下一条预计发送时间', () => {
  it('没有任务、随机间隔、不在时间段、急停', () => {
    const ctx = setup(at(19, 59))
    expect(estimateNextSend(ctx.db, ctx.clock, never)).toEqual({ at: null, reason: '发件箱没有待发任务' })
    enqueue(ctx.db, ctx.clock, { key: 'follow:1:2', phone: '15550001', scheduledAt: at(19, 59), body: 'hi', source: '测试' })
    expect(estimateNextSend(ctx.db, ctx.clock, never).at).toBe(at(19, 59))
    sendOne(ctx) // 随机间隔 45 秒，仍在 20:00 之前
    expect(estimateNextSend(ctx.db, ctx.clock, never)).toMatchObject({ at: at(19, 59) + 45_000, reason: '随机间隔' })
    saveSafetyConfig(ctx.db, ctx.clock, { minIntervalSec: 90, maxIntervalSec: 120 })
    sendOne(ctx) // 随机间隔 90 秒，超过 20:00，等明天 9 点
    expect(estimateNextSend(ctx.db, ctx.clock, never).at).toBe(at(9, 0, 10))
    emergencyStop(ctx.db, ctx.clock, '测试')
    expect(estimateNextSend(ctx.db, ctx.clock, never).at).toBeNull()
  })
})

describe('全天可发送', () => {
  const check = ({ db, clock }: Ctx, phone = '15550001') => checkSend(db, clock, { phone, auto: true, isRefused: never })

  it('默认关闭；打开后任意时刻都在时间段内', () => {
    const ctx = setup(at(3))
    expect(getSafetyConfig(ctx.db).windowAllDay).toBe(false)
    expect(check(ctx)).toMatchObject({ ok: false, gate: 'window' })
    saveSafetyConfig(ctx.db, ctx.clock, { windowAllDay: true })
    for (const [h, m] of [[0, 0], [3, 0], [8, 59], [20, 0], [23, 59]] as const) {
      expect(windowCheck(getSafetyConfig(ctx.db), at(h, m)).inside).toBe(true)
    }
    expect(check(ctx).ok).toBe(true)
  })

  it('关闭后恢复原来的时间段（开始 / 结束没有被清空）', () => {
    const ctx = setup(at(3))
    saveSafetyConfig(ctx.db, ctx.clock, { windowStart: '08:30', windowEnd: '18:00' })
    saveSafetyConfig(ctx.db, ctx.clock, { windowAllDay: true })
    expect(getSafetyConfig(ctx.db)).toMatchObject({ windowAllDay: true, windowStart: '08:30', windowEnd: '18:00' })
    saveSafetyConfig(ctx.db, ctx.clock, { windowAllDay: false })
    expect(getSafetyConfig(ctx.db)).toMatchObject({ windowAllDay: false, windowStart: '08:30', windowEnd: '18:00' })
    expect(check(ctx)).toMatchObject({ ok: false, gate: 'window', retryAt: at(8, 30) })
  })

  it('校验规则不变：开关关闭时开始 = 结束仍是错误；时间格式照样检查', () => {
    const ctx = setup()
    expect(problemsOf(() => saveSafetyConfig(ctx.db, ctx.clock, { windowStart: '10:00', windowEnd: '10:00' }))).toEqual(['允许发送的开始和结束时间不能相同'])
    expect(problemsOf(() => saveSafetyConfig(ctx.db, ctx.clock, { windowAllDay: true, windowEnd: '24:00' }))).toEqual(['允许发送的结束时间应为 HH:MM'])
    expect(problemsOf(() => saveSafetyConfig(ctx.db, ctx.clock, { windowAllDay: 'yes' as never }))).toEqual(['全天可发送开关不正确'])
    // 开始 = 结束不代表全天
    expect(windowCheck({ ...DEFAULT_SAFETY_CONFIG, windowStart: '10:00', windowEnd: '20:00' }, at(3)).inside).toBe(false)
  })

  it('每日上限、随机间隔、每个达人上限、急停照常生效', () => {
    const ctx = setup(at(2))
    saveSafetyConfig(ctx.db, ctx.clock, { windowAllDay: true, minIntervalSec: 60, maxIntervalSec: 60, dailyLimit: 3, perCreatorDailyAuto: 1 })
    sendOne(ctx, '15550001')
    expect(check(ctx, '15550002')).toMatchObject({ ok: false, gate: 'interval' })
    ctx.clock.advance(60_000)
    expect(check(ctx, '15550001')).toMatchObject({ ok: false, gate: 'per_creator' })
    sendOne(ctx, '15550002')
    ctx.clock.advance(60_000)
    sendOne(ctx, '15550003')
    ctx.clock.advance(60_000)
    expect(check(ctx, '15550004')).toMatchObject({ ok: false, gate: 'daily' })
    emergencyStop(ctx.db, ctx.clock, '测试')
    expect(check(ctx, '15550004')).toMatchObject({ ok: false, gate: 'stopped' })
  })

  it('下一条预计只受间隔和每日上限影响', () => {
    const ctx = setup(at(23, 50))
    saveSafetyConfig(ctx.db, ctx.clock, { windowAllDay: true, minIntervalSec: 120, maxIntervalSec: 120, dailyLimit: 2 })
    enqueue(ctx.db, ctx.clock, { key: 'follow:1:2', phone: '15550009', scheduledAt: at(23, 50), body: 'hi', source: '测试' })
    expect(estimateNextSend(ctx.db, ctx.clock, never).at).toBe(at(23, 50))
    sendOne(ctx) // 间隔 2 分钟；深夜也不等时间段
    expect(estimateNextSend(ctx.db, ctx.clock, never)).toMatchObject({ at: at(23, 52), reason: '随机间隔' })
    ctx.clock.advance(120_000)
    sendOne(ctx, '15550002') // 今天已达上限：等到明天 0 点（不是时间段开始）
    expect(estimateNextSend(ctx.db, ctx.clock, never)).toMatchObject({ at: at(0, 0, 10), reason: '今天已达每日上限，明天再发' })
  })

  it('开关的修改记进设置日志', () => {
    const ctx = setup()
    saveSafetyConfig(ctx.db, ctx.clock, { windowAllDay: true })
    expect(listSettingChanges(ctx.db).map(({ label, from, to }) => `${label}：${from} → ${to}`)).toEqual(['全天可发送：关 → 开'])
  })
})
