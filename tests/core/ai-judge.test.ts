import { saveSafetyConfig } from '../../src/core/safety'
import { describe, expect, it } from 'vitest'
import { applyDraftOnly } from '../../src/core/ai'
import { updateCreators } from '../../src/core/creators'
import { listAttention } from '../../src/core/flow'
import { enqueue, listTasks } from '../../src/core/outbox'
import { saveTemplate } from '../../src/core/templates'
import { out, setupAi } from '../helpers/ai-setup'
import { HOUR, MIN } from '../helpers/flow-setup'
import { STAGE } from '../../src/core/stages'

describe('AI 的判断', () => {
  it('已寄样 + 任何「收到了」的说法 → 已收货', async () => {
    for (const [i, text] of ['got it today!', 'the package arrived', '收到啦，谢谢'].entries()) {
      const s = setupAi({ settings: { tierGlobal: 'auto' } })
      s.primary.push({ text: out({ suggested_stage: STAGE.received, reply: 'Great, enjoy!' }) })
      const c = s.creator(`1555400${i}`, { stage: STAGE.shipped })
      s.conn.simulateReply(c.phone, text)
      await s.advanceAi(2 * MIN)
      expect(s.get(c.id).stage).toBe(STAGE.received)
    }
  })

  it('「别再联系我」→ 自动档也不自动发、不自动改阶段；我确认后才明确拒绝：取消待发任务、通知我、不进黑名单', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ text: out({ suggested_stage: STAGE.refused, intent_note: '对方说不要再联系', reply: 'Understood, sorry for bothering you.' }) })
    const c = s.creator('15554010', { stage: STAGE.talking })
    enqueue(s.db, s.clock, { key: `follow:${c.id}:9:test`, creatorId: c.id, phone: c.phone, scheduledAt: s.clock.now() + 5 * HOUR, body: 'test', source: '测试' })
    s.conn.simulateReply(c.phone, "don't contact me again")
    await s.advanceAi(2 * MIN)
    expect(s.get(c.id).stage).toBe(STAGE.talking)
    expect(s.sentTo(c.phone)).toHaveLength(0)
    const draft = s.drafts(c.id)[0]!
    expect(draft.blocked.join()).toContain(STAGE.refused)
    expect(listAttention(s.db).some((a) => a.creatorId === c.id)).toBe(true)
    applyDraftOnly(s.flowCtx, draft.id)
    const after = s.get(c.id)
    expect(after.stage).toBe(STAGE.refused)
    expect(after.blacklisted).toBe(false)
    expect(listTasks(s.db).filter((t) => t.creatorId === c.id && t.status === 'pending')).toHaveLength(0)
    expect(s.alerts(c.id).some((a) => a.title.includes(STAGE.refused))).toBe(true)
    expect(s.sentTo(c.phone)).toHaveLength(0)
  })

  it('意向备注：AI 写一句话，只记录、不改阶段；影子档只写「会怎么做」', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ text: out({ intent_note: '愿意合作，想要蓝色款' }) })
    const c = s.creator('15554011', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'sounds good, do you have blue?')
    await s.advanceAi(2 * MIN)
    expect(s.get(c.id)).toMatchObject({ intentNote: '愿意合作，想要蓝色款', intentSource: 'AI', stage: STAGE.talking })
    expect(s.called(c.id)[0]!.actions.join()).toContain('意向备注')

    const sh = setupAi({ settings: { tierGlobal: 'shadow' } })
    sh.primary.push({ text: out({ intent_note: '测试备注' }) })
    const d = sh.creator('15554018', { stage: STAGE.talking })
    sh.conn.simulateReply(d.phone, 'hello')
    await sh.advanceAi(2 * MIN)
    expect(sh.get(d.id).intentNote).toBeNull()
    expect(sh.called(d.id)[0]!.actions.join()).toContain('（影子）意向备注：测试备注')
  })

  it('暂不感兴趣：AI 建议 + 再联系日期；没给日期默认 60 天后；取消待发任务', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push(
      { text: out({ suggested_stage: STAGE.notNow, extracted: { recontact_date: '2027-03-01' } }) },
      { text: out({ suggested_stage: STAGE.notNow }) }
    )
    const a = s.creator('15554019', { stage: STAGE.talking })
    s.conn.simulateReply(a.phone, 'busy until March')
    await s.advanceAi(2 * MIN)
    expect(s.get(a.id)).toMatchObject({ stage: STAGE.notNow, recontactOn: '2027-03-01', blacklisted: false })
    const b = s.creator('15554020', { stage: STAGE.received })
    s.conn.simulateReply(b.phone, 'not now')
    await s.advanceAi(2 * MIN)
    expect(s.get(b.id).stage).toBe(STAGE.notNow)
    expect(s.get(b.id).recontactOn).toMatch(/^2027-0[12]-\d{2}$/)
  })

  it('提取的 TK 账号 / 亚马逊主页：格式对才写，标「AI 提取，待确认」；已有值不覆盖，只记录', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push(
      { text: out({ extracted: { tk_account: '@test.creator_01', amazon_profile_url: 'https://www.amazon.com/shop/testcreator' } }) },
      { text: out({ extracted: { tk_account: 'not a valid account!!' } }) },
      { text: out({ extracted: { tk_account: '@other_name' } }) }
    )
    const a = s.creator('15554012', { stage: STAGE.talking })
    s.conn.simulateReply(a.phone, 'my tiktok is @test.creator_01, https://www.amazon.com/shop/testcreator')
    await s.advanceAi(2 * MIN)
    expect(s.get(a.id)).toMatchObject({ tkAccount: '@test.creator_01', tkAccountAi: true, amazonUrl: 'https://www.amazon.com/shop/testcreator', amazonUrlAi: true })

    const b = s.creator('15554013', { stage: STAGE.talking })
    s.conn.simulateReply(b.phone, 'tiktok: ???')
    await s.advanceAi(2 * MIN)
    expect(s.get(b.id).tkAccount).toBeNull()

    const c = s.creator('15554014', { stage: STAGE.talking, tkAccount: '@original' })
    s.conn.simulateReply(c.phone, 'new account')
    await s.advanceAi(2 * MIN)
    expect(s.get(c.id).tkAccount).toBe('@original')
    expect(s.called(c.id)[0]!.actions.join()).toContain('不覆盖')
    // 我手动改过就算确认了
    updateCreators(s.db, s.clock, [a.id], { tkAccount: '@test.creator_02' })
    expect(s.get(a.id).tkAccountAi).toBe(false)
  })

  it('产品图片：只有启用的「产品图片」素材才发，按当前档位', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const img = saveTemplate(s.db, s.clock, null, { name: '测试产品图', purpose: 'product_images', body: '测试产品介绍' })
    const ex = saveTemplate(s.db, s.clock, null, { name: '测试范例', purpose: 'example', body: '测试范例' })
    s.primary.push({ text: out({ product_image_template_id: img.id }) }, { text: out({ reply: 'Another reply', product_image_template_id: ex.id }) })
    const a = s.creator('15554015', { stage: STAGE.talking })
    s.conn.simulateReply(a.phone, 'can I see the product?')
    await s.advanceAi(2 * MIN)
    expect(s.aiTasks(a.id).map((t) => t.key.split(':')[0])).toEqual(expect.arrayContaining(['aiimg']))
    const b = s.creator('15554016', { stage: STAGE.talking })
    s.conn.simulateReply(b.phone, 'more pictures?')
    await s.advanceAi(2 * MIN)
    expect(s.aiTasks(b.id).some((t) => t.key.startsWith('aiimg'))).toBe(false)
    expect(s.called(b.id)[0]!.actions.join()).toContain('不存在或没启用')
  })

  it('输出格式不对：重试 1 次；还不对就交给我（草稿 + 通知）', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ text: 'sure! here is my answer' }, { text: out({ reply: 'fixed on retry' }) })
    const a = s.creator('15554017', { stage: STAGE.talking })
    s.conn.simulateReply(a.phone, 'hi')
    await s.advanceAi(2 * MIN)
    expect(s.primary.calls).toHaveLength(2)
    expect(s.sentTo(a.phone).map((m) => m.text)).toEqual(['fixed on retry'])

    s.primary.push({ text: '{"reply": 1}' }, { text: 'still not json' })
    const b = s.creator('15554018', { stage: STAGE.talking })
    s.conn.simulateReply(b.phone, 'hi')
    await s.advanceAi(2 * MIN)
    expect(s.primary.calls).toHaveLength(4)
    expect(s.drafts(b.id)[0]!.blocked[0]).toContain('已重试 1 次')
    expect(s.sentTo(b.phone)).toHaveLength(0)
  })

  it('每天上限：每位达人的自动消息到上限后变草稿（和发送前检查同一个上限）；全局调用到上限后不再调用', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto', dailyCallLimit: 2, mergeWaitSec: 0 } })
    saveSafetyConfig(s.db, s.clock, { perCreatorDailyAuto: 1 }, { dev: true })
    s.primary.push({ text: out({ reply: 'one' }) }, { text: out({ reply: 'two different words here' }) }, { text: out({ reply: 'three' }) })
    const c = s.creator('15554019', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'first')
    await s.advanceAi(MIN)
    s.conn.simulateReply(c.phone, 'second')
    await s.advanceAi(MIN)
    expect(s.aiTasks(c.id)).toHaveLength(1)
    expect(s.drafts(c.id)[0]!.blocked.join()).toContain('今天的自动消息已到上限')
    s.conn.simulateReply(c.phone, 'third')
    await s.advanceAi(MIN)
    expect(s.primary.calls).toHaveLength(2)
    expect(s.runs(c.id).at(-1)).toMatchObject({ status: 'skipped' })
  })
})
