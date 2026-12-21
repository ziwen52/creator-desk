/**
 * 待办页左边：完整待办列表和筛选（需要你处理、AI 草稿、等你审核、达人有新回复、通知）。
 * 点名字 = 去 WhatsApp 页打开这个对话；点「详情」= 右边显示这位达人的完整信息。
 * 0.7.0：每条有「不用回复」（只清掉这一次）和「稍后提醒」；通知可以「全部知道了」，超过 3 天自动收起；
 * 同一位达人的通知并进他的「新回复」。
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
  creatorId?: number
  /** AI 草稿：「不用回复」时一起丢弃 */
  draftId?: number
  /** 并进来的通知（「知道了」一起清掉） */
  noticeIds?: number[]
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
    ...p.attention.map((a) => ({ key: `att-${a.id}`, filter: 'attention' as const, phone: a.phone, name: a.title, tag: '需要你处理', text: `${a.body}${a.reminders > 0 ? `（已再提醒 ${a.reminders} 次）` : ''}`, at: a.createdAt, alertId: a.id, creatorId: a.creatorId ?? undefined })),
    ...drafts.map((d) => ({ key: `draft-${d.id}`, filter: 'drafts' as const, phone: d.creatorPhone, name: d.creatorName ?? (d.creatorPhone ? phoneText(d.creatorPhone) : `达人 #${d.creatorId}`), tag: d.blocked.length ? `${d.triggerLabel} · 被拦下` : d.triggerLabel, text: (d.draftText ?? '').slice(0, 60), at: d.createdAt, creatorId: d.creatorId, draftId: d.id })),
    ...p.reviews.map((r) => ({ key: `rev-${r.creatorId}-${r.item}`, filter: 'reviews' as const, phone: r.phone, name: r.name ?? phoneText(r.phone), tag: `${r.label}${r.status}`, text: `已等 ${fmtDuration(r.waitingMs)}`, at: now - r.waitingMs })),
    ...p.replies.map((r) => ({
      key: `rep-${r.creatorId}`,
      filter: 'replies' as const,
      phone: r.phone,
      name: r.name ?? phoneText(r.phone),
      tag: [r.scammer ? `${r.stage} · 骗子` : r.stage, ...r.notices.map((a) => a.title.replace(/^.*?：/, ''))].join(' · '),
      text: r.lastBody.slice(0, 60),
      at: r.lastAt,
      creatorId: r.creatorId,
      noticeIds: r.notices.map((a) => a.id)
    })),
    ...p.alerts.map((a) => ({ key: `al-${a.id}`, filter: 'alerts' as const, phone: a.phone, name: a.title, tag: a.kind === 'hint' ? '提示' : '通知', text: a.body, at: a.createdAt, alertId: a.id, creatorId: a.creatorId ?? undefined }))
  ]
}

const SNOOZE: { choice: '1h' | 'later' | 'tomorrow'; label: string }[] = [
  { choice: '1h', label: '1 小时' },
  { choice: 'later', label: '今天晚些' },
  { choice: 'tomorrow', label: '明天' }
]

function RowOps(props: { r: Row; onDone: () => void; onError: (e: unknown) => void }): React.JSX.Element | null {
  const { r } = props
  const [open, setOpen] = useState(false)
  const id = r.creatorId
  if (id === undefined || r.filter === 'reviews') return null
  const act = (p: Promise<unknown>): void => {
    setOpen(false)
    p.then(props.onDone).catch(props.onError)
  }
  const noReply = (): void =>
    act((r.draftId !== undefined ? window.api.ai.discardDraft(r.draftId) : Promise.resolve()).then(() => window.api.flow.action({ kind: 'noReply', id })))
  return (
    <>
      {r.filter !== 'alerts' && <button type="button" className="link-button" onClick={noReply} title="只清掉这一次，对方再发消息照常出现">不用回复</button>}
      {open ? (
        SNOOZE.map((s) => (
          <button key={s.choice} type="button" className="link-button" onClick={() => act(window.api.flow.action({ kind: 'snooze', id, choice: s.choice }))}>
            {s.label}
          </button>
        ))
      ) : (
        <button type="button" className="link-button" onClick={() => setOpen(true)}>稍后提醒</button>
      )}
    </>
  )
}

export function TodoList(props: { selected: string | null; onDetail: (phone: string) => void }): React.JSX.Element {
  const [data, setData] = useState<PendingView | null>(null)
  const [drafts, setDrafts] = useState<AiRunView[]>([])
  const [filter, setFilter] = useState<Filter>('all')
  const [error, setError] = useState<string | null>(null)
  const [showOld, setShowOld] = useState(false)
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
  const snoozed = new Set(data.snoozed.map((s) => s.phone))
  const rows = rowsOf(data, drafts.filter((d) => !d.creatorPhone || !snoozed.has(d.creatorPhone)), Date.now())
  const old = data.collapsed
  const notices = data.alerts.filter((a) => a.kind !== 'hint').length + data.replies.reduce((n, r) => n + r.notices.length, 0)
  const fail = (e: unknown): void => setError(errorText(e))
  const dismiss = (ids: number[]): void => {
    Promise.all(ids.map((alertId) => window.api.flow.action({ kind: 'dismissAlert', alertId })))
      .then(reload)
      .catch(fail)
  }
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
      {(notices > 0 || old.length > 0 || data.snoozed.length > 0) && (
        <div className="toolbar wrap todo-tools">
          {notices + old.length > 0 && (
            <button type="button" className="link-button" onClick={() => void window.api.flow.action({ kind: 'ackNotices' }).then(reload).catch(fail)}>
              通知全部知道了（{notices + old.length}）
            </button>
          )}
          {old.length > 0 && (
            <button type="button" className="link-button" onClick={() => setShowOld((v) => !v)}>
              {showOld ? '收起' : '展开'}超过 3 天的通知（{old.length}）
            </button>
          )}
          {data.snoozed.length > 0 && <span className="muted">稍后提醒 {data.snoozed.length} 位</span>}
        </div>
      )}
      {showOld && (
        <ul className="todo-rows">
          {old.map((a) => (
            <li key={`old-${a.id}`} className="muted">
              <div className="todo-line">
                <b>{a.title}</b>
                <span className="spacer" />
                <span>{fmtTime(a.createdAt)}</span>
              </div>
              <div className="todo-text">{a.body}</div>
            </li>
          ))}
        </ul>
      )}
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
                <button type="button" className="link-button" onClick={() => dismiss([r.alertId!])}>
                  {r.filter === 'attention' ? '已处理' : r.filter === 'alerts' && r.tag === '提示' ? '忽略' : '知道了'}
                </button>
              )}
              {r.noticeIds && r.noticeIds.length > 0 && (
                <button type="button" className="link-button" onClick={() => dismiss(r.noticeIds!)}>
                  通知知道了
                </button>
              )}
              <RowOps r={r} onDone={reload} onError={fail} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
