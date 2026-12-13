import { useState } from 'react'
import type { CreatorView } from '../../../../preload/api'
import { errorText } from '../../ui'

/** 资料清单里我手动填的两项：亚马逊主页、TK 账号（程序不从消息里识别） */
export function ChecklistForm(props: { creator: CreatorView; onSaved: () => void }): React.JSX.Element {
  const c = props.creator
  const [amazonUrl, setAmazonUrl] = useState(c.amazonUrl ?? '')
  const [tkAccount, setTkAccount] = useState(c.tkAccount ?? '')
  const [error, setError] = useState<string | null>(null)
  const dirty = amazonUrl.trim() !== (c.amazonUrl ?? '') || tkAccount.trim() !== (c.tkAccount ?? '')
  const save = (): void => {
    setError(null)
    window.api.creators
      .update([c.id], { amazonUrl: amazonUrl.trim() || null, tkAccount: tkAccount.trim() || null })
      .then(props.onSaved)
      .catch((e: unknown) => setError(errorText(e)))
  }
  return (
    <div className="stack">
      <label className="field">
        <span>亚马逊主页</span>
        <input value={amazonUrl} onChange={(e) => setAmazonUrl(e.target.value)} placeholder="https://www.amazon.com/shop/…" />
      </label>
      <label className="field">
        <span>TK 账号</span>
        <input value={tkAccount} onChange={(e) => setTkAccount(e.target.value)} placeholder="@用户名" />
      </label>
      <div className="toolbar">
        <button type="button" className="button secondary" disabled={!dirty} onClick={save}>保存资料</button>
        {error && <span className="error" role="alert">{error}</span>}
      </div>
    </div>
  )
}
