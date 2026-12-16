import { useEffect, useState } from 'react'
import type { UpdateStateView } from '../../../../preload/api'
import { errorText } from '../../ui'

const PHASE: Record<UpdateStateView['phase'], string> = {
  idle: '已是最新版本',
  checking: '正在检查…',
  downloading: '正在后台下载新版本…',
  ready: '新版本已下载，等你点「重启安装」',
  waiting_send: '正在发送消息，发完这条就重启安装',
  error: '检查更新失败',
  disabled: '自动检查已关闭'
}

/** 设置页「更新」：开关自动检查、立即检查、重启安装 */
export function UpdatePanel(): React.JSX.Element {
  const [s, setS] = useState<UpdateStateView | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    void window.api.update.state().then(setS)
    return window.api.onUpdateState(setS)
  }, [])
  const run = (p: Promise<UpdateStateView | void>): void => {
    setError(null)
    p.then((v) => v && setS(v)).catch((e: unknown) => setError(errorText(e)))
  }
  if (!s) return <section className="send-settings" aria-label="更新"><h2>更新</h2><p className="muted">加载中…</p></section>
  return (
    <section className="send-settings" aria-label="更新">
      <h2>更新</h2>
      <p className="muted">从公开的 GitHub Releases 检查新版本（不需要任何令牌）。启动后和每 6 小时检查一次，有新版本在后台下载，下载完由你点「重启安装」；正在发送消息时会等这条发完再重启。</p>
      <label className="chip">
        <input type="checkbox" checked={s.enabled} onChange={(e) => run(window.api.update.setEnabled(e.target.checked))} />
        自动检查更新
      </label>
      {!s.packaged ? (
        <p className="muted">开发模式不检查更新。</p>
      ) : (
        <>
          <p role="status">
            {s.enabled || s.phase === 'ready' || s.phase === 'waiting_send' ? PHASE[s.phase] : PHASE.disabled}
            {s.version ? `（${s.version}）` : ''}
            {s.error ? `：${s.error}` : ''}
          </p>
          <div className="toolbar">
            <button type="button" className="button secondary" onClick={() => run(window.api.update.check())}>立即检查</button>
            {s.phase === 'ready' && <button type="button" className="button" onClick={() => run(window.api.update.install())}>重启安装</button>}
          </div>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}

/** 应用顶部的提示条：新版本下载好了 */
export function UpdateBanner(): React.JSX.Element | null {
  const [s, setS] = useState<UpdateStateView | null>(null)
  useEffect(() => {
    void window.api.update.state().then(setS)
    return window.api.onUpdateState(setS)
  }, [])
  if (!s || (s.phase !== 'ready' && s.phase !== 'waiting_send')) return null
  return (
    <div className="banner" role="status">
      新版本 {s.version} 已下载。
      {s.phase === 'ready' ? (
        <button type="button" className="button small" onClick={() => void window.api.update.install()}>重启安装</button>
      ) : (
        <span>正在发送消息，发完这条就重启安装…</span>
      )}
    </div>
  )
}
