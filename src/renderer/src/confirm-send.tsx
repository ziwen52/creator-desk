/**
 * 等我确认的消息（「人工确认」发送模式）：显示要发的文字和图片，点「确认发送」后由软件发出（文字和图片都发），
 * 点「不发了」取消。助手栏和发件箱共用。
 */
import { useCallback, useEffect, useState } from 'react'
import type { OutboxTaskView } from '../../preload/api'
import { errorText, Thumb } from './ui'

/** 这位达人等我确认的任务，和已经点了发送、还没发出的任务（写明原因） */
function useAwaitingConfirm(creatorId: number): { tasks: OutboxTaskView[]; waiting: { id: number; reason: string }[]; reload: () => void } {
  const [tasks, setTasks] = useState<OutboxTaskView[]>([])
  const [waiting, setWaiting] = useState<{ id: number; reason: string }[]>([])
  const reload = useCallback(() => {
    void window.api.outbox.status().then((s) => {
      setTasks(s.awaitingConfirm.filter((t) => t.creatorId === creatorId))
      const offline = s.lastTick?.outcome === 'not_connected' ? `还没发：WhatsApp 未连接或读取对话失败（${s.lastTick.reason ?? ''}）` : null
      setWaiting(s.waiting.filter((t) => t.creatorId === creatorId).map((t) => ({ id: t.id, reason: offline ?? t.reason ?? '排队中，马上发出' })))
    })
  }, [creatorId])
  useEffect(() => {
    reload()
    return window.api.outbox.onChanged(reload)
  }, [reload])
  return { tasks, waiting, reload }
}

export function ConfirmSendCard(props: { t: OutboxTaskView; showPhone?: boolean; onDone: () => void }): React.JSX.Element {
  const { t } = props
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = (p: Promise<boolean>): void => {
    setBusy(true)
    setError(null)
    p.then((ok) => (ok ? props.onDone() : setError('这条已经处理过了')))
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }
  return (
    <div className="as-hintcard confirm-send">
      <div className="as-small">
        {props.showPhone && <b>+{t.phone} </b>}等你确认：{t.source}
      </div>
      {t.body.trim() && <div className="as-readonly">{t.body}</div>}
      {t.images.length > 0 && <div className="as-thumbs">{t.images.map((n) => <Thumb key={n} name={n} />)}</div>}
      <div className="as-actions">
        <button type="button" className="as-btn primary" disabled={busy} onClick={() => act(window.api.outbox.confirm(t.id))}>确认发送</button>
        <button type="button" className="as-btn" disabled={busy} onClick={() => act(window.api.outbox.cancel(t.id))}>不发了</button>
      </div>
      {error && <div className="error as-small" role="alert">{error}</div>}
    </div>
  )
}

export function AssistantConfirm(props: { creatorId: number }): React.JSX.Element | null {
  const { tasks, waiting, reload } = useAwaitingConfirm(props.creatorId)
  if (tasks.length + waiting.length === 0) return null
  return (
    <section className="as-block" aria-label="等你确认发送">
      {tasks.map((t) => <ConfirmSendCard key={t.id} t={t} onDone={reload} />)}
      {waiting.map((t) => <div key={t.id} className="as-note" role="status">{t.reason}</div>)}
    </section>
  )
}
