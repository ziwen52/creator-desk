/**
 * 0.7.0 发送节奏分两种：主动消息（开场白、跟进、再次联系）用随机间隔；回复（对方最近 24 小时内发过消息后）用较短的回复间隔。
 * 每日上限、急停、时间段对两种都生效。号码和内容都是虚构的测试数据。
 */
import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { openDatabase } from '../../src/core/db'
import { enqueue, isReplyTask } from '../../src/core/outbox'
import { checkSend, DEFAULT_SAFETY_CONFIG, emergencyStop, recordSend, saveSafetyConfig } from '../../src/core/safety'
import { STAGE } from '../../src/core/stages'
import { setupFlow } from '../helpers/flow-setup'

const HOUR = 3_600_000
const never = (): boolean => false
const at = (h: number) => new Date(2026, 11, 9, h, 0).getTime()

describe('两种间隔', () => {
  it('默认回复间隔 3–8 秒；不合理的设置给一句中文', () => {
    expect([DEFAULT_SAFETY_CONFIG.replyMinIntervalSec, DEFAULT_SAFETY_CONFIG.replyMaxIntervalSec]).toEqual([3, 8])
    const clock = createManualClock(at(10))
    const { db } = openDatabase({ file: ':memory:', clock })
    expect(() => saveSafetyConfig(db, clock, { replyMinIntervalSec: 10, replyMaxIntervalSec: 5 })).toThrow('回复间隔最大值不能小于最小值')
  })

  it('发完一条：下一条回复隔回复间隔，下一条主动消息隔随机间隔；急停、每日上限对回复照样生效', () => {
    const clock = createManualClock(at(10))
    const { db } = openDatabase({ file: ':memory:', clock })
    saveSafetyConfig(db, clock, { minIntervalSec: 60, maxIntervalSec: 120, replyMinIntervalSec: 3, replyMaxIntervalSec: 8, dailyLimit: 2 })
    recordSend(db, clock, { phone: '15550001', kind: 'other', auto: false, outcome: 'sent', isRefused: never }, () => 0)
    clock.advance(4000)
    expect(checkSend(db, clock, { phone: '15550002', auto: false, isRefused: never, reply: true }).ok).toBe(true)
    expect(checkSend(db, clock, { phone: '15550002', auto: false, isRefused: never }).ok).toBe(false)
    recordSend(db, clock, { phone: '15550002', kind: 'other', auto: false, outcome: 'sent', isRefused: never }, () => 0)
    clock.advance(4000)
    const daily = checkSend(db, clock, { phone: '15550003', auto: false, isRefused: never, reply: true })
    expect(daily.ok ? null : daily.gate).toBe('daily')
    emergencyStop(db, clock, '测试')
    const stopped = checkSend(db, clock, { phone: '15550003', auto: false, isRefused: never, reply: true })
    expect(stopped.ok ? null : stopped.gate).toBe('stopped')
  })

  it('什么算回复：不是主动消息，且对方 24 小时内发过消息', () => {
    const now = at(12)
    expect(isReplyTask({ key: 'manual:1:2:x' }, now - HOUR, now)).toBe(true)
    expect(isReplyTask({ key: 'ai:5' }, now - HOUR, now)).toBe(true)
    expect(isReplyTask({ key: 'manual:1:2:x' }, now - 25 * HOUR, now)).toBe(false)
    expect(isReplyTask({ key: 'manual:1:2:x' }, null, now)).toBe(false)
    for (const key of ['open:1', 'follow:1:2:0', 'recontact:1:2027-01-01', 'remind:1:x:1:0']) expect(isReplyTask({ key }, now - HOUR, now)).toBe(false)
  })
})

describe('发件箱按两种节奏发', () => {
  it('对方刚回复：两条手动回复隔几秒就发；开场白仍等随机间隔', async () => {
    const s = setupFlow({ templates: false })
    saveSafetyConfig(s.db, s.clock, { replyMinIntervalSec: 3, replyMaxIntervalSec: 3 })
    const c = s.creator('15550701', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'hello')
    const task = (key: string) => enqueue(s.db, s.clock, { key, creatorId: c.id, phone: c.phone, scheduledAt: s.clock.now(), body: `测试 ${key}`, images: [], source: '手动选素材', mode: 'auto' })
    await s.outbox.tick()
    task('manual:a')
    task('manual:b')
    expect((await s.outbox.tick()).outcome).toBe('sent')
    s.clock.advance(4000)
    expect((await s.outbox.tick()).outcome).toBe('sent')

    const d = s.creator('15550702')
    enqueue(s.db, s.clock, { key: `open:${d.id}`, creatorId: d.id, phone: d.phone, scheduledAt: s.clock.now(), body: '测试开场', images: [], source: '开场白', mode: 'auto' })
    s.clock.advance(4000)
    expect((await s.outbox.tick()).outcome).toBe('waiting')
    s.clock.advance(30_000)
    expect((await s.outbox.tick()).outcome).toBe('sent')
  })
})
