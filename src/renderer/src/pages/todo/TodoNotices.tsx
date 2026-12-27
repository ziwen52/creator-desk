/** 顶部的「通知 (N)」：点开是下拉列表。通知只是告诉我一声，不进主列表；超过 3 天的默认收起。 */
import { useState } from 'react'
import type { FlowAlertView, TodoView } from '../../../../preload/api'
import { fmtTime } from '../../ui'
import { Popover } from './Popover'

function List(props: { list: FlowAlertView[]; onOpen: (phone: string) => void; onDismiss: (id: number) => void }): React.JSX.Element {
  return (
    <ul className="notice-list">
      {props.list.map((a) => (
        <li key={a.id}>
          <div className="notice-head">
            <b>{a.title}</b>
            <span className="muted">{fmtTime(a.createdAt)}</span>
          </div>
          {a.body && <p>{a.body}</p>}
          <div className="notice-ops">
            {a.phone && <button type="button" className="link-button" onClick={() => props.onOpen(a.phone!)}>打开对话</button>}
            <button type="button" className="link-button" onClick={() => props.onDismiss(a.id)}>知道了</button>
          </div>
        </li>
      ))}
    </ul>
  )
}

export function TodoNotices(props: { view: TodoView; onOpen: (phone: string) => void; onDone: (p: Promise<unknown>) => void }): React.JSX.Element {
  const { notices, oldNotices } = props.view
  const [showOld, setShowOld] = useState(false)
  const dismiss = (alertId: number): void => props.onDone(window.api.flow.action({ kind: 'dismissAlert', alertId }))
  return (
    <Popover label={`通知 (${notices.length})`} className="button secondary small" menuClass="popover-notices">
      {(close) => (
        <>
          <div className="notice-bar">
            <b>通知</b>
            <span className="spacer" />
            <button type="button" className="link-button" disabled={notices.length + oldNotices.length === 0} onClick={() => { close(); props.onDone(window.api.flow.action({ kind: 'ackNotices' })) }}>全部知道了</button>
          </div>
          {notices.length === 0 && <p className="muted notice-empty">没有新通知</p>}
          <List list={notices} onOpen={props.onOpen} onDismiss={dismiss} />
          {oldNotices.length > 0 && <button type="button" className="link-button notice-old" onClick={() => setShowOld((v) => !v)}>{showOld ? '收起' : '展开'}超过 3 天的（{oldNotices.length}）</button>}
          {showOld && <List list={oldNotices} onOpen={props.onOpen} onDismiss={dismiss} />}
        </>
      )}
    </Popover>
  )
}
