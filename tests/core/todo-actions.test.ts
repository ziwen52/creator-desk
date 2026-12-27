/**
 * 0.7.0 待办跟着我的动作变：发消息清掉「需要你处理」、不用回复、稍后提醒、通知全部知道了 / 3 天收起 / 并进新回复。
 * 号码和聊天内容都是虚构的测试数据。
 */
import { describe, expect, it } from 'vitest'
import { acknowledgeAllNotices, needsAttention, noReplyNeeded, NOTICE_COLLAPSE_MS, notifyMe, pendingView, remindSnoozed, sendTemplate, snoozeCreator, snoozeTime } from '../../src/core/flow'
import { listTemplates } from '../../src/core/templates'
import { STAGE } from '../../src/core/stages'
import { HOUR, MIN, setupFlow } from '../helpers/flow-setup'

describe('我发出任何消息：需要你处理和新回复消失', () => {
  it('在 WhatsApp 里手动发：马上消失（不用等人工参与的检查）', () => {
    const s = setupFlow()
    const c = s.creator('15558001', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'question about the product')
    needsAttention(s.ctx, c.id, '测试：需要你看一下')
    expect(pendingView(s.ctx).attention).toHaveLength(1)
    s.clock.advance(MIN)
    s.conn.simulateManualSend(c.phone, 'sure, let me check')
    const v = pendingView(s.ctx)
    expect(v.attention).toHaveLength(0)
    expect(v.replies).toHaveLength(0)
  })

  it('软件发（选素材发送）：发出后消失', async () => {
    const s = setupFlow({ templates: true })
    const c = s.creator('15558002', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'hello')
    needsAttention(s.ctx, c.id, '测试：需要你看一下')
    const t = listTemplates(s.db).find((x) => x.purpose !== 'product_images' && x.body.trim())!
    sendTemplate(s.ctx, c.id, t.id)
    await s.advance(10 * MIN, MIN)
    expect(s.sentTo(c.phone).length).toBeGreaterThan(0)
    const v = pendingView(s.ctx)
    expect(v.attention).toHaveLength(0)
    expect(v.replies).toHaveLength(0)
  })
})

describe('不用回复 / 稍后提醒', () => {
  it('不用回复只清掉这一次：对方再发消息照常出现', () => {
    const s = setupFlow()
    const c = s.creator('15558003', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'ok thanks')
    needsAttention(s.ctx, c.id, '测试')
    noReplyNeeded(s.ctx, c.id)
    expect(pendingView(s.ctx)).toMatchObject({ attention: [], replies: [] })
    s.clock.advance(MIN)
    s.conn.simulateReply(c.phone, 'one more question')
    expect(pendingView(s.ctx).replies.map((r) => r.creatorId)).toEqual([c.id])
  })

  it('稍后提醒：到点前不出现，到点提醒一次并回来；对方再发消息提前回来', () => {
    const s = setupFlow()
    const c = s.creator('15558004', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'hi')
    snoozeCreator(s.ctx, c.id, '1h')
    let v = pendingView(s.ctx)
    expect(v.replies).toHaveLength(0)
    expect(v.snoozed.map((x) => x.creatorId)).toEqual([c.id])
    s.clock.advance(HOUR + MIN)
    expect(remindSnoozed(s.flowCtx)).toBe(1)
    expect(s.notices.at(-1)?.title).toContain('稍后提醒')
    v = pendingView(s.ctx)
    expect(v.replies.map((r) => r.creatorId)).toEqual([c.id])
    expect(v.snoozed).toHaveLength(0)

    snoozeCreator(s.ctx, c.id, 'tomorrow')
    s.conn.simulateReply(c.phone, 'are you there?')
    expect(pendingView(s.ctx).replies.map((r) => r.creatorId)).toEqual([c.id])
  })

  it('稍后提醒的时间：1 小时 / 今天晚些 20 点（晚了就 3 小时后）/ 明天 9 点', () => {
    const morning = new Date(2026, 5, 1, 10, 0).getTime()
    expect(snoozeTime(morning, '1h')).toBe(morning + HOUR)
    expect(new Date(snoozeTime(morning, 'later')).getHours()).toBe(20)
    const night = new Date(2026, 5, 1, 19, 0).getTime()
    expect(snoozeTime(night, 'later')).toBe(night + 3 * HOUR)
    const t = new Date(snoozeTime(night, 'tomorrow'))
    expect([t.getDate(), t.getHours()]).toEqual([2, 9])
  })
})

describe('通知：全部知道了、3 天收起、并进新回复', () => {
  it('新达人主动联系的通知并进他的新回复；全部知道了一次清掉', () => {
    const s = setupFlow()
    s.conn.addContact('15558005')
    s.conn.simulateReply('15558005', 'hello, I want to collaborate')
    const v = pendingView(s.ctx)
    expect(v.alerts.filter((a) => a.kind === 'new_inbound')).toHaveLength(0)
    expect(v.replies[0]!.notices.map((a) => a.kind)).toEqual(['new_inbound'])
    expect(acknowledgeAllNotices(s.ctx)).toBe(1)
    expect(pendingView(s.ctx).replies[0]!.notices).toHaveLength(0)
  })

  it('没有新回复的通知超过 3 天自动收起；提醒类不收起、「全部知道了」也不清', () => {
    const s = setupFlow()
    const c = s.creator('15558006', { stage: STAGE.talking })
    notifyMe(s.ctx, { key: 'test:notice', creatorId: c.id, title: '测试通知', body: '' })
    notifyMe(s.ctx, { key: 'test:todo', creatorId: c.id, kind: 'todo', title: '测试提醒', body: '' })
    expect(pendingView(s.ctx).alerts.map((a) => a.kind).sort()).toEqual(['ai', 'todo'])
    s.clock.advance(NOTICE_COLLAPSE_MS)
    const v = pendingView(s.ctx)
    expect(v.alerts.map((a) => a.kind)).toEqual(['todo'])
    expect(v.collapsed.map((a) => a.kind)).toEqual(['ai'])
    expect(acknowledgeAllNotices(s.ctx)).toBe(1)
    expect(pendingView(s.ctx).alerts.map((a) => a.kind)).toEqual(['todo'])
  })

  it('我回了消息：「新达人主动联系」和该跟进的提醒算处理了', () => {
    const s = setupFlow()
    s.conn.addContact('15558007')
    s.conn.simulateReply('15558007', 'hello')
    const c = pendingView(s.ctx).replies[0]!
    notifyMe(s.ctx, { key: 'test:todo', creatorId: c.creatorId, kind: 'todo', title: '测试提醒', body: '' })
    s.clock.advance(MIN)
    s.conn.simulateManualSend(c.phone, 'hi!')
    expect(pendingView(s.ctx)).toMatchObject({ replies: [], alerts: [] })
  })
})
