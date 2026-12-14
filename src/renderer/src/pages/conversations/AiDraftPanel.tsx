import { useCallback, useEffect, useState } from 'react'
import type { AiRunView } from '../../../../preload/api'
import { errorText, fmtTime } from '../../ui'

const OUTCOME_LABELS: Record<string, string> = {
  logged: '只记录',
  queued: '已进发件箱',
  draft: '草稿',
  sent: '已发',
  edited: '改后发',
  discarded: '已丢弃',
  void: '已作废',
  failed: '调用失败'
}

function Meta(props: { r: AiRunView }): React.JSX.Element {
  const r = props.r
  return (
    <div className="muted">
      {r.triggerLabel}
      {r.intent ? ` · 意向 ${r.intent}` : ''}
      {r.confidence !== null ? ` · 把握 ${r.confidence}` : ''}
      {r.intentReason ? ` · ${r.intentReason}` : ''} · {fmtTime(r.createdAt)}
    </div>
  )
}

/** 一条草稿：显示草稿、触发类型、意向、理由、拦截原因；发送 / 修改后发送 / 丢弃。 */
function DraftCard(props: { r: AiRunView; onDone: () => void }): React.JSX.Element {
  const r = props.r
  const [text, setText] = useState(r.draftText ?? '')
  const [editing, setEditing] = useState(!r.draftText)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = (p: Promise<unknown>): void => {
    setBusy(true)
    p.then(props.onDone)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }
  return (
    <div className="ai-draft">
      <div className="ai-draft-head">
        <b>AI 草稿</b>
        <Meta r={r} />
      </div>
      {r.blocked.length > 0 && <div className="warn">拦下原因：{r.blocked.join('；')}</div>}
      {editing ? <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} aria-label="草稿内容" /> : <div className="bubble-text">{r.draftText}</div>}
      {r.actions.length > 0 && <div className="muted">程序已处理：{r.actions.join('；')}</div>}
      <div className="toolbar">
        {!editing && (
          <button type="button" className="button" disabled={busy} onClick={() => window.confirm('把这条草稿原样发出（走发件箱）？') && act(window.api.ai.sendDraft(r.id, r.draftText ?? ''))}>
            发送
          </button>
        )}
        {editing ? (
          <button type="button" className="button" disabled={busy || !text.trim()} onClick={() => act(window.api.ai.sendDraft(r.id, text))}>
            发送修改后的内容
          </button>
        ) : (
          <button type="button" className="button secondary" disabled={busy} onClick={() => setEditing(true)}>修改后发送</button>
        )}
        <button type="button" className="button secondary" disabled={busy} onClick={() => act(window.api.ai.discardDraft(r.id))}>丢弃</button>
        {error && <span className="error" role="alert">{error}</span>}
      </div>
    </div>
  )
}

/** 对话页输入区上方：这位达人的 AI 草稿；影子档时显示「AI 会怎么写」。 */
export function AiDraftPanel(props: { creatorId: number }): React.JSX.Element | null {
  const [drafts, setDrafts] = useState<AiRunView[]>([])
  const [runs, setRuns] = useState<AiRunView[]>([])
  const [showLog, setShowLog] = useState(false)
  const reload = useCallback(() => {
    void window.api.ai.drafts(props.creatorId).then(setDrafts)
    void window.api.ai.runs(props.creatorId).then(setRuns)
  }, [props.creatorId])
  useEffect(() => {
    reload()
    const offs = [window.api.flow.onChanged(reload), window.api.messages.onChanged(reload), window.api.outbox.onChanged(reload)]
    return () => offs.forEach((off) => off())
  }, [reload])

  const shadow = runs.find((r) => r.tier === 'shadow' && r.status === 'done')
  if (!drafts.length && !runs.length) return null
  return (
    <div className="ai-panel">
      {drafts.map((r) => <DraftCard key={r.id} r={r} onDone={reload} />)}
      {!drafts.length && shadow && (
        <div className="ai-draft shadow">
          <div className="ai-draft-head">
            <b>AI 会怎么写（影子，没有发送）</b>
            <Meta r={shadow} />
          </div>
          <div className="bubble-text">{shadow.draftText ?? (shadow.error ? `调用失败：${shadow.error}` : '（AI 认为不需要回复）')}</div>
          {shadow.blocked.length > 0 && <div className="warn">会被拦下：{shadow.blocked.join('；')}</div>}
          {shadow.actions.length > 0 && <div className="muted">{shadow.actions.join('；')}</div>}
        </div>
      )}
      <button type="button" className="link-button" onClick={() => setShowLog((v) => !v)}>{showLog ? '收起 AI 记录' : `AI 记录（${runs.length}）`}</button>
      {showLog && (
        <ul className="compact">
          {runs.map((r) => (
            <li key={r.id}>
              <span className="muted">{fmtTime(r.createdAt)}</span> {r.triggerLabel} · {r.status === 'skipped' ? `没调用：${r.error ?? ''}` : r.status === 'superseded' ? '作废重来' : (OUTCOME_LABELS[r.outcome ?? ''] ?? r.outcome ?? '调用中')}
              {r.intent ? ` · ${r.intent}` : ''} {r.finalText ?? r.draftText ? <span className="muted" title={r.finalText ?? r.draftText ?? ''}>「{(r.finalText ?? r.draftText ?? '').slice(0, 40)}」</span> : null}
              {r.adapter ? <span className="muted"> · {r.adapter}{r.model ? ` / ${r.model}` : ''}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
