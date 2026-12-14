import { describe, expect, it } from 'vitest'
import { updateCreators } from '../../src/core/creators'
import { setIntent } from '../../src/core/flow'
import { enqueue, listTasks } from '../../src/core/outbox'
import { saveTemplate } from '../../src/core/templates'
import { out, setupAi } from '../helpers/ai-setup'
import { HOUR, MIN } from '../helpers/flow-setup'

describe('AI 的判断', () => {
  it('已寄样 + 任何「收到了」的说法 → 已收货', async () => {
    for (const [i, text] of ['got it today!', 'the package arrived', '收到啦，谢谢'].entries()) {
      const s = setupAi({ settings: { tierGlobal: 'draft' } })
      s.primary.push({ text: out({ suggested_stage: '已收货', reply: 'Great, enjoy!' }) })
      const c = s.creator(`1555400${i}`, { stage: '已寄样' })
      s.conn.simulateReply(c.phone, text)
      await s.advanceAi(2 * MIN)
      expect(s.get(c.id).stage).toBe('已收货')
    }
  })

  it('「别再联系我」→ 明确拒绝：取消待发任务、通知我、不进黑名单；不会自动回复', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ text: out({ intent: '明确拒绝', intent_reason: '对方说不要再联系', reply: 'Understood, sorry for bothering you.' }) })
    const c = s.creator('15554010', { stage: '已回复' })
    enqueue(s.db, s.clock, { key: `follow:${c.id}:9:test`, creatorId: c.id, phone: c.phone, scheduledAt: s.clock.now() + 5 * HOUR, body: 'test', source: '测试' })
    s.conn.simulateReply(c.phone, "don't contact me again")
    await s.advanceAi(2 * MIN)
    const after = s.get(c.id)
    expect(after.stage).toBe('明确拒绝')
    expect(after.blacklisted).toBe(false)
    expect(listTasks(s.db).filter((t) => t.creatorId === c.id && t.status === 'pending')).toHaveLength(0)
    expect(s.alerts(c.id).some((a) => a.title.includes('明确拒绝'))).toBe(true)
    expect(s.sentTo(c.phone)).toHaveLength(0)
    expect(s.drafts(c.id)[0]!.blocked.join()).toContain('明确拒绝')
  })

  it('我 24 小时内手动改过意向：AI 不覆盖，只记录', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    s.primary.push({ text: out({ intent: '暂不感兴趣' }) })
    const c = s.creator('15554011', { stage: '已回复' })
    setIntent(s.flowCtx, c.id, { intent: '犹豫', source: '手动' })
    s.conn.simulateReply(c.phone, 'maybe later')
    await s.advanceAi(2 * MIN)
    expect(s.get(c.id)).toMatchObject({ intent: '犹豫', intentSource: '手动', stage: '已回复' })
    expect(s.called(c.id)[0]!.actions.join()).toContain('不覆盖')
  })

  it('提取的 TK 账号 / 亚马逊主页：格式对才写，标「AI 提取，待确认」；已有值不覆盖，只通知', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    s.primary.push(
      { text: out({ extracted: { tk_account: '@test.creator_01', amazon_profile_url: 'https://www.amazon.com/shop/testcreator' } }) },
      { text: out({ extracted: { tk_account: 'not a valid account!!' } }) },
      { text: out({ extracted: { tk_account: '@other_name' } }) }
    )
    const a = s.creator('15554012', { stage: '已回复' })
    s.conn.simulateReply(a.phone, 'my tiktok is @test.creator_01')
    await s.advanceAi(2 * MIN)
    expect(s.get(a.id)).toMatchObject({ tkAccount: '@test.creator_01', tkAccountAi: true, amazonUrl: 'https://www.amazon.com/shop/testcreator', amazonUrlAi: true })

    const b = s.creator('15554013', { stage: '已回复' })
    s.conn.simulateReply(b.phone, 'tiktok: ???')
    await s.advanceAi(2 * MIN)
    expect(s.get(b.id).tkAccount).toBeNull()

    const c = s.creator('15554014', { stage: '已回复', tkAccount: '@original' })
    s.conn.simulateReply(c.phone, 'new account')
    await s.advanceAi(2 * MIN)
    expect(s.get(c.id).tkAccount).toBe('@original')
    expect(s.alerts(c.id).some((x) => x.kind === 'ai')).toBe(true)
    // 我手动改过就算确认了
    updateCreators(s.db, s.clock, [a.id], { tkAccount: '@test.creator_02' })
    expect(s.get(a.id).tkAccountAi).toBe(false)
  })

  it('产品图片：只有启用的「产品图片」素材才发，按当前档位', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const img = saveTemplate(s.db, s.clock, null, { name: '测试产品图', purpose: 'product_images', body: '测试产品介绍' })
    const ex = saveTemplate(s.db, s.clock, null, { name: '测试范例', purpose: 'example', tag: 'reply', body: '测试范例' })
    s.primary.push({ text: out({ product_image_template_id: img.id }) }, { text: out({ reply: 'Another reply', product_image_template_id: ex.id }) })
    const a = s.creator('15554015', { stage: '已回复' })
    s.conn.simulateReply(a.phone, 'can I see the product?')
    await s.advanceAi(2 * MIN)
    expect(s.aiTasks(a.id).map((t) => t.key.split(':')[0])).toEqual(expect.arrayContaining(['aiimg']))
    const b = s.creator('15554016', { stage: '已回复' })
    s.conn.simulateReply(b.phone, 'more pictures?')
    await s.advanceAi(2 * MIN)
    expect(s.aiTasks(b.id).some((t) => t.key.startsWith('aiimg'))).toBe(false)
    expect(s.called(b.id)[0]!.actions.join()).toContain('不存在或没启用')
  })

  it('输出格式不对：重试 1 次；还不对就交给我（草稿 + 通知）', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ text: 'sure! here is my answer' }, { text: out({ reply: 'fixed on retry' }) })
    const a = s.creator('15554017', { stage: '已回复' })
    s.conn.simulateReply(a.phone, 'hi')
    await s.advanceAi(2 * MIN)
    expect(s.primary.calls).toHaveLength(2)
    expect(s.sentTo(a.phone).map((m) => m.text)).toEqual(['fixed on retry'])

    s.primary.push({ text: '{"reply": 1}' }, { text: 'still not json' })
    const b = s.creator('15554018', { stage: '已回复' })
    s.conn.simulateReply(b.phone, 'hi')
    await s.advanceAi(2 * MIN)
    expect(s.primary.calls).toHaveLength(4)
    expect(s.drafts(b.id)[0]!.blocked[0]).toContain('已重试 1 次')
    expect(s.sentTo(b.phone)).toHaveLength(0)
  })

  it('每天上限：每位达人的 AI 消息到上限后变草稿；全局调用到上限后不再调用', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto', perCreatorDaily: 1, dailyCallLimit: 2, mergeWaitSec: 0 } })
    s.primary.push({ text: out({ reply: 'one' }) }, { text: out({ reply: 'two different words here' }) }, { text: out({ reply: 'three' }) })
    const c = s.creator('15554019', { stage: '已回复' })
    s.conn.simulateReply(c.phone, 'first')
    await s.advanceAi(MIN)
    s.conn.simulateReply(c.phone, 'second')
    await s.advanceAi(MIN)
    expect(s.aiTasks(c.id)).toHaveLength(1)
    expect(s.drafts(c.id)[0]!.blocked.join()).toContain('今天的 AI 消息已到上限')
    s.conn.simulateReply(c.phone, 'third')
    await s.advanceAi(MIN)
    expect(s.primary.calls).toHaveLength(2)
    expect(s.runs(c.id).at(-1)).toMatchObject({ status: 'skipped' })
  })
})
