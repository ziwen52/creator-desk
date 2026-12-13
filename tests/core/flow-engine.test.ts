import { describe, expect, it } from 'vitest'
import { enqueueOpeners, listTasks } from '../../src/core/outbox'
import { evaluateCreator, explain, handleIncoming, ignoreCreator, listLog, pendingReplies, planFor, setIntent, setStageManually } from '../../src/core/flow'
import { listCreators } from '../../src/core/creators'
import { DAY, HOUR, MIN, setupFlow } from '../helpers/flow-setup'

/** 发开场白并发出去，返回达人 */
async function opened(s: ReturnType<typeof setupFlow>, phone = '15550001') {
  const c = s.creator(phone)
  enqueueOpeners(s.db, s.clock, [c.id], 'auto')
  await s.flush()
  expect(s.get(c.id).stage).toBe('已建联')
  return c
}

describe('已建联：对方没回复的跟进', () => {
  it('不回复 → 48 小时后第 2 轮 → 再 72 小时后第 3 轮 → 之后不再发', async () => {
    const s = setupFlow()
    const c = await opened(s)
    await s.advance(47 * HOUR)
    expect(s.sentTo(c.phone)).toHaveLength(1)
    await s.advance(1 * HOUR + 20 * MIN)
    expect(s.sentTo(c.phone).map((m) => m.text)).toEqual(['测试话术：开场 达人01', '测试话术：跟进2 达人01'])
    await s.advance(71 * HOUR)
    expect(s.sentTo(c.phone)).toHaveLength(2)
    await s.advance(1 * HOUR + 20 * MIN)
    expect(s.sentTo(c.phone).map((m) => m.text)[2]).toBe('测试话术：跟进3 达人01')
    await s.advance(10 * DAY, HOUR)
    expect(s.sentTo(c.phone)).toHaveLength(3)
    const plan = planFor(s.ctx, s.get(c.id))
    expect(plan.next).toBeNull()
    expect(plan.note).toContain('轮次用完')
    expect(listTasks(s.db).map((t) => t.key.split(':').slice(0, 3).join(':'))).toEqual([`follow:${c.id}:3`, `follow:${c.id}:2`, `open:${c.id}`])
  })

  it('第 2 轮之前回复 → 已回复，停止跟进，进入「达人有新回复」', async () => {
    const s = setupFlow()
    const c = await opened(s)
    await s.advance(20 * HOUR)
    s.conn.simulateReply(c.phone, 'hi, tell me more')
    expect(s.get(c.id).stage).toBe('已回复')
    expect(pendingReplies(s.ctx).map((r) => r.creatorId)).toEqual([c.id])
    await s.advance(7 * DAY, HOUR)
    expect(s.sentTo(c.phone)).toHaveLength(1)
    const log = listLog(s.db, c.id)
    expect(log[0]).toMatchObject({ kind: 'stage', from: '已建联', to: '已回复', auto: true, undoable: true })
  })

  it('同一达人重复计算 100 次不产生重复任务', async () => {
    const s = setupFlow()
    const c = await opened(s)
    s.clock.advance(49 * HOUR)
    for (let i = 0; i < 100; i++) {
      evaluateCreator(s.ctx, s.get(c.id))
      s.engine.tick()
    }
    expect(s.tasksFor(c.id).filter((t) => t.key.startsWith('follow:'))).toHaveLength(1)
    await s.flush()
    for (let i = 0; i < 100; i++) s.engine.tick()
    expect(s.tasksFor(c.id).filter((t) => t.key.startsWith('follow:'))).toHaveLength(1)
  })
})

describe('达人主动联系', () => {
  it('陌生号码发来消息 → 自动建档（主动联系 / 资料收集中），弹出索取资料的草稿，直接进入自动流程', async () => {
    const s = setupFlow()
    s.conn.addContact('15559999')
    s.conn.simulateReply('15559999', 'Hi, I saw your post')
    const c = listCreators(s.db)[0]!
    expect(c).toMatchObject({ phone: '15559999', stage: '资料收集中', source: '主动联系' })
    expect(pendingReplies(s.ctx).map((r) => r.creatorId)).toEqual([c.id])
    expect(s.alertsFor(c.id).map((a) => a.kind).sort()).toEqual(['draft', 'new_inbound'])
    // 停留 2 天且没有新回复 → 发第 1 次索取资料提醒
    await s.advance(2 * DAY + 20 * MIN)
    expect(s.sentTo(c.phone)).toHaveLength(1)
    expect(s.sentTo(c.phone)[0]!.text).toMatch(/^测试话术：ask_info/)
  })

  it('群聊、广播、服务号、我的号码、忽略名单不建档', () => {
    const s = setupFlow()
    const msg = (phone: string, chatId = `${phone}@c.us`) => ({ id: `X${phone}${chatId}`, chatId, phone, direction: 'in' as const, at: s.clock.now(), type: 'chat', text: 'hello' })
    handleIncoming(s.ctx, msg('15551111', '15551111-123@g.us'), 'live')
    handleIncoming(s.ctx, msg('15551112', 'status@broadcast'), 'live')
    handleIncoming(s.ctx, msg('15551113', '15551113@newsletter'), 'live')
    handleIncoming(s.ctx, msg('0'), 'live')
    expect(listCreators(s.db)).toHaveLength(0)
    handleIncoming(s.ctx, msg('15551114'), 'live')
    expect(listCreators(s.db)).toHaveLength(1)
  })

  it('「忽略此号码」后删除记录、取消待发任务，以后不再建档', async () => {
    const s = setupFlow()
    s.conn.addContact('15559998')
    s.conn.simulateReply('15559998', 'hello')
    const c = listCreators(s.db)[0]!
    ignoreCreator(s.ctx, c.id, '同事')
    expect(listCreators(s.db)).toHaveLength(0)
    s.conn.simulateReply('15559998', 'hello again')
    expect(listCreators(s.db)).toHaveLength(0)
  })
})

describe('暂不感兴趣与再次联系', () => {
  it('暂不感兴趣 + 再联系日期 → 到期发 1 条再次联系，阶段回到已建联并继续按已建联的规则', async () => {
    const s = setupFlow()
    const c = await opened(s)
    s.conn.simulateReply(c.phone, 'not now, maybe later')
    setIntent(s.ctx, c.id, { intent: '暂不感兴趣', recontactOn: '2026-12-05', source: '手动' })
    expect(s.get(c.id)).toMatchObject({ stage: '暂不感兴趣', intent: '暂不感兴趣', intentSource: '手动', recontactOn: '2026-12-05' })
    await s.advance(3 * DAY, HOUR)
    expect(s.sentTo(c.phone)).toHaveLength(1)
    await s.advance(2 * DAY, HOUR)
    const texts = s.sentTo(c.phone).map((m) => m.text)
    expect(texts).toEqual(['测试话术：开场 达人01', '测试话术：再次联系 达人01'])
    expect(s.get(c.id).stage).toBe('已建联')
    expect(s.tasksFor(c.id).some((t) => t.key === `recontact:${c.id}:2026-12-05`)).toBe(true)
    await s.advance(49 * HOUR, HOUR)
    expect(s.sentTo(c.phone)).toHaveLength(3)
  })

  it('暂不感兴趣不填日期 → 默认 60 天后', () => {
    const s = setupFlow()
    const c = s.creator('15550002', { stage: '已回复' })
    setIntent(s.ctx, c.id, { intent: '暂不感兴趣', source: '手动' })
    expect(s.get(c.id).recontactOn).toBe('2027-01-30')
  })
})

describe('退订说法', () => {
  it('明确的退订说法 → 明确拒绝 + 黑名单，取消全部待发任务；「还有别的产品吗」不触发', async () => {
    const s = setupFlow()
    const a = await opened(s, '15550011')
    s.conn.simulateReply(a.phone, '还有别的产品吗？')
    expect(s.get(a.id)).toMatchObject({ stage: '已回复', blacklisted: false })
    s.conn.simulateReply(a.phone, 'STOP')
    expect(s.get(a.id)).toMatchObject({ stage: '明确拒绝', blacklisted: true, blacklistReason: '退订' })
    const b = await opened(s, '15550012')
    s.conn.simulateReply(b.phone, "Please don't contact me again.")
    expect(s.get(b.id)).toMatchObject({ stage: '明确拒绝', blacklisted: true })
    const d = await opened(s, '15550013')
    s.conn.simulateReply(d.phone, "Don't stop sending me cool stuff")
    expect(s.get(d.id).blacklisted).toBe(false)
  })
})

describe('人工接管', () => {
  it('我手动发消息 → 接管 24 小时，取消待发任务，期间不生成自动任务；发件箱发的不算', async () => {
    const s = setupFlow()
    const c = await opened(s)
    s.runDelayed() // 开场白是应用发的：不接管
    expect(s.get(c.id).takeoverUntil).toBeNull()
    await s.advance(40 * HOUR, HOUR)
    s.conn.simulateManualSend(c.phone, 'hey, quick question')
    s.runDelayed()
    const until = s.get(c.id).takeoverUntil!
    expect(until - s.clock.now()).toBe(24 * HOUR)
    const why = explain(s.ctx, c.id)
    expect(why.blockers.join()).toContain('人工接管中')
    await s.advance(20 * HOUR, HOUR)
    expect(s.sentTo(c.phone).filter((m) => m.text.startsWith('测试话术'))).toHaveLength(1)
    // 接管结束后重新计时：48 小时后才发第 2 轮
    await s.advance(4 * HOUR + 47 * HOUR, HOUR)
    expect(s.sentTo(c.phone).filter((m) => m.text.startsWith('测试话术'))).toHaveLength(1)
    await s.advance(2 * HOUR, HOUR)
    expect(s.sentTo(c.phone).filter((m) => m.text.startsWith('测试话术'))).toHaveLength(2)
  })
})

describe('产品讲解（人工阶段）', () => {
  it('不产生任何给达人的自动任务，停留 3 天只提醒我', async () => {
    const s = setupFlow()
    const c = s.creator('15550003', { stage: '已回复' })
    setStageManually(s.ctx, c.id, '产品讲解', '测试')
    await s.advance(10 * DAY, HOUR)
    expect(s.tasksFor(c.id)).toHaveLength(0)
    expect(s.alertsFor(c.id).map((a) => a.kind)).toEqual(['stay'])
    expect(explain(s.ctx, c.id).note).toContain('人工讲解')
  })
})
