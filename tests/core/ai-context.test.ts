import { describe, expect, it } from 'vitest'
import { updateCreators } from '../../src/core/creators'
import { markArrived, setIntentNote } from '../../src/core/flow'
import { saveBrand, saveTemplate } from '../../src/core/templates'
import { out, setupAi } from '../helpers/ai-setup'
import { MIN } from '../helpers/flow-setup'
import { STAGE } from '../../src/core/stages'

describe('发给 AI 的内容：每次都带上回复需要的资料', () => {
  it('名字、合作类型、阶段、清单五项和缺项、意向备注、事实卡、当前阶段范例（最多 5 条）、最近 20 条聊天（时间 + 谁说的）、回复规则、内容底线', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft', rules: { default: '测试回复规则：语气热情', byCoopType: {} } }, templates: false })
    saveBrand(s.db, s.clock, null, { name: '示例品牌', facts: '测试事实：示例产品有三种颜色' })
    for (let i = 1; i <= 6; i++) saveTemplate(s.db, s.clock, null, { name: `准备${i}`, purpose: 'example', stages: [STAGE.prep], body: `测试范例准备${i}` })
    saveTemplate(s.db, s.clock, null, { name: '别的阶段', purpose: 'example', stages: [STAGE.received], body: '测试范例已收货' })
    const c = s.creator('15557001', { stage: STAGE.prep, brand: '示例品牌', coopType: '私下反馈' })
    updateCreators(s.db, s.clock, [c.id], { name: 'Sample Name' })
    markArrived(s.flowCtx, c.id, 'video')
    setIntentNote(s.flowCtx, c.id, '愿意合作，想要蓝色款', '手动')
    for (let i = 1; i <= 24; i++) s.conn.simulateReply(c.phone, `测试消息${i}`)
    s.primary.push({ text: out() })
    await s.advanceAi(2 * MIN)
    const { user, system } = s.primary.calls[0]!
    expect(user).toContain('名字：Sample Name')
    expect(user).toContain('合作类型：私下反馈')
    expect(user).toContain('当前阶段：合作准备中')
    expect(user).toContain('验证视频（待审核）')
    expect(user).toContain('清单还缺（需要达人提供）：亚马逊主页、TK 账号、报名填表')
    expect(user).toContain('意向备注：愿意合作，想要蓝色款')
    expect(user).toContain('测试事实：示例产品有三种颜色')
    expect(user).toContain('测试回复规则：语气热情')
    expect((user.match(/测试范例准备\d/g) ?? []).length).toBe(5)
    expect(user).not.toContain('测试范例已收货')
    expect(user).toContain('测试消息24')
    expect(user).toContain('测试消息5')
    expect(user).not.toContain('测试消息4\n')
    expect(user).toMatch(/\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}\] 达人：测试消息24/)
    expect(user).not.toContain(c.phone)
    expect(system).toContain('不提退款')
  })

  it('没有事实卡时告诉 AI 答不上来就交给人', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const c = s.creator('15557002', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'what colors do you have?')
    s.primary.push({ text: out() })
    await s.advanceAi(2 * MIN)
    expect(s.primary.calls[0]!.user).toContain('不要编造')
  })
})
