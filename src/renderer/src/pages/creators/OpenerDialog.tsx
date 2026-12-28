import { useEffect, useState } from 'react'
import type { CreatorView, OpenerResultView, SendModeName } from '../../../../preload/api'
import { errorText, Modal } from '../../ui'
import { phoneText } from './flow-ui'

/**
 * 发送开场白：为每个勾选的达人加一条开场白任务（重复点不会重复加）。
 * 人工确认：轮到时在助手栏和发件箱显示内容和图片，我点「确认发送」后由软件发出；全自动：按安全阀的节奏自动发。
 * 「未注册 WhatsApp」的默认排除（unregistered，不在 ids 里），写明跳过了几个，可以点开看。
 */
export function OpenerDialog(props: { ids: number[]; unregistered: CreatorView[]; onClose: () => void }): React.JSX.Element {
  const [mode, setMode] = useState<SendModeName>('manual')
  const [riskOk, setRiskOk] = useState(false)
  const [result, setResult] = useState<OpenerResultView | null>(null)
  const [error, setError] = useState<string | null>(null)

  // 默认选中「设置」页里的发送模式默认值
  useEffect(() => {
    void window.api.safety.get().then((v) => setMode(v.outbox.defaultMode))
  }, [])

  const send = (): void => {
    window.api.creators
      .sendOpeners(props.ids, mode)
      .then(setResult)
      .catch((e: unknown) => setError(errorText(e)))
  }

  return (
    <Modal title={`发送开场白（${props.ids.length} 个达人）`} onClose={props.onClose}>
      {props.unregistered.length > 0 && (
        <details>
          <summary>已跳过 {props.unregistered.length} 个未注册号码</summary>
          <ul className="compact">
            {props.unregistered.map((c) => (
              <li key={c.id}>{c.name?.trim() || `达人 #${c.id}`}　{phoneText(c.phone)}</li>
            ))}
          </ul>
          <p className="muted">号码后来注册了的，在达人页勾选后点「重新检查」，改回来后就能建联。</p>
        </details>
      )}
      {!result && (
        <div className="stack">
          <fieldset className="field">
            <legend>发送方式</legend>
            <label className="check">
              <input type="radio" name="mode" checked={mode === 'manual'} onChange={() => setMode('manual')} />
              人工确认：轮到时显示内容和图片，我点「确认发送」后由软件发出
            </label>
            <label className="check">
              <input type="radio" name="mode" checked={mode === 'auto'} onChange={() => setMode('auto')} />
              全自动：按安全阀的间隔、每日上限和时间段自动发送
            </label>
          </fieldset>
          {mode === 'auto' && (
            <label className="check warn">
              <input type="checkbox" checked={riskOk} onChange={(e) => setRiskOk(e.target.checked)} />
              我了解全自动发送有被 WhatsApp 封号的风险
            </label>
          )}
          <p className="muted">跳过：黑名单、来自历史数据、已经联系过的达人，以及没有适用开场白话术的达人。发之前还会实时检查对方有没有发过消息。</p>
          <div className="toolbar">
            <button type="button" className="button" disabled={props.ids.length === 0 || (mode === 'auto' && !riskOk)} onClick={send}>加入发件箱</button>
          </div>
        </div>
      )}
      {result && (
        <div className="stack" role="status">
          <p>
            已加入发件箱 {result.added} 条{result.existing > 0 ? `，${result.existing} 个已经在发件箱里` : ''}
            {result.skipped.length > 0 ? `，跳过 ${result.skipped.length} 个` : ''}。到「发件箱」页查看进度。
          </p>
          {result.skipped.length > 0 && (
            <ul className="compact">
              {result.skipped.slice(0, 50).map((s) => (
                <li key={s.creatorId}>+{s.phone}：{s.reason}</li>
              ))}
            </ul>
          )}
          <div className="toolbar">
            <button type="button" className="button" onClick={props.onClose}>关闭</button>
          </div>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </Modal>
  )
}
