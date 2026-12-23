/**
 * 填一段文字再执行（打回原因、改阶段的原因、骗子原因等）。
 * Electron 不支持 window.prompt（点了没有任何反应），所以用应用内的对话框。
 * 返回填的文字；点取消返回 null。
 * 只能用在普通页面：WhatsApp 页左边是原生窗口，会盖住对话框，助手栏里用栏内的输入框。
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Modal } from './ui'

function AskDialog(props: { message: string; required: boolean; done: (v: string | null) => void }): React.JSX.Element {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const submit = (): void => {
    if (props.required && !text.trim()) return setError('需要填写内容')
    props.done(text.trim())
  }
  return (
    <Modal title="填写说明" onClose={() => props.done(null)}>
      <form
        className="ask-text"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <label className="field">
          <span>{props.message}</span>
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar">
          <button type="submit" className="button">确定</button>
          <button type="button" className="button secondary" onClick={() => props.done(null)}>取消</button>
        </div>
      </form>
    </Modal>
  )
}

export function askText(message: string, required = true): Promise<string | null> {
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const done = (v: string | null): void => {
      root.unmount()
      host.remove()
      resolve(v)
    }
    root.render(<AskDialog message={message} required={required} done={done} />)
  })
}
