import { describe, expect, it } from 'vitest'
import { STAGES } from '../../src/core/creators'
import { AI_SUGGESTIONS, aiTransitionsFor, applyAiSuggestion, evidenceFrom, fillAiFields } from '../../src/core/flow'
import { setupFlow } from '../helpers/flow-setup'
import { STAGE } from '../../src/core/stages'

/** 每个阶段 → AI 可以执行的阶段建议（其他只记录） */
const EXPECTED: Record<string, string[]> = {
  未联系: [],
  已建联: [STAGE.notNow, STAGE.refused],
  沟通中: [STAGE.notNow, STAGE.refused],
  合作准备中: [STAGE.notNow, STAGE.refused],
  产品讲解: [],
  待下单: [],
  已寄样: [STAGE.received, STAGE.notNow, STAGE.refused],
  已收货: [STAGE.videoPosted, STAGE.notNow, STAGE.refused],
  视频已发布: [STAGE.notNow, STAGE.refused],
  已收到反馈: [STAGE.notNow, STAGE.refused],
  已完成: [],
  暂不感兴趣: [STAGE.talking],
  明确拒绝: [],
  不符合要求: [],
  [STAGE.notRegistered]: []
}
const BOTH = { evidence: { link: true, video: true } }
const STAGE_SUGGESTIONS = AI_SUGGESTIONS.filter((s) => !s.startsWith('清单:'))

describe('AI 的阶段建议：只执行白名单里的', () => {
  it('每个阶段允许的变化和清单一致（TK 视频合作）', () => {
    expect([...STAGES].sort()).toEqual(Object.keys(EXPECTED).sort())
    for (const stage of STAGES) {
      // 每个建议用一位新的达人；同一阶段共用一个数据库（不用每次都从头建库）
      const s = setupFlow()
      const applied = STAGE_SUGGESTIONS.filter((to, i) => {
        const c = s.creator(`1555600${i}`, { stage, coopType: 'TK 视频' })
        return applyAiSuggestion(s.ctx, c.id, to, '测试').applied
      })
      expect({ stage, applied: applied.sort() }).toEqual({ stage, applied: [...EXPECTED[stage]!].sort() })
    }
  })

  it('私下反馈合作：已收货 → 已收到反馈（不是视频已发布）', () => {
    const s = setupFlow()
    const c = s.creator('15556002', { stage: STAGE.received, coopType: '私下反馈' })
    expect(applyAiSuggestion(s.ctx, c.id, STAGE.videoPosted, '测试').applied).toBe(false)
    expect(applyAiSuggestion(s.ctx, c.id, STAGE.feedback, '测试').applied).toBe(true)
  })

  it('0.7.3：合作类型未定：已收货后两个分支都不建议、不执行', () => {
    const s = setupFlow()
    const c = s.creator('15556009', { stage: STAGE.received })
    expect(aiTransitionsFor(c.stage, c.coopType)).toEqual([])
    expect(applyAiSuggestion(s.ctx, c.id, STAGE.videoPosted, '测试').applied).toBe(false)
    expect(applyAiSuggestion(s.ctx, c.id, STAGE.feedback, '测试').applied).toBe(false)
  })

  it('清单项「到了」→ 待审核，在沟通中和合作准备中；不会变成通过；其他阶段不执行', () => {
    const s = setupFlow()
    const c = s.creator('15556003', { stage: STAGE.prep })
    expect(applyAiSuggestion(s.ctx, c.id, '清单:验证视频', '测试', BOTH).applied).toBe(true)
    expect(s.get(c.id).videoStatus).toBe('待审核')
    const d = s.creator('15556004', { stage: STAGE.shipped })
    expect(applyAiSuggestion(s.ctx, d.id, '清单:验证视频', '测试', BOTH).applied).toBe(false)
  })

  it('0.7.0：沟通中应用第一项清单建议 → 待审核，阶段进入合作准备中；第二项照常待审核', () => {
    const s = setupFlow()
    const c = s.creator('15556013', { stage: STAGE.talking })
    const r = applyAiSuggestion(s.ctx, c.id, '清单:验证视频', '测试', BOTH)
    expect(r.applied).toBe(true)
    expect(r.note).toContain(STAGE.prep)
    expect(s.get(c.id)).toMatchObject({ videoStatus: '待审核', stage: STAGE.prep })
    expect(applyAiSuggestion(s.ctx, c.id, '清单:报名填表', '测试').applied).toBe(true)
    expect(s.get(c.id)).toMatchObject({ formStatus: '待核对', stage: STAGE.prep })
  })

  it('0.7.2：没有对应类型的消息时不应用，阶段不动；已经是待审核时不推进阶段', () => {
    const s = setupFlow()
    const c = s.creator('15556021', { stage: STAGE.talking })
    for (const [item, evidence] of [['清单:验证视频', { link: true, video: false }], ['清单:亚马逊主页', { link: false, video: true }], ['清单:TK 账号', { link: false, video: true }]] as const) {
      expect(applyAiSuggestion(s.ctx, c.id, item, '测试').applied).toBe(false)
      expect(applyAiSuggestion(s.ctx, c.id, item, '测试', { evidence }).applied).toBe(false)
    }
    expect(applyAiSuggestion(s.ctx, c.id, STAGE.prep, '测试', BOTH).applied).toBe(false)
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.talking, amazonStatus: '未收到', videoStatus: '未收到' })
    const d = s.creator('15556022', { stage: STAGE.talking, videoStatus: '待审核' })
    applyAiSuggestion(s.ctx, d.id, '清单:验证视频', '测试', BOTH)
    expect(s.get(d.id).stage).toBe(STAGE.talking)
  })

  it('0.7.2：提取的资料：没有链接时不写亚马逊主页，只写 TK 账号时 TK 那一项等我审核、阶段不动', () => {
    const s = setupFlow()
    const c = s.creator('15556023', { stage: STAGE.talking })
    fillAiFields(s.ctx, c.id, { tkAccount: '@demo_creator', amazonUrl: 'https://www.amazon.com/shop/demo' })
    expect(s.get(c.id)).toMatchObject({ tkAccount: '@demo_creator', amazonUrl: null, amazonStatus: '未收到', tkStatus: '待审核', stage: STAGE.talking })
  })

  it('按消息类型判断有没有链接和视频，只看对方发的', () => {
    const m = (direction: 'in' | 'out', type: string, text: string) => ({ direction, type, text })
    expect(evidenceFrom([m('in', 'chat', 'my video is great, see you.ok')])).toEqual({ link: false, video: false })
    expect(evidenceFrom([m('out', 'chat', 'https://example.test/a'), m('out', 'video', '')])).toEqual({ link: false, video: false })
    expect(evidenceFrom([m('in', 'chat', 'here: www.example.com/me'), m('in', 'video', '')])).toEqual({ link: true, video: true })
  })

  it('暂不感兴趣带再联系日期；明确拒绝通知我、不进黑名单；都取消待发任务', () => {
    const s = setupFlow()
    const a = s.creator('15556005', { stage: STAGE.shipped })
    applyAiSuggestion(s.ctx, a.id, STAGE.notNow, '测试', { recontactOn: '2027-02-01' })
    expect(s.get(a.id)).toMatchObject({ stage: STAGE.notNow, recontactOn: '2027-02-01' })
    const b = s.creator('15556006', { stage: STAGE.talking })
    applyAiSuggestion(s.ctx, b.id, STAGE.refused, '测试')
    expect(s.get(b.id)).toMatchObject({ stage: STAGE.refused, blacklisted: false })
    expect(s.alertsFor(b.id).some((x) => x.title.includes(STAGE.refused))).toBe(true)
  })
})
