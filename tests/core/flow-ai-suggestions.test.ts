import { describe, expect, it } from 'vitest'
import { STAGES } from '../../src/core/creators'
import { AI_SUGGESTIONS, applyAiSuggestion } from '../../src/core/flow'
import { setupFlow } from '../helpers/flow-setup'
import { STAGE } from '../../src/core/stages'

/** 每个阶段 → AI 可以执行的阶段建议（其他只记录） */
const EXPECTED: Record<string, string[]> = {
  未联系: [],
  已建联: [STAGE.notNow, STAGE.refused],
  沟通中: [STAGE.prep, STAGE.notNow, STAGE.refused],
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
  不符合要求: []
}
const STAGE_SUGGESTIONS = AI_SUGGESTIONS.filter((s) => !s.startsWith('清单:'))

describe('AI 的阶段建议：只执行白名单里的', () => {
  it('每个阶段允许的变化和清单一致（TK 视频合作）', () => {
    expect([...STAGES].sort()).toEqual(Object.keys(EXPECTED).sort())
    for (const stage of STAGES) {
      const applied = STAGE_SUGGESTIONS.filter((to) => {
        const s = setupFlow()
        const c = s.creator('15556001', { stage, coopType: 'TK 视频' })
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

  it('清单项「到了」→ 待审核，在沟通中和合作准备中；不会变成通过；其他阶段不执行', () => {
    const s = setupFlow()
    const c = s.creator('15556003', { stage: STAGE.prep })
    expect(applyAiSuggestion(s.ctx, c.id, '清单:验证视频', '测试').applied).toBe(true)
    expect(s.get(c.id).videoStatus).toBe('待审核')
    const d = s.creator('15556004', { stage: STAGE.shipped })
    expect(applyAiSuggestion(s.ctx, d.id, '清单:验证视频', '测试').applied).toBe(false)
  })

  it('0.7.0：沟通中应用第一项清单建议 → 待审核，阶段进入合作准备中；第二项照常待审核', () => {
    const s = setupFlow()
    const c = s.creator('15556013', { stage: STAGE.talking })
    const r = applyAiSuggestion(s.ctx, c.id, '清单:验证视频', '测试')
    expect(r.applied).toBe(true)
    expect(r.note).toContain(STAGE.prep)
    expect(s.get(c.id)).toMatchObject({ videoStatus: '待审核', stage: STAGE.prep })
    expect(applyAiSuggestion(s.ctx, c.id, '清单:报名填表', '测试').applied).toBe(true)
    expect(s.get(c.id)).toMatchObject({ formStatus: '待核对', stage: STAGE.prep })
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
