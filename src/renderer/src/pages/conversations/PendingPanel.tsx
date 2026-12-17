import { useCallback, useEffect, useState } from 'react'
import type { AiRunView, PendingView } from '../../../../preload/api'
import { fmtTime } from '../../ui'
import { fmtDuration, phoneText } from '../creators/flow-ui'

/** 对话页顶部：「需要你处理」永远在最上面（红色）；下面是「达人有新回复」「等你审核」（按清单项）、AI 草稿和普通通知。 */
export function PendingPanel(props: { onOpen: (phone: string) => void }): React.JSX.Element {
  const [data, setData] = useState<PendingView | null>(null)
  const [drafts, setDrafts] = useState<AiRunView[]>([])
  const reload = useCallback(() => {
    void window.api.flow.pending().then(setData)
    void window.api.ai.drafts(null).then(setDrafts)
  }, [])
  useEffect(() => {
    reload()
    const offs = [window.api.flow.onChanged(reload), window.api.messages.onChanged(reload), window.api.creators.onChanged(reload)]
    return () => offs.forEach((off) => off())
  }, [reload])
  if (!data) return <div className="pending muted">加载中…</div>
  return (
    <>
    {data.attention.length > 0 && (
      <section className="attention-list" aria-label="需要你处理">
        <h3>需要你处理（{data.attention.length}）</h3>
        <ul className="compact">
          {data.attention.map((a) => (
            <li key={a.id}>
              {a.phone ? (
                <button type="button" className="link-button" onClick={() => props.onOpen(a.phone!)}>{a.title}</button>
              ) : (
                <b>{a.title}</b>
              )}{' '}
              <span>{a.body}</span> <span className="muted">{fmtTime(a.createdAt)}{a.reminders > 0 ? ` · 已再提醒 ${a.reminders} 次` : ''}</span>{' '}
              <button type="button" className="link-button" onClick={() => void window.api.flow.action({ kind: 'dismissAlert', alertId: a.id }).then(reload)}>已处理</button>
            </li>
          ))}
        </ul>
      </section>
    )}
    <div className="pending">
      <section>
        <h3>达人有新回复（{data.replies.length}）</h3>
        <ul className="compact">
          {data.replies.length === 0 && <li className="muted">没有</li>}
          {data.replies.map((r) => (
            <li key={r.creatorId}>
              <button type="button" className="link-button" onClick={() => props.onOpen(r.phone)}>{r.name ?? phoneText(r.phone)}</button>
              {r.scammer && <span className="tag tag-red">骗子</span>} <span className="tag">{r.stage}</span> <span className="muted">{fmtTime(r.lastAt)} {r.lastBody.slice(0, 40)}</span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>等你审核（{data.reviews.length}）</h3>
        <ul className="compact">
          {data.reviews.length === 0 && <li className="muted">没有</li>}
          {data.reviews.map((r) => (
            <li key={`${r.creatorId}-${r.item}`}>
              <button type="button" className="link-button" onClick={() => props.onOpen(r.phone)}>{r.name ?? phoneText(r.phone)}</button> ·{' '}
              <span className="tag tag-amber">{r.label}{r.status}</span>{' '}
              <span className="muted">已等 {fmtDuration(r.waitingMs)}</span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>AI 草稿（{drafts.length}）</h3>
        <ul className="compact">
          {drafts.length === 0 && <li className="muted">没有</li>}
          {drafts.map((d) => (
            <li key={d.id}>
              {d.creatorPhone ? (
                <button type="button" className="link-button" onClick={() => props.onOpen(d.creatorPhone!)}>{d.creatorName ?? phoneText(d.creatorPhone)}</button>
              ) : (
                <span>{d.creatorName ?? `达人 #${d.creatorId}`}</span>
              )}{' '}
              <span className="tag">{d.triggerLabel}</span> {d.blocked.length > 0 && <span className="tag tag-amber">被拦下</span>}{' '}
              <span className="muted">{fmtTime(d.createdAt)} {(d.draftText ?? '').slice(0, 40)}</span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>通知（{data.alerts.length}）</h3>
        <ul className="compact">
          {data.alerts.length === 0 && <li className="muted">没有</li>}
          {data.alerts.map((a) => (
            <li key={a.id}>
              <span title={a.body}>{a.title}</span> <span className="muted">{fmtTime(a.createdAt)}</span>{' '}
              {a.phone && <button type="button" className="link-button" onClick={() => props.onOpen(a.phone!)}>打开对话</button>}{' '}
              <button type="button" className="link-button" onClick={() => void window.api.flow.action({ kind: 'dismissAlert', alertId: a.id }).then(reload)}>知道了</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
    </>
  )
}
