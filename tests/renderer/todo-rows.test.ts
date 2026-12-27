/** 待办页列表的纯函数：筛选数字、分组、等待时间、处理完后选下一位。 */
import { describe, expect, it } from 'vitest'
import type { TodoItem, TodoKind, TodoPerson, TodoView } from '../../src/preload/api'
import { canNoReply, countFor, FILTERS, groupsFor, nextAfter, personName, phonesOf, waitText } from '../../src/renderer/src/pages/todo/todo-rows'

const item = (kind: TodoKind, since: number, extra: Partial<TodoItem> = {}): TodoItem => ({ key: `${kind}:${since}`, kind, text: kind, since, ...extra })
const person = (id: number, items: TodoItem[], snoozeUntil: number | null = null): TodoPerson => ({ creatorId: id, phone: `1555000${id}`, name: `达人${id}`, stage: '测试', scammer: false, items, snoozeUntil })
const view: TodoView = {
  people: [person(1, [item('attention', 5), item('draft', 6), item('reply', 1)]), person(2, [item('draft', 3)]), person(3, [item('reply', 2)]), person(4, [item('reminder', 4, { alertId: 1 })])],
  snoozed: [person(5, [item('reply', 1)], 99), person(6, [], 100)],
  notices: [],
  oldNotices: []
}

describe('筛选和分组', () => {
  it('全部按最重要的事分组，一人一行，写明还有几件', () => {
    const g = groupsFor(view, 'all')
    expect(g.map((x) => [x.label, x.rows.map((r) => r.person.creatorId)])).toEqual([['需要你处理', [1]], ['AI 草稿', [2]], ['新回复', [3]], ['提醒', [4]]])
    expect(g[0]!.rows[0]!.more).toBe(2)
  })

  it('每个标签显示有这类事的人数；选了某一类就显示那件事，等得久的在前', () => {
    expect(FILTERS.map((f) => [f.label, countFor(view, f.id)])).toEqual([['全部', 4], ['需要你处理', 1], ['AI 草稿', 2], ['等你审核', 0], ['新回复', 2], ['稍后提醒', 2]])
    const drafts = groupsFor(view, 'draft')[0]!.rows
    expect(drafts.map((r) => [r.person.creatorId, r.item!.kind])).toEqual([[2, 'draft'], [1, 'draft']])
  })
})

describe('处理完选下一位', () => {
  it('后面的第一位；后面没有就选前面最近的；都没有就不选；跳过一起消失的', () => {
    expect(nextAfter(['a', 'b', 'c'], ['a', 'c'], 'b')).toBe('c')
    expect(nextAfter(['a', 'b', 'c', 'd'], ['a', 'd'], 'b')).toBe('d')
    expect(nextAfter(['a', 'b', 'c'], ['a', 'b'], 'c')).toBe('b')
    expect(nextAfter(['a'], [], 'a')).toBeNull()
    // 行上的操作：TA 还在列表里（还有等审核的）也移到下一位
    expect(nextAfter(['a', 'b'], ['a', 'b'], 'a')).toBe('b')
  })

  it('列表顺序和显示的一致', () => {
    expect(phonesOf(groupsFor(view, 'all'))).toEqual(['15550001', '15550002', '15550003', '15550004'])
  })
})

describe('一行里的文字', () => {
  it('等了多久只用一个单位；没有名字显示尾号', () => {
    const M = 60_000
    expect([0, 12 * M, 59 * M, 60 * M, 23 * 60 * M, 49 * 60 * M].map(waitText)).toEqual(['刚刚', '12 分钟', '59 分钟', '1 小时', '23 小时', '2 天'])
    expect(personName({ name: ' ', phone: '15551234' })).toBe('尾号 1234')
    expect(personName({ name: null, phone: '99@lid' })).toBe('号码待解析')
  })

  it('只剩审核、一键提示、选合作类型时，「不用回复」不能点', () => {
    expect(canNoReply(person(1, [item('review', 1)]))).toBe(false)
    expect(canNoReply(person(1, [item('reminder', 1, { coopType: true })]))).toBe(false)
    expect(canNoReply(person(1, [item('review', 1), item('reply', 1)]))).toBe(true)
    expect(canNoReply(person(1, [item('reminder', 1, { alertId: 3 })]))).toBe(true)
  })
})
