import { useCallback, useEffect, useState } from 'react'
import type { OutboxStatusView, OutboxTaskView, TaskStatusName } from '../../../preload/api'
import { errorText, fmtTime } from '../ui'
import { SafetyPanel } from './outbox/SafetyPanel'

const STATUS_LABELS: Record<TaskStatusName, string> = { pending: '待发', sending: '发送中', sent: '已发', failed: '失败', cancelled: '已取消' }
const FILTERS: { label: string; statuses: TaskStatusName[] }[] = [
  { label: '待发 / 发送中', statuses: ['pending', 'sending'] },
  { label: '已发', statuses: ['sent'] },
  { label: '失败 / 已取消', statuses: ['failed', 'cancelled'] },
  { label: '全部', statuses: [] }
]
const OUTCOME_LABELS: Record<string, string> = {
  idle: '空闲：没有到时间的任务',
  waiting: '等待',
  stopped: '已急停',
  not_connected: 'WhatsApp 未连接，暂停发送',
  recovered: '已核对发送中的任务',
  awaiting_manual: '等我在 WhatsApp 里按发送',
  presented: '已打开对话，等我按发送',
  sent: '刚发出一条',
  cancelled: '刚取消一条',
  failed: '刚有一条失败',
  retry: '发送失败，稍后重试',
  uncertain: '发送结果不确定，下次先核对聊天记录'
}

const PART_MARK = { sent: '✓', failed: '✗', pending: '…' } as const
const partial = (t: OutboxTaskView): boolean => t.parts.some((p) => p.status === 'sent') && t.parts.some((p) => p.status !== 'sent')

/** 每部分的状态：文字 ✓ · 图片 1 ✗ · 图片 2 … */
function PartsLine(props: { t: OutboxTaskView }): React.JSX.Element | null {
  if (props.t.parts.length < 2) return null
  let img = 0
  return (
    <div className="muted">
      {props.t.parts.map((p, i) => {
        const label = p.type === 'text' ? '文字' : `图片 ${++img}`
        return (
          <span key={i} className={p.status === 'failed' ? 'warn' : undefined} title={p.reason ?? undefined}>
            {i > 0 ? ' · ' : ''}{label} {PART_MARK[p.status]}
          </span>
        )
      })}
    </div>
  )
}

/** 发件箱：任务列表、人工确认、安全阀。 */
export function OutboxPage(): React.JSX.Element {
  const [filter, setFilter] = useState(0)
  const [tasks, setTasks] = useState<OutboxTaskView[]>([])
  const [status, setStatus] = useState<OutboxStatusView | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const reload = useCallback(() => {
    void window.api.outbox.list(FILTERS[filter]!.statuses).then(setTasks)
    void window.api.outbox.status().then(setStatus)
  }, [filter])

  useEffect(() => {
    reload()
    const off = window.api.outbox.onChanged(reload)
    const timer = setInterval(reload, 15_000)
    return () => {
      off()
      clearInterval(timer)
    }
  }, [reload])

  const act = (p: Promise<boolean>, ok: string): void => {
    p.then((done) => setMessage(done ? ok : '没有可操作的任务')).catch((e: unknown) => setMessage(errorText(e))).finally(reload)
  }

  const awaiting = tasks.find((t) => t.id === status?.awaitingManual) ?? null
  const last = status?.lastTick

  return (
    <div className="page-fill">
      <SafetyPanel />
      {status?.awaitingManual !== null && status?.awaitingManual !== undefined && (
        <div className="banner" role="alert">
          人工确认：已在 WhatsApp 里打开{awaiting ? ` +${awaiting.phone} 的` : ''}对话并填好内容，按发送后会自动记为已发。
          <button type="button" className="button secondary" onClick={() => act(window.api.outbox.manualDone(), '已记为已发')}>我已发送</button>
          <button type="button" className="button secondary" onClick={() => act(window.api.outbox.manualAbandon(), '已取消这条')}>不发了</button>
        </div>
      )}
      <div className="toolbar wrap">
        {FILTERS.map((f, i) => (
          <button key={f.label} type="button" className={i === filter ? 'tab active' : 'tab'} onClick={() => setFilter(i)}>
            {f.label}
          </button>
        ))}
        <span className="spacer" />
        {status && (
          <span className="muted">
            待发 {status.counts.pending} · 发送中 {status.counts.sending} · 已发 {status.counts.sent} · 失败 {status.counts.failed} · 已取消 {status.counts.cancelled}
          </span>
        )}
      </div>
      <p className="muted" role="status">
        发送器：{last ? `${OUTCOME_LABELS[last.outcome] ?? last.outcome}${last.reason ? `（${last.reason}）` : ''} · ${fmtTime(last.at)}` : '启动中'}
        {message ? ` · ${message}` : ''}
      </p>
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr><th>编号</th><th>号码</th><th>来源</th><th>方式</th><th>计划时间</th><th>状态</th><th>尝试</th><th>内容</th><th>原因</th><th /></tr>
          </thead>
          <tbody>
            {tasks.length === 0 && <tr><td colSpan={10} className="muted empty">没有任务。在「达人」页勾选达人后点「发送开场白」。</td></tr>}
            {tasks.map((t) => (
              <tr key={t.id}>
                <td>{t.key}</td>
                <td>+{t.phone}</td>
                <td>{t.source}</td>
                <td>{t.mode === 'manual' ? '人工确认' : '全自动'}</td>
                <td>{fmtTime(t.scheduledAt)}{t.nextTryAt ? ` → ${fmtTime(t.nextTryAt)}` : ''}</td>
                <td><span className={`tag status-${t.status}`}>{t.status === 'failed' && partial(t) ? '部分失败' : STATUS_LABELS[t.status]}</span></td>
                <td>{t.attempts}</td>
                <td className="note-cell" title={t.body}>{t.body}{t.images.length ? ` [图片 ${t.images.length}]` : ''}<PartsLine t={t} /></td>
                <td className="note-cell" title={t.reason ?? undefined}>{t.reason}</td>
                <td>
                  {(t.status === 'pending' || t.status === 'sending') && (
                    <button type="button" className="link-button danger" onClick={() => act(window.api.outbox.cancel(t.id), '已取消')}>取消</button>
                  )}
                  {(t.status === 'failed' || t.status === 'cancelled') && (
                    <button type="button" className="link-button" onClick={() => act(window.api.outbox.retry(t.id), partial(t) ? '已重新排队：只补发没发出的部分' : '已重新排队')}>{partial(t) ? '补发失败的部分' : '重新发送'}</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
