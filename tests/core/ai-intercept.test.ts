import { describe, expect, it } from 'vitest'
import { DEFAULT_AI_SETTINGS, intercept, parseAiOutput, type AiOutput, type AiSettings } from '../../src/core/ai'
import { out } from '../helpers/ai-setup'

const output = (o: Partial<AiOutput> = {}): AiOutput => {
  const p = parseAiOutput(out(o), 'reply')
  if (!p.ok) throw new Error(p.error)
  return p.value
}
const check = (text: string, o: Partial<AiOutput> = {}, s: Partial<AiSettings> = {}, extra: { whitelist?: string[]; recent?: string[] } = {}) =>
  intercept({
    text,
    output: output(o),
    settings: { ...DEFAULT_AI_SETTINGS, ...s },
    whitelist: extra.whitelist ?? ['https://forms.example.com/apply'],
    recentOutgoing: extra.recent ?? []
  })

describe('固定拦截（一直开）：每条规则都有命中和不命中', () => {
  it('需要人工', () => {
    expect(check('ok', { needs_human: true, needs_human_reason: '不确定' }).join()).toContain('需要人工')
    expect(check('ok', { needs_human: false })).toEqual([])
  })
  it('置信度低于阈值', () => {
    expect(check('ok', { confidence: 0.5 }).join()).toContain('置信度')
    expect(check('ok', { confidence: 0.7 })).toEqual([])
  })
  it('涉及金额或承诺', () => {
    expect(check('ok', { involves_money_or_promise: true }).join()).toContain('金额或承诺')
    expect(check('ok', { involves_money_or_promise: false })).toEqual([])
  })
  it('白名单以外的链接', () => {
    expect(check('fill this https://evil.example.net/x').join()).toContain('白名单以外')
    expect(check('see www.other-site.example.org please').join()).toContain('白名单以外')
    expect(check('fill this https://forms.example.com/apply?id=3')).toEqual([])
  })
  it('和我方最近 3 条几乎一样', () => {
    const recent = ['Hi! Just checking in about the collab.']
    expect(check('Hi! Just checking in about the collab!', {}, {}, { recent }).join()).toContain('几乎一样')
    expect(check('Here are the details of the sample you asked for.', {}, {}, { recent })).toEqual([])
  })
})

describe('软件不用关键词检查内容', () => {
  it('金额、评价、退款、数字、长度、语言：只要 AI 没标需要人工或涉及金额，都不拦', () => {
    for (const text of ['It costs $20', 'please show your review page', 'we will refund you', 'the size is 42', 'x'.repeat(700), '你好，我们明天发货']) {
      expect(check(text)).toEqual([])
    }
  })
  it('程序从不改写文字：拦截只返回原因', () => {
    const text = 'unchanged text https://evil.example.net'
    const reasons = check(text)
    expect(reasons.length).toBe(1)
    expect(text).toBe('unchanged text https://evil.example.net')
  })
})
