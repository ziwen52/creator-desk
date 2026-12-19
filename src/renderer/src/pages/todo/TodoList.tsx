/**
 * 待办页左边：完整待办列表和筛选（需要你处理、AI 草稿、等你审核、达人有新回复、通知）。
 * 点名字 = 去 WhatsApp 页打开这个对话；点「详情」= 右边显示这位达人的完整信息。
 */
import { useCallback, useEffect, useState } from 'react'
import type { AiRunView, PendingView } from '../../../../preload/api'
import { errorText, fmtTime } from '../../ui'
import { openInWhatsApp } from '../../navigation'
import { fmtDuration, phoneText } from '../creators/flow-ui'

type Filter = 'all' | 'attention' | 'drafts' | 'reviews' | 'replies' | 'alerts'

interface Row {
  key: string
  filter: Exclude<Filter, 'all'>
  phone: string | null
  name: string
  tag: string
  text: string
  at: number
  alertId?: number
}

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'attention', label: '需要你处理' },
  { id: 'drafts', label: 'AI 草稿' },
  { id: 'reviews', label: '等你审核' },
  { id: 'replies', label: '达人有新回复' },
  { id: 'alerts', label: '通知' }
]

function rowsOf(p: PendingView, drafts: AiRunView[], now: number): Row[] {
  return [
    ...p.attention.map((a) => ({ key: `att-${a.id}`, filter: 'attention' as const, phone: a.phone, name: a.title, tag: '需要你处理', text: `${a.body}${a.reminders > 0 ? `（已再提醒 ${a.reminders} 次）` : ''}`, at: a.createdAt, alertId: a.id })),
    ...drafts.map((d) => ({ key: `draft-${d.id}`, filter: 'drafts' as const, phone: d.creatorPhone, name: d.creatorName ?? (d.creatorPhone ? phoneText(d.creatorPhone) : `达人 #${d.creatorId}`), tag: d.blocked.length ? `${d.triggerLabel} · 被拦下` : d.triggerLabel, text: (d.draftText ?? '').slice(0, 60), at: d.createdAt })),
    ...p.reviews.map((r) => ({ key: `rev-${r.creatorId}-${r.item}`, filter: 'reviews' as const, phone: r.phone, name: r.name ?? phoneText(r.phone), tag: `${r.label}${r.status}`, text: `已等 ${fmtDuration(r.waitingMs)}`, at: now - r.waitingMs })),
    ...p.replies.map((r) => ({ key: `rep-${r.creatorId}`, filter: 'replies' as const, phone: r.phone, name: r.name ?? phoneText(r.phone), tag: r.scammer ? `${r.stage} · 骗子` : r.stage, text: r.lastBody.slice(0, 60), at: r.lastAt })),
    ...p.alerts.map((a) => ({ key: `al-${a.id}`, filter: 'alerts' as const, phone: a.phone, name: a.title, tag: '通知', text: a.body, at: a.createdAt, alertId: a.id }))
  ]
}

export function TodoList(props: { selected: string | null; onDetail: (phone: string) => void }): React.JSX.Element {
  const [data, setData] = useState<PendingView | null>(null)
  const [drafts, setDrafts] = useState<AiRunView[]>([])
  const [filter, setFilter] = useState<Filter>('all')
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(() => {
    void window.api.flow.pending().then(setData)
    void window.api.ai.drafts(null).then(setDrafts)
  }, [])
  useEffect(() => {
    reload()
    const offs = [window.api.flow.onChanged(reload), window.api.messages.onChanged(reload), window.api.creators.onChanged(reload)]
    return () => offs.forEach((off) => off())
  }, [reload])
  if (!data) return <div className="todo-list muted">加载中…</div>
  const rows = rowsOf(data, drafts, Date.now())
  const count = (f: Filter): number => (f === 'all' ? rows.length : rows.filter((r) => r.filter === f).length)
  const shown = filter === 'all' ? rows : rows.filter((r) => r.filter === filter)
  const open = (phone: string): void => {
    setError(null)
    openInWhatsApp(phone).catch((e: unknown) => setError(errorText(e)))
  }

  return (
    <div className="todo-list">
      <div className="todo-filters" role="tablist" aria-label="筛选">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={filter === f.id ? 'todo-filter active' : 'todo-filter'} onClick={() => setFilter(f.id)}>
            {f.label}
            <span className={f.id === 'attention' && count(f.id) > 0 ? 'todo-count urgent' : 'todo-count'}>{count(f.id)}</span>
          </button>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="todo-rows">
        {shown.length === 0 && <li className="muted empty">没有</li>}
        {shown.map((r) => (
          <li key={r.key} className={[r.filter === 'attention' ? 'urgent' : '', r.phone && r.phone === props.selected ? 'active' : ''].filter(Boolean).join(' ')}>
            <div className="todo-line">
              {r.phone ? <button type="button" className="link-button" title="在 WhatsApp 中打开" onClick={() => open(r.phone!)}>{r.name}</button> : <b>{r.name}</b>}
              <span className={r.filter === 'attention' ? 'tag tag-red' : 'tag'}>{r.tag}</span>
              <span className="spacer" />
              <span className="muted">{fmtTime(r.at)}</span>
            </div>
            <div className="todo-text">{r.text}</div>
            <div className="todo-ops">
              {r.phone && <button type="button" className="link-button" onClick={() => props.onDetail(r.phone!)}>详情</button>}
              {r.alertId !== undefined && (
                <button type="button" className="link-button" onClick={() => void window.api.flow.action({ kind: 'dismissAlert', alertId: r.alertId! }).then(reload)}>
                  {r.filter === 'attention' ? '已处理' : '知道了'}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
