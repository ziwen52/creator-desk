/**
 * 助手栏的一键提示（0.7.0）：对方发来视频 / 链接时的按钮。软件不判断内容，只按消息类型提示，由我决定。
 * 「收到视频 → 设为验证视频？」「收到链接 → 填为亚马逊主页 / TK 账号？」（链接预填好，可以改）；忽略后同一条不再提示。
 */
import { useState } from 'react'
import type { FlowAlertView } from '../../../../preload/api'
import { errorText } from '../../ui'

/** 一条一键提示（助手栏和待办详情共用） */
export function Hint(props: { a: FlowAlertView; onDone: () => void }): React.JSX.Element {
  const { a } = props
  const isVideo = a.key.startsWith('hint:video:')
  const [value, setValue] = useState(a.body)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = (p: Promise<unknown>): void => {
    setBusy(true)
    setError(null)
    p.then(props.onDone)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }
  const use = (u: 'video' | 'amazonUrl' | 'tkAccount'): void => act(window.api.flow.action({ kind: 'useHint', alertId: a.id, use: u, value: u === 'video' ? null : value }))
  const ignore = (): void => act(window.api.flow.action({ kind: 'dismissAlert', alertId: a.id }))
  return (
    <div className="as-hintcard">
      <div className="as-small">{isVideo ? '收到视频 → 设为验证视频？' : '收到链接 → 填为亚马逊主页 / TK 账号？'}</div>
      {!isVideo && <input className="as-input" value={value} onChange={(e) => setValue(e.target.value)} aria-label="收到的链接" />}
      <div className="as-actions">
        {isVideo ? (
          <button type="button" className="as-btn primary" disabled={busy} onClick={() => use('video')}>设为验证视频</button>
        ) : (
          <>
            <button type="button" className="as-btn primary" disabled={busy || !value.trim()} onClick={() => use('amazonUrl')}>亚马逊主页</button>
            <button type="button" className="as-btn primary" disabled={busy || !value.trim()} onClick={() => use('tkAccount')}>TK 账号</button>
          </>
        )}
        <button type="button" className="as-btn" disabled={busy} onClick={ignore}>忽略</button>
      </div>
      {error && <div className="error as-small" role="alert">{error}</div>}
    </div>
  )
}

export function AssistantHints(props: { hints: FlowAlertView[]; onDone: () => void }): React.JSX.Element | null {
  if (props.hints.length === 0) return null
  return (
    <section className="as-block" aria-label="一键提示">
      {props.hints.slice(0, 3).map((a) => <Hint key={a.id} a={a} onDone={props.onDone} />)}
      {props.hints.length > 3 && <div className="muted as-small">还有 {props.hints.length - 3} 条较早的提示（在「待办」页）</div>}
    </section>
  )
}
