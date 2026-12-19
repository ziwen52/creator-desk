/**
 * 让 AI 写：一个单行输入框，点开或输入时才展开常用指令和「生成后直接发送」。
 * 结果一律先变草稿（显示在上面的草稿块）；勾了直接发送且没被拦才进发件箱。明确拒绝的达人要先确认一次。
 */
import { useEffect, useState } from 'react'
import { errorText } from '../../ui'

export function AskAi(props: { creatorId: number; disabledReason: string | null; onDone: () => void }): React.JSX.Element {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [sendNow, setSendNow] = useState(false)
  const [quick, setQuick] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ error: boolean; text: string } | null>(null)

  useEffect(() => {
    if (open) void window.api.ai.quickInstructions().then(setQuick)
  }, [open])
  // 换了达人：清空（「直接发送」只对这一次有效）
  useEffect(() => {
    setText('')
    setSendNow(false)
    setOpen(false)
    setMsg(null)
  }, [props.creatorId])

  const generate = async (confirmedEnd = false): Promise<void> => {
    const instruction = text.trim()
    if (!instruction) return
    setBusy(true)
    setMsg(null)
    try {
      const r = await window.api.ai.instruct({ creatorId: props.creatorId, instruction, sendNow, confirmedEnd })
      if (r.kind === 'needConfirm') {
        setBusy(false)
        if (window.confirm(r.message)) await generate(true)
        return
      }
      setMsg({ error: false, text: r.kind === 'queued' ? '已进发件箱' : r.reasons.length && sendNow ? `没有直接发：${r.reasons.join('；')}` : '草稿已生成' })
      setText('')
      setSendNow(false)
      setOpen(false)
      props.onDone()
    } catch (e) {
      setMsg({ error: true, text: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  const saveQuick = (): void => {
    const t = text.trim()
    if (!t || quick.includes(t)) return
    void window.api.ai.saveQuickInstructions([...quick, t]).then(setQuick)
  }

  if (props.disabledReason) return <section className="as-block muted as-small" aria-label="让 AI 写">让 AI 写：{props.disabledReason}</section>
  return (
    <section className="as-block" aria-label="让 AI 写">
      <form
        className="as-ask"
        onSubmit={(e) => {
          e.preventDefault()
          void generate()
        }}
      >
        <input
          value={text}
          placeholder="让 AI 写…（例如：问问视频什么时候能发）"
          aria-label="给 AI 的指令"
          maxLength={1000}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setText(e.target.value)
            setOpen(true)
          }}
          disabled={busy}
        />
        <button type="submit" className="as-btn" disabled={busy || !text.trim()}>{busy ? '写作中…' : '生成'}</button>
      </form>
      {open && !busy && (
        <div className="as-ask-more">
          {quick.length > 0 && (
            <div className="as-chips" aria-label="常用指令">
              {quick.map((q) => (
                <button key={q} type="button" className="as-chip" onClick={() => setText(q)}>{q}</button>
              ))}
            </div>
          )}
          <div className="as-row">
            <label className="as-small">
              <input type="checkbox" checked={sendNow} onChange={(e) => setSendNow(e.target.checked)} /> 生成后直接发送
            </label>
            {text.trim() && !quick.includes(text.trim()) && (
              <button type="button" className="as-link" onClick={saveQuick}>存为常用</button>
            )}
            <button type="button" className="as-link" onClick={() => setOpen(false)}>收起</button>
          </div>
        </div>
      )}
      {msg && <div className={msg.error ? 'error as-small' : 'muted as-small'} role="status">{msg.text}</div>}
    </section>
  )
}
