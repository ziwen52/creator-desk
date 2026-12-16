import { describe, expect, it } from 'vitest'
import { STAGES } from '../../src/core/creators'
import { AI_SUGGESTIONS, applyAiSuggestion } from '../../src/core/flow'
import { setupFlow } from '../helpers/flow-setup'

/** 每个阶段 → AI 可以执行的阶段建议（其他只记录） */
const EXPECTED: Record<string, string[]> = {
  未联系: [],
  已建联: ['暂不感兴趣', '明确拒绝'],
  沟通中: ['合作准备中', '暂不感兴趣', '明确拒绝'],
  合作准备中: ['暂不感兴趣', '明确拒绝'],
  产品讲解: [],
  待下单: [],
  已寄样: ['已收货', '暂不感兴趣', '明确拒绝'],
  已收货: ['视频已发布', '暂不感兴趣', '明确拒绝'],
  视频已发布: ['暂不感兴趣', '明确拒绝'],
  已收到反馈: ['暂不感兴趣', '明确拒绝'],
  已完成: [],
  暂不感兴趣: ['沟通中'],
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
    const c = s.creator('15556002', { stage: '已收货', coopType: '私下反馈' })
    expect(applyAiSuggestion(s.ctx, c.id, '视频已发布', '测试').applied).toBe(false)
    expect(applyAiSuggestion(s.ctx, c.id, '已收到反馈', '测试').applied).toBe(true)
  })

  it('清单项「到了」→ 待审核，只在合作准备中；不会变成通过', () => {
    const s = setupFlow()
    const c = s.creator('15556003', { stage: '合作准备中' })
    expect(applyAiSuggestion(s.ctx, c.id, '清单:验证视频', '测试').applied).toBe(true)
    expect(s.get(c.id).videoStatus).toBe('待审核')
    const d = s.creator('15556004', { stage: '沟通中' })
    expect(applyAiSuggestion(s.ctx, d.id, '清单:验证视频', '测试').applied).toBe(false)
  })

  it('暂不感兴趣带再联系日期；明确拒绝通知我、不进黑名单；都取消待发任务', () => {
    const s = setupFlow()
    const a = s.creator('15556005', { stage: '已寄样' })
    applyAiSuggestion(s.ctx, a.id, '暂不感兴趣', '测试', { recontactOn: '2027-02-01' })
    expect(s.get(a.id)).toMatchObject({ stage: '暂不感兴趣', recontactOn: '2027-02-01' })
    const b = s.creator('15556006', { stage: '沟通中' })
    applyAiSuggestion(s.ctx, b.id, '明确拒绝', '测试')
    expect(s.get(b.id)).toMatchObject({ stage: '明确拒绝', blacklisted: false })
    expect(s.alertsFor(b.id).some((x) => x.title.includes('明确拒绝'))).toBe(true)
  })
})
