import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { openDatabase } from '../../src/core/db'
import {
  DEFAULT_FLOW_SETTINGS,
  DEFAULT_RULES,
  ensureDefaultRules,
  findAmazonProfile,
  findTkAccount,
  findTkVideo,
  getFlowSettings,
  isUnsubscribe,
  listRules,
  mentionsReceived,
  resetRules,
  saveFlowSettings,
  saveRule
} from '../../src/core/flow'

const phrases = DEFAULT_FLOW_SETTINGS.unsubscribePhrases

describe('信号识别', () => {
  it('亚马逊个人主页：店铺页和 profile 页；商品页不算', () => {
    expect(findAmazonProfile('my page: https://www.amazon.com/shop/sample.name?ref=x.')).toBe('https://www.amazon.com/shop/sample.name?ref=x')
    expect(findAmazonProfile('https://amazon.co.uk/gp/profile/amzn1.account.SAMPLE')).toBe('https://amazon.co.uk/gp/profile/amzn1.account.SAMPLE')
    expect(findAmazonProfile('https://www.amazon.com/dp/B000SAMPLE')).toBeNull()
  })

  it('TK 账号：主页链接或 @用户名；视频链接和邮箱不算账号', () => {
    expect(findTkAccount('https://www.tiktok.com/@sample.name')).toBe('@sample.name')
    expect(findTkAccount('my tiktok is @sample_name.')).toBe('@sample_name')
    expect(findTkAccount('https://www.tiktok.com/@sample.name/video/7000001')).toBeNull()
    expect(findTkAccount('mail me at someone@example.com')).toBeNull()
  })

  it('TikTok 视频链接', () => {
    expect(findTkVideo('https://www.tiktok.com/@sample.name/video/7000001')).toBe('https://www.tiktok.com/@sample.name/video/7000001')
    expect(findTkVideo('https://vm.tiktok.com/ZMsample/')).toBe('https://vm.tiktok.com/ZMsample/')
    expect(findTkVideo('https://www.tiktok.com/@sample.name')).toBeNull()
  })

  it('退订：只认明确说法', () => {
    for (const t of ['STOP', 'stop.', 'Unsubscribe', "don't contact me", 'Please do not message me anymore', '别再发了！', '请不要再联系我']) {
      expect(isUnsubscribe(t, phrases), t).toBe(true)
    }
    for (const t of ['还有别的产品吗', "don't stop", 'please stop by tomorrow', 'I will unsubscribe later from other stuff', 'what time do you stop working']) {
      expect(isUnsubscribe(t, phrases), t).toBe(false)
    }
  })

  it('「收到了」关键词', () => {
    const kw = DEFAULT_FLOW_SETTINGS.receivedKeywords
    expect(mentionsReceived('Got it, thank you', kw)).toBe(true)
    expect(mentionsReceived('包裹收到了', kw)).toBe(true)
    expect(mentionsReceived('not received yet', kw)).toBe(true) // 只在「已寄样」阶段生效；关键词由我编辑
    expect(mentionsReceived('when will it ship?', kw)).toBe(false)
  })
})

describe('流程规则与设置', () => {
  const setup = () => {
    const clock = createManualClock(0)
    const { db } = openDatabase({ file: ':memory:', clock })
    ensureDefaultRules(db, clock)
    return { db, clock }
  }

  it('第一次写入默认规则；删光后不会再自动写入；可以恢复默认', () => {
    const { db, clock } = setup()
    expect(listRules(db)).toHaveLength(DEFAULT_RULES.length)
    db.prepare('DELETE FROM flow_rules').run()
    ensureDefaultRules(db, clock)
    expect(listRules(db)).toHaveLength(0)
    resetRules(db, clock)
    expect(listRules(db)).toHaveLength(DEFAULT_RULES.length)
  })

  it('关口和人工阶段只能「只提醒我」；重复的规则不能保存', () => {
    const { db, clock } = setup()
    const base = { coopType: null, trigger: 'stay' as const, waitMinutes: 60, round: 5, purpose: 'nudge' as const, enabled: true }
    expect(() => saveRule(db, clock, null, { ...base, stage: '待审核视频', action: 'send' })).toThrow('关口')
    expect(() => saveRule(db, clock, null, { ...base, stage: '产品讲解', action: 'send' })).toThrow('全程人工')
    expect(() => saveRule(db, clock, null, { ...base, stage: '已收货', action: 'send', round: 1 })).toThrow('已经有一条')
    expect(saveRule(db, clock, null, { ...base, stage: '已收货', action: 'send', waitMinutes: 3 })).toMatchObject({ waitMinutes: 3, round: 5 })
  })

  it('流程设置：默认值、保存、校验', () => {
    const { db, clock } = setup()
    expect(getFlowSettings(db)).toMatchObject({ autoCreateInbound: true, entrySend: 'draft', takeoverHours: 24, recontactDays: 60 })
    saveFlowSettings(db, clock, { takeoverHours: 0.1, ownPhones: ['+1 555 0000'], intentDescriptions: { 犹豫: '自定义说明' } as never })
    expect(getFlowSettings(db)).toMatchObject({ takeoverHours: 0.1, ownPhones: ['15550000'] })
    expect(getFlowSettings(db).intentDescriptions.犹豫).toBe('自定义说明')
    expect(() => saveFlowSettings(db, clock, { unsubscribePhrases: [] })).toThrow('退订说法不能为空')
  })
})
