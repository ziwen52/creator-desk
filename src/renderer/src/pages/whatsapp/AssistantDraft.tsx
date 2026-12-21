/**
 * 助手栏的 AI 草稿：可编辑的文字、要发的产品图缩略图、建议（默认收成一行，点开才有勾选框）。
 * 按钮只放「发送」「丢弃」；「只应用建议」「重新生成」在「⋯」里。行为和以前对话页的草稿卡片一致：
 * 发送 = 文字走发件箱，勾选的建议等文字真的发出后才应用；只应用建议 = 勾选的立即应用、不回复；丢弃 = 不改任何资料。
 * 没有草稿时写一行原因（影子档 / 人工参与 / 阶段不归 AI / 等待合并 / 调用失败……）；影子档显示「AI 会怎么写」，
 * 它的建议显示成一键按钮（不自动应用）。草稿 / 影子内容早于对方最新动作的，标「已过时」，显示「正在生成…」或「重新生成」。
 */
import { useCallback, useEffect, useState } from 'react'
import type { AiBarStateView, AiRunView, SuggestionView, TemplateView } from '../../../../preload/api'
import { errorText, Thumb } from '../../ui'

function ProductThumb(props: { id: number }): React.JSX.Element | null {
  const [t, setT] = useState<TemplateView | null>(null)
  useEffect(() => {
    void window.api.templates.list().then((all) => setT(all.find((x) => x.id === props.id) ?? null))
  }, [props.id])
  if (!t) return null
  return (
    <div className="as-thumbs" title={`一起发：${t.name}`}>
      {t.images.slice(0, 4).map((n) => <Thumb key={n} name={n} />)}
      <span className="muted">{t.name}</span>
    </div>
  )
}

/** 草稿 / 影子内容是不是针对最新一条消息生成的；过时了显示正在生成或「重新生成」 */
function Stale(props: { r: AiRunView; bar: AiBarStateView | null; onDone: () => void }): React.JSX.Element | null {
  const { bar } = props
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!bar?.latestInAt || props.r.createdAt >= bar.latestInAt) return null
  const working = bar.pending !== null
  const refresh = (): void => {
    setBusy(true)
    setError(null)
    window.api.ai
      .refresh(props.r.creatorId)
      .then(props.onDone)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }
  return (
    <div className="as-stale" role="status">
      已过时：对方之后又有新动作。{working ? (bar.reason ?? '正在生成…') : <button type="button" className="as-link" disabled={busy} onClick={refresh}>重新生成</button>}
      {error && <span className="error"> {error}</span>}
    </div>
  )
}

function ShadowSuggestions(props: { r: AiRunView; onDone: () => void }): React.JSX.Element | null {
  const list = props.r.suggestions.filter((x: SuggestionView) => x.status === 'shadow')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (list.length === 0) return null
  const decide = (id: string, apply: boolean): void => {
    setBusy(true)
    setError(null)
    window.api.ai
      .decideShadow(props.r.id, id, apply)
      .then(props.onDone)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }
  return (
    <div className="as-sugg">
      <div className="muted as-small">AI 的建议（不会自动应用，点了才写入资料）</div>
      {list.map((x) => (
        <div key={x.id} className="as-actions">
          <button type="button" className="as-btn" disabled={busy} onClick={() => decide(x.id, true)}>{x.label}</button>
          <button type="button" className="as-link" disabled={busy} onClick={() => decide(x.id, false)}>忽略</button>
        </div>
      ))}
      {error && <div className="error as-small" role="alert">{error}</div>}
    </div>
  )
}

function Draft(props: { r: AiRunView; bar: AiBarStateView | null; onDone: () => void }): React.JSX.Element {
  const r = props.r
  const pending = r.suggestions.filter((x) => x.status === 'pending')
  const onlySuggestions = r.draftText === null && pending.length > 0
  const [text, setText] = useState(r.draftText ?? '')
  const [checked, setChecked] = useState<Set<string>>(() => new Set(pending.map((x) => x.id)))
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const selected = [...checked]
  const act = (label: string, p: () => Promise<unknown>): void => {
    setBusy(label)
    setMenu(false)
    setError(null)
    p()
      .then(props.onDone)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(null))
  }
  const send = (): void => {
    const edited = text.trim() !== (r.draftText ?? '').trim()
    if (!edited && !window.confirm('把这条草稿原样发出（走发件箱）？')) return
    act('发送中…', () => window.api.ai.sendDraft(r.id, text, selected))
  }
  const toggle = (id: string): void =>
    setChecked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <div className="as-draft">
      <div className="as-head">
        <span>{onlySuggestions ? 'AI 建议（不回复）' : 'AI 草稿'}</span>
        <span className="muted">{r.triggerLabel}</span>
      </div>
      <Stale r={r} bar={props.bar} onDone={props.onDone} />
      {r.instruction && <div className="muted as-small">指令：{r.instruction}</div>}
      {r.blocked.length > 0 && <div className="as-note">没有自动发：{r.needsHumanReason || r.blocked.join('；')}</div>}
      {!onlySuggestions && <textarea className="as-text" rows={5} value={text} onChange={(e) => setText(e.target.value)} aria-label="草稿内容" />}
      {r.productImageId !== null && <ProductThumb id={r.productImageId} />}
      {pending.length > 0 && (
        <div className="as-sugg">
          <button type="button" className="as-link" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? '收起建议' : `${pending.length} 条建议`}（勾选的在消息发出后才写入资料）
          </button>
          {open && (
            <ul>
              {pending.map((x) => (
                <li key={x.id}>
                  <label>
                    <input type="checkbox" checked={checked.has(x.id)} onChange={() => toggle(x.id)} /> {x.label}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="as-actions">
        {!onlySuggestions && (
          <button type="button" className="as-btn primary" disabled={busy !== null || !text.trim()} onClick={send}>
            {busy ?? '发送'}
          </button>
        )}
        {onlySuggestions && (
          <button type="button" className="as-btn primary" disabled={busy !== null || selected.length === 0} onClick={() => act('应用中…', () => window.api.ai.applyDraft(r.id, selected))}>
            应用建议
          </button>
        )}
        <button type="button" className="as-btn" disabled={busy !== null} onClick={() => act('丢弃中…', () => window.api.ai.discardDraft(r.id))}>
          丢弃
        </button>
        <span className="as-menu">
          <button type="button" className="as-btn" aria-label="更多操作" aria-expanded={menu} disabled={busy !== null} onClick={() => setMenu((v) => !v)}>⋯</button>
          {menu && (
            <span className="as-menu-list" role="menu">
              {pending.length > 0 && !onlySuggestions && (
                <button type="button" role="menuitem" disabled={selected.length === 0} onClick={() => act('应用中…', () => window.api.ai.applyDraft(r.id, selected))}>
                  只应用建议，不回复
                </button>
              )}
              <button type="button" role="menuitem" onClick={() => act('AI 正在重写…', () => window.api.ai.regenerate(r.id))}>
                重新生成
              </button>
            </span>
          )}
        </span>
      </div>
      {error && <div className="error as-small" role="alert">{error}</div>}
    </div>
  )
}

export function AssistantDraft(props: { creatorId: number }): React.JSX.Element {
  const [drafts, setDrafts] = useState<AiRunView[]>([])
  const [runs, setRuns] = useState<AiRunView[]>([])
  const [bar, setBar] = useState<AiBarStateView | null>(null)
  const reload = useCallback(() => {
    void window.api.ai.drafts(props.creatorId).then(setDrafts)
    void window.api.ai.runs(props.creatorId).then(setRuns)
    void window.api.ai.barState(props.creatorId).then(setBar).catch(() => setBar(null))
  }, [props.creatorId])
  useEffect(() => {
    reload()
    const offs = [window.api.flow.onChanged(reload), window.api.messages.onChanged(reload), window.api.outbox.onChanged(reload)]
    return () => offs.forEach((off) => off())
  }, [reload])
  // 合并等待 / 生成中：每 3 秒刷新一次（倒计时、结果出来）
  const waiting = bar?.pending !== null && bar?.pending !== undefined
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(reload, 3000)
    return () => clearInterval(t)
  }, [waiting, reload])

  const latest = drafts.at(-1)
  if (latest) {
    return (
      <section className="as-block" aria-label="AI 草稿">
        <Draft key={latest.id} r={latest} bar={bar} onDone={reload} />
        {drafts.length > 1 && <div className="muted as-small">还有 {drafts.length - 1} 条较早的草稿</div>}
      </section>
    )
  }
  const queued = runs.find((r) => r.suggestions.some((x) => x.status === 'queued'))
  const shadow = runs.find((r) => r.tier === 'shadow' && r.status === 'done' && r.trigger !== 'vision')
  return (
    <section className="as-block" aria-label="AI 草稿">
      {queued && <div className="muted as-small">已进发件箱，等发出后应用：{queued.suggestions.filter((x) => x.status === 'queued').map((x) => x.label).join('；')}</div>}
      {shadow ? (
        <div className="as-shadow">
          <div className="as-head">
            <span>AI 会怎么写</span>
            <span className="muted">影子，没有发送</span>
          </div>
          <Stale r={shadow} bar={bar} onDone={reload} />
          <div className="as-readonly">{shadow.draftText ?? (shadow.error ? `调用失败：${shadow.error}` : '（AI 认为不需要回复）')}</div>
          <ShadowSuggestions r={shadow} onDone={reload} />
        </div>
      ) : null}
      <div className="muted as-small">没有草稿：{bar?.reason ?? '…'}</div>
    </section>
  )
}
