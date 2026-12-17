import { useCallback, useEffect, useState } from 'react'
import type { AiRunView, SuggestionView } from '../../../../preload/api'
import { errorText, fmtTime } from '../../ui'

const OUTCOME_LABELS: Record<string, string> = {
  logged: '只记录',
  queued: '已进发件箱',
  draft: '草稿',
  sent: '已发',
  edited: '改后发',
  discarded: '已丢弃',
  void: '已作废',
  failed: '调用失败',
  applied: '只应用了建议'
}

function Meta(props: { r: AiRunView }): React.JSX.Element {
  const r = props.r
  return (
    <div className="muted">
      {r.triggerLabel}
      {r.confidence !== null ? ` · 把握 ${r.confidence}` : ''}
      {r.intentNote ? ` · 意向备注：${r.intentNote}` : ''} · {fmtTime(r.createdAt)}
    </div>
  )
}

const SUGGESTION_STATUS: Record<SuggestionView['status'], string> = {
  pending: '待确认',
  queued: '等消息发出后应用',
  applied: '已应用',
  skipped: '跳过',
  discarded: '没应用',
  void: '已作废',
  shadow: '影子，只记录'
}

/** 建议列表：草稿上每条一个勾选框（默认勾上） */
function Suggestions(props: { list: SuggestionView[]; checked: Set<string>; onToggle?: (id: string) => void }): React.JSX.Element | null {
  if (!props.list.length) return null
  return (
    <ul className="compact ai-suggestions" aria-label="AI 的建议">
      {props.list.map((x) => (
        <li key={x.id}>
          {x.status === 'pending' && props.onToggle ? (
            <label>
              <input type="checkbox" checked={props.checked.has(x.id)} onChange={() => props.onToggle?.(x.id)} /> {x.label}
            </label>
          ) : (
            <span>
              {x.label} <span className="muted">（{SUGGESTION_STATUS[x.status]}{x.note && x.status !== 'pending' ? `：${x.note}` : ''}）</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * 一条草稿：显示草稿、触发类型、意向、拦截原因和 AI 的建议（勾选框，默认勾上）。
 * 发送 / 修改后发送：文字发出后才应用勾选的建议；只应用建议，不回复；丢弃：不改任何资料。
 * 没有文字、只有建议的，显示一张「只有建议」的卡片。
 */
function DraftCard(props: { r: AiRunView; onDone: () => void }): React.JSX.Element {
  const r = props.r
  const pending = r.suggestions.filter((x) => x.status === 'pending')
  const onlySuggestions = r.draftText === null && pending.length > 0
  const [text, setText] = useState(r.draftText ?? '')
  const [editing, setEditing] = useState(!r.draftText && !onlySuggestions)
  const [checked, setChecked] = useState<Set<string>>(() => new Set(pending.map((x) => x.id)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const selected = [...checked]
  const toggle = (id: string): void =>
    setChecked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const act = (p: Promise<unknown>): void => {
    setBusy(true)
    p.then(props.onDone)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }
  return (
    <div className={r.blocked.length > 0 ? 'ai-draft attention' : 'ai-draft'}>
      <div className="ai-draft-head">
        <b>{onlySuggestions ? 'AI 建议（不回复）' : 'AI 草稿'}</b>
        <Meta r={r} />
      </div>
      {r.blocked.length > 0 && <div className="warn">需要你处理：{r.needsHumanReason || r.blocked.join('；')}</div>}
      {!onlySuggestions && (editing ? <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} aria-label="草稿内容" /> : <div className="bubble-text">{r.draftText}</div>)}
      {pending.length > 0 && <div className="muted">勾选的建议在消息真的发出后才写入资料；不勾选的不改：</div>}
      <Suggestions list={r.suggestions} checked={checked} onToggle={toggle} />
      {r.actions.length > 0 && <div className="muted">记录：{r.actions.join('；')}</div>}
      <div className="toolbar">
        {!onlySuggestions && !editing && (
          <button type="button" className="button" disabled={busy} onClick={() => window.confirm('把这条草稿原样发出（走发件箱）？') && act(window.api.ai.sendDraft(r.id, r.draftText ?? '', selected))}>
            发送
          </button>
        )}
        {!onlySuggestions &&
          (editing ? (
            <button type="button" className="button" disabled={busy || !text.trim()} onClick={() => act(window.api.ai.sendDraft(r.id, text, selected))}>
              发送修改后的内容
            </button>
          ) : (
            <button type="button" className="button secondary" disabled={busy} onClick={() => setEditing(true)}>修改后发送</button>
          ))}
        {pending.length > 0 && (
          <button type="button" className={onlySuggestions ? 'button' : 'button secondary'} disabled={busy || selected.length === 0} onClick={() => act(window.api.ai.applyDraft(r.id, selected))}>
            只应用建议，不回复
          </button>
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
      {runs
        .filter((r) => r.suggestions.some((x) => x.status === 'queued'))
        .map((r) => (
          <div key={r.id} className="muted">
            {r.outcome === 'queued' ? 'AI 已自动排队' : '已点发送'}，等消息发出后应用：{r.suggestions.filter((x) => x.status === 'queued').map((x) => x.label).join('；')}
          </div>
        ))}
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
              {r.intentNote ? ` · ${r.intentNote}` : ''} {r.finalText ?? r.draftText ? <span className="muted" title={r.finalText ?? r.draftText ?? ''}>「{(r.finalText ?? r.draftText ?? '').slice(0, 40)}」</span> : null}
              {r.adapter ? <span className="muted"> · {r.adapter}{r.model ? ` / ${r.model}` : ''}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
