import { useEffect, useState } from 'react'
import { errorText } from '../../ui'

/** 设置：默认国家区号（导入、新增号码时，正好 10 位又没写 + 或 00 的号码补上） */
export function PhoneSettings(): React.JSX.Element {
  const [saved, setSaved] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    void window.api.creators.meta().then((m) => {
      setSaved(m.defaultCountryCode)
      setCode(m.defaultCountryCode)
    })
  }, [])
  const save = (): void => {
    setMsg(null)
    window.api.creators
      .saveCountryCode(code.trim())
      .then((v) => {
        setSaved(v)
        setMsg('已保存')
      })
      .catch((e: unknown) => setMsg(errorText(e)))
  }
  return (
    <section className="send-settings" aria-label="号码">
      <h2>号码</h2>
      <div className="toolbar wrap">
        <label className="inline">
          默认国家区号 +
          <input className="short" value={code} onChange={(e) => setCode(e.target.value)} placeholder="1" aria-label="默认国家区号" />
        </label>
        <button type="button" className="button secondary" disabled={saved === null || code.trim() === saved} onClick={save}>保存</button>
        {msg && <span className="muted" role="status">{msg}</span>}
      </div>
      <p className="muted">导入、粘贴新增的号码去掉空格、横线、括号后正好 10 位，又没写 + 或 00 时补上（默认 1 = 美国）。带 + 的号码按原样。留空表示不补。</p>
    </section>
  )
}
