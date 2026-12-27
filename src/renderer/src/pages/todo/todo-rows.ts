/**
 * 待办页列表的纯函数：筛选、分组、等待时间、处理完之后选谁。不碰 window，方便测试。
 */
import type { TodoItem, TodoKind, TodoPerson, TodoView } from '../../../../preload/api'

export type TodoFilter = 'all' | Exclude<TodoKind, 'reminder'> | 'snoozed'

export const KIND_LABELS: Record<TodoKind, string> = { attention: '需要你处理', draft: 'AI 草稿', review: '等你审核', reply: '新回复', reminder: '提醒' }
const KINDS: readonly TodoKind[] = ['attention', 'draft', 'review', 'reply', 'reminder']

export const FILTERS: readonly { id: TodoFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'attention', label: KIND_LABELS.attention },
  { id: 'draft', label: KIND_LABELS.draft },
  { id: 'review', label: KIND_LABELS.review },
  { id: 'reply', label: KIND_LABELS.reply },
  { id: 'snoozed', label: '稍后提醒' }
]

export interface TodoRowData {
  person: TodoPerson
  /** 这一行显示的那件事；稍后提醒中、已经没有事的人为 null */
  item: TodoItem | null
  /** 还有几件 */
  more: number
}

export interface TodoGroup {
  key: string
  label: string
  kind: TodoKind | null
  rows: TodoRowData[]
}

const rowOf = (person: TodoPerson, item: TodoItem | null): TodoRowData => ({ person, item, more: Math.max(0, person.items.length - 1) })

/** 按筛选得出要显示的行：全部 = 按最重要的事分组；某一类 = 有这类事的人，显示的就是那件事 */
export function groupsFor(view: TodoView, filter: TodoFilter): TodoGroup[] {
  if (filter === 'snoozed') {
    return view.snoozed.length ? [{ key: 'snoozed', label: '稍后提醒', kind: null, rows: view.snoozed.map((p) => rowOf(p, p.items[0] ?? null)) }] : []
  }
  if (filter === 'all') {
    return KINDS.map((k) => ({ key: k, label: KIND_LABELS[k], kind: k, rows: view.people.filter((p) => p.items[0]?.kind === k).map((p) => rowOf(p, p.items[0]!)) })).filter((g) => g.rows.length > 0)
  }
  const rows = view.people.flatMap((p) => {
    const item = p.items.find((i) => i.kind === filter)
    return item ? [rowOf(p, item)] : []
  })
  rows.sort((a, b) => a.item!.since - b.item!.since)
  return rows.length ? [{ key: filter, label: KIND_LABELS[filter], kind: filter, rows }] : []
}

/** 标签上的数字：有这类事的人数 */
export const countFor = (view: TodoView, filter: TodoFilter): number => groupsFor(view, filter).reduce((n, g) => n + g.rows.length, 0)

/** 列表里的顺序 */
export const phonesOf = (groups: readonly TodoGroup[]): string[] => groups.flatMap((g) => g.rows.map((r) => r.person.phone))

/**
 * 处理完 current 之后选谁：原来顺序里排在后面、现在还在列表里的第一位；后面没有了就选前面最近的一位；都没有返回 null。
 */
export function nextAfter(before: readonly string[], now: readonly string[], current: string): string | null {
  const i = before.indexOf(current)
  const left = new Set(now.filter((p) => p !== current))
  return before.slice(i + 1).find((p) => left.has(p)) ?? before.slice(0, Math.max(0, i)).reverse().find((p) => left.has(p)) ?? now.find((p) => p !== current) ?? null
}

/** 等了多久：只用一个单位（「12 分钟」「3 小时」「2 天」） */
export function waitText(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000)
  if (m < 1) return '刚刚'
  if (m < 60) return `${m} 分钟`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h} 小时` : `${Math.floor(h / 24)} 天`
}

/** 名字；没有名字显示号码后四位 */
export function personName(p: { name: string | null; phone: string }): string {
  if (p.name?.trim()) return p.name.trim()
  return p.phone.endsWith('@lid') ? '号码待解析' : `尾号 ${p.phone.slice(-4)}`
}

/** 「不用回复」能清掉点什么时才显示（只剩审核、一键提示、选合作类型时没有用） */
export const canNoReply = (p: TodoPerson): boolean =>
  p.items.some((i) => i.kind === 'attention' || i.kind === 'draft' || i.kind === 'reply' || (i.kind === 'reminder' && i.alertId !== undefined && !i.hint))
