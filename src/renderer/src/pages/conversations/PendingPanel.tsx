import { useCallback, useEffect, useState } from 'react'
import type { FlowAlertView, PendingView } from '../../../../preload/api'
import { errorText, fmtTime, Modal } from '../../ui'
import { fmtDuration, phoneText } from '../creators/flow-ui'

/** 确认草稿：可以改文字，确认后进发件箱 */
function DraftDialog(props: { alert: FlowAlertView; onClose: () => void }): React.JSX.Element {
  const d = props.alert.draft!
  const [body, setBody] = useState(d.body)
  const [error, setError] = useState<string | null>(null)
  const send = (): void => {
    window.api.flow
      .action({ kind: 'confirmDraft', alertId: props.alert.id, body })
      .then(props.onClose)
      .catch((e: unknown) => setError(errorText(e)))
  }
  return (
    <Modal title={props.alert.title} onClose={props.onClose}>
      <textarea rows={8} value={body} onChange={(e) => setBody(e.target.value)} aria-label="草稿内容" />
      {d.images.length > 0 && <p className="muted">另有 {d.images.length} 张图片一起发送。</p>}
      <div className="toolbar">
        <button type="button" className="button" onClick={send}>确认，进发件箱</button>
        <button type="button" className="button secondary" onClick={() => void window.api.flow.action({ kind: 'dismissAlert', alertId: props.alert.id }).then(props.onClose)}>不发</button>
        {error && <span className="error" role="alert">{error}</span>}
      </div>
    </Modal>
  )
}

/** 对话页顶部：「达人有新回复」「等你审核」和未处理的通知（草稿、提醒）。 */
export function PendingPanel(props: { onOpen: (phone: string) => void }): React.JSX.Element {
  const [data, setData] = useState<PendingView | null>(null)
  const [draft, setDraft] = useState<FlowAlertView | null>(null)
  const reload = useCallback(() => void window.api.flow.pending().then(setData), [])
  useEffect(() => {
    reload()
    const offs = [window.api.flow.onChanged(reload), window.api.messages.onChanged(reload), window.api.creators.onChanged(reload)]
    return () => offs.forEach((off) => off())
  }, [reload])
  if (!data) return <div className="pending muted">加载中…</div>
  const phoneOf = (id: number | null): string | null =>
    id === null ? null : (data.replies.find((r) => r.creatorId === id)?.phone ?? data.reviews.find((r) => r.creatorId === id)?.phone ?? null)
  return (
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
            <li key={r.creatorId}>
              <button type="button" className="link-button" onClick={() => props.onOpen(r.phone)}>{r.name ?? phoneText(r.phone)}</button> <span className="tag tag-amber">{r.stage}</span>{' '}
              <span className="muted">已等 {fmtDuration(r.waitingMs)}</span>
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
              {a.draft && <button type="button" className="link-button" onClick={() => setDraft(a)}>查看草稿</button>}{' '}
              {phoneOf(a.creatorId) && <button type="button" className="link-button" onClick={() => props.onOpen(phoneOf(a.creatorId)!)}>打开对话</button>}{' '}
              <button type="button" className="link-button" onClick={() => void window.api.flow.action({ kind: 'dismissAlert', alertId: a.id }).then(reload)}>{a.draft ? '不发' : '知道了'}</button>
            </li>
          ))}
        </ul>
      </section>
      {draft && <DraftDialog alert={draft} onClose={() => { setDraft(null); reload() }} />}
    </div>
  )
}
