/**
 * v0.6.0：技术规则新文字、阶段通知不再要求告知下一步、政策每次都带、品牌选择、号码邮箱遮盖。
 * 品牌、政策、聊天内容都是虚构的测试文字。
 */
import { describe, expect, it } from 'vitest'
import { buildPrompt, getAiSettings, maskPrivate, TECH_RULES } from '../../src/core/ai'
import { updateCreators } from '../../src/core/creators'
import { approveItem, markArrived } from '../../src/core/flow'
import { saveBrand } from '../../src/core/templates'
import { out, setupAi } from '../helpers/ai-setup'
import { MIN } from '../helpers/flow-setup'
import { STAGE } from '../../src/core/stages'

const reply = { primary: 'reply' as const }

describe('技术规则', () => {
  it('新文字生效；关闭内容底线不影响技术规则', () => {
    const s = setupAi({ settings: { baselineEnabled: false } })
    const c = s.creator('15559001', { stage: STAGE.talking })
    const p = buildPrompt(s.db, c, reply, getAiSettings(s.db), 'n')
    expect(p.system).toContain('协助品牌方在 WhatsApp 上接待新老合作伙伴的写手')
    expect(p.system).toContain('不要默认对方是 TikTok 达人')
    expect(p.system).toContain('不要假装看过内容')
    expect(p.system).toContain('对方同意某件事，不代表你有权新增或改变条款')
    expect(p.system).toContain('不适合对外发消息就把 reply 填 null')
    expect(p.system).not.toContain('【内容底线】')
    expect(p.system).toContain(TECH_RULES)
    expect(TECH_RULES).not.toContain('TikTok 达人在 WhatsApp 上沟通的写手')
  })
})

describe('阶段通知', () => {
  it('写成内部事件，不再要求告诉达人下一步；清单缺项标明内部参考', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    s.primary.push({ text: out() })
    const c = s.creator('15559002', { stage: STAGE.prep })
    markArrived(s.flowCtx, c.id, 'video')
    approveItem(s.flowCtx, c.id, 'video')
    await s.advanceAi(2 * MIN)
    const user = s.primary.calls[0]!.user
    expect(user).toContain('内部事件：我通过了「验证视频」')
    expect(user).toContain('内部参考：清单还缺')
    expect(user).toContain('不要把内部清单或后续流程念给对方')
    expect(user).not.toContain('请告诉达人下一步要做什么')
  })
})

describe('上下文', () => {
  it('可以对外说的政策在普通回复里也带上；没有时写明交给我；完整政策从不出现', () => {
    const s = setupAi()
    const c = s.creator('15559003', { stage: STAGE.talking })
    const none = buildPrompt(s.db, c, reply, getAiSettings(s.db), 'n').user
    expect(none).toContain('没有可对外说的政策，被问到就交给我')
    updateCreators(s.db, s.clock, [c.id], { policy: '内部：测试保密 XYZ', policyShare: '可以说：寄样一件（测试）' })
    const withPolicy = buildPrompt(s.db, s.get(c.id), reply, getAiSettings(s.db), 'n').user
    expect(withPolicy).toContain('可以说：寄样一件（测试）')
    expect(withPolicy).not.toContain('测试保密 XYZ')
  })

  it('品牌：绑定了只给这一个；没绑定时只有一个就用它；有多个就都不给并写明交给我', () => {
    const s = setupAi()
    saveBrand(s.db, s.clock, null, { name: '示例品牌甲', facts: '测试事实甲' })
    const c = s.creator('15559004', { stage: STAGE.talking })
    const one = buildPrompt(s.db, c, reply, getAiSettings(s.db), 'n').user
    expect(one).toContain('测试事实甲')
    saveBrand(s.db, s.clock, null, { name: '示例品牌乙', facts: '测试事实乙' })
    const many = buildPrompt(s.db, c, reply, getAiSettings(s.db), 'n').user
    expect(many).not.toContain('测试事实甲')
    expect(many).not.toContain('测试事实乙')
    expect(many).toContain('未绑定品牌，产品问题交给我')
    updateCreators(s.db, s.clock, [c.id], { brand: '示例品牌乙' })
    const bound = buildPrompt(s.db, s.get(c.id), reply, getAiSettings(s.db), 'n').user
    expect(bound).toContain('测试事实乙')
    expect(bound).not.toContain('测试事实甲')
  })

  it('带分隔符的号码：去掉空格、横线、括号、点、加号后有 8 位及以上数字的整段遮盖', () => {
    const masked: [string, string][] = [
      ['call +1 555-123-4567 today', 'call [号码] today'],
      ['call (555) 123 4567.', 'call [号码].'],
      ['555.123.4567', '[号码]'],
      ['+44 20 7946 0958', '[号码]'],
      ['wa: +86-138-0000-0000', 'wa: [号码]'],
      ['1234 5678', '[号码]'],
      ['(555)1234567', '[号码]']
    ]
    for (const [text, want] of masked) expect(maskPrivate(text), text).toBe(want)
  })

  it('日期、时间、金额、短数字不遮盖', () => {
    const kept = [
      'ship on 2026-12-17',
      'ship on 2026.12.17 or 17-12-2026 or 12/17/2026',
      'call me at 10:30 or 14:05:00',
      'see you 2026-12-17 10:30',
      'budget $12345678 or ¥12,345,678',
      'about 12345678 USD',
      '共 12345678 元',
      'total 123456.78',
      'order 3 items, size 10 - 12',
      'code 1234567',
      'from 1 to 5, 6 and 7'
    ]
    for (const text of kept) expect(maskPrivate(text), text).toBe(text)
    // 日期和号码在同一句：只遮号码
    expect(maskPrivate('on 2026-12-17 call 555-123-4567')).toBe('on 2026-12-17 call [号码]')
  })

  it('聊天记录里连续 8 位以上的数字换成 [号码]，邮箱换成 [邮箱]', async () => {
    expect(maskPrivate('call 12345678 or 1234567 / a.b-c@example.test ok')).toBe('call [号码] or 1234567 / [邮箱] ok')
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    s.primary.push({ text: out() })
    const c = s.creator('15559005', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'my number is +123456789, mail me: someone@example.test')
    await s.advanceAi(2 * MIN)
    const user = s.primary.calls[0]!.user
    expect(user).toContain('my number is [号码], mail me: [邮箱]')
    expect(user).not.toContain('123456789')
    expect(user).not.toContain('someone@example.test')
  })
})
