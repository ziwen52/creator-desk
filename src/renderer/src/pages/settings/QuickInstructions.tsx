/** 设置页：「让 AI 写」的常用指令（助手栏里一键选用），可以改、删、加，一行一条。 */
import { useEffect, useState } from 'react'
import { errorText } from '../../ui'

export function QuickInstructions(): React.JSX.Element {
  const [text, setText] = useState('')
  const [msg, setMsg] = useState<{ error: boolean; text: string } | null>(null)
  useEffect(() => void window.api.ai.quickInstructions().then((l) => setText(l.join('\n'))), [])
  const save = (): void => {
    const list = text.split('\n').map((x) => x.trim()).filter(Boolean)
    window.api.ai
      .saveQuickInstructions(list)
      .then((l) => {
        setText(l.join('\n'))
        setMsg({ error: false, text: `已保存 ${l.length} 条` })
      })
      .catch((e: unknown) => setMsg({ error: true, text: errorText(e) }))
  }
  return (
    <section className="send-settings" aria-label="常用指令">
      <h2>常用指令（让 AI 写）</h2>
      <p className="muted">WhatsApp 页助手栏「让 AI 写」里一键选用。一行一条，最多 30 条、每条 200 字以内；删掉一行就是删除。</p>
      <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} aria-label="常用指令，一行一条" style={{ width: '100%' }} />
      <div className="toolbar">
        <button type="button" className="button" onClick={save}>保存常用指令</button>
        {msg && <span className={msg.error ? 'error' : 'muted'} role="status">{msg.text}</span>}
      </div>
    </section>
  )
}
