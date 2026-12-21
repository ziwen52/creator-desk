/** 助手栏「下一个」的顺序：需要你处理 > AI 草稿 > 新回复，同类按等待时间；同一位达人只排一次。号码一律虚构。 */
import { describe, expect, it } from 'vitest'
import { buildQueue, nextInQueue } from '../../src/renderer/src/assistant/queue'

const input = {
  attention: [
    { phone: '15550003', createdAt: 300 },
    { phone: null, createdAt: 100 },
    { phone: '15550004', createdAt: 200 }
  ],
  drafts: [
    { creatorPhone: '15550001', createdAt: 50 },
    { creatorPhone: '15550003', createdAt: 10 },
    { creatorPhone: '15550005', createdAt: 20 }
  ],
  replies: [
    { phone: '15550006', lastAt: 5 },
    { phone: '15550001', lastAt: 1 },
    { phone: '15550007', lastAt: 2 }
  ]
}

describe('下一个', () => {
  it('0.7.0：跳过设了稍后提醒的达人', () => {
    const q = buildQueue({ ...input, snoozed: ['15550004', '15550005'] })
    expect(q.map((x) => x.phone)).not.toContain('15550004')
    expect(q.map((x) => x.phone)).not.toContain('15550005')
    expect(q[0]!.phone).toBe('15550003')
  })

  it('需要你处理 > AI 草稿 > 新回复，同类等得久的在前，同一位只排一次', () => {
    expect(buildQueue(input).map((x) => `${x.kind}:${x.phone}`)).toEqual([
      'attention:15550004',
      'attention:15550003',
      'draft:15550005',
      'draft:15550001',
      'reply:15550007',
      'reply:15550006'
    ])
  })

  it('跳过当前这位；当前不在队列里就从头开始；没有了返回 null', () => {
    const q = buildQueue(input)
    expect(nextInQueue(q, '15550004')!.phone).toBe('15550003')
    expect(nextInQueue(q, '15559999')!.phone).toBe('15550004')
    expect(nextInQueue(buildQueue({ attention: [], drafts: [{ creatorPhone: '15550001', createdAt: 1 }], replies: [] }), '15550001')).toBeNull()
  })
})
