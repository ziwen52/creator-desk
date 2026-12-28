import { useState } from 'react'
import { errorText } from '../../ui'

/** 「重新检查」：查这些号码现在有没有注册 WhatsApp；已注册的自动改回来，仍未注册的保持不变。单个和批量共用；批量时检查完这些人可能就不在列表里了，结果交给页面显示（onMessage）。 */
export function RecheckButton(props: { ids: number[]; label?: string; onMessage?: (m: string) => void }): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [message, setOwn] = useState<string | null>(null)
  const setMessage = props.onMessage ?? setOwn
  const run = (): void => {
    setBusy(true)
    setMessage(props.ids.length > 1 ? `正在检查 ${props.ids.length} 个号码，每个约 2 秒…` : '正在检查…')
    window.api.flow
      .recheckRegistration(props.ids, false)
      .then((r) => setMessage([`已注册 ${r.registered} 个（已改回，可以重新建联）`, `仍未注册 ${r.unregistered} 个`, r.failed > 0 && `没查成 ${r.failed} 个`].filter(Boolean).join('，')))
      .catch((e: unknown) => setMessage(errorText(e)))
      .finally(() => setBusy(false))
  }
  return (
    <>
      <button type="button" className="button secondary" disabled={busy || props.ids.length === 0} onClick={run}>{busy ? '检查中…' : (props.label ?? '重新检查')}</button>
      {message && <span className="muted" role="status">{message}</span>}
    </>
  )
}
