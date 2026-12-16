import { useEffect, useState } from 'react'
import type { LinkEntryView } from '../../../../preload/api'
import { errorText } from '../../ui'

/** 链接白名单：AI 回复里只能出现以这些地址开头的链接（填表链接、品牌链接等），其他链接一律拦下变草稿。 */
export function LinksPanel(): React.JSX.Element {
  const [list, setList] = useState<LinkEntryView[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  useEffect(() => {
    void window.api.links.get().then(setList)
  }, [])

  const update = (i: number, patch: Partial<LinkEntryView>): void => {
    setList((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)))
    setDirty(true)
  }
  const save = (): void => {
    window.api.links
      .save(list.filter((x) => x.url.trim()).map((x) => ({ label: x.label.trim(), url: x.url.trim() })))
      .then((saved) => {
        setList(saved)
        setDirty(false)
        setMessage('已保存')
      })
      .catch((e: unknown) => setMessage(errorText(e)))
  }

  return (
    <div className="panel">
      <p className="muted">
        AI 回复里只能用这里的链接（按开头匹配，如 https://forms.example.com/ 覆盖这个地址下的所有页面）。不在名单里的链接一律拦下，变成草稿等你审核。
      </p>
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr><th>说明</th><th>地址（http:// 或 https:// 开头）</th><th /></tr>
          </thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={3} className="muted empty">还没有链接：AI 回复里出现任何链接都会被拦下。</td></tr>}
            {list.map((x, i) => (
              <tr key={i}>
                <td><input value={x.label} onChange={(e) => update(i, { label: e.target.value })} aria-label="说明" placeholder="如：报名表" /></td>
                <td><input className="wide" value={x.url} onChange={(e) => update(i, { url: e.target.value })} aria-label="地址" placeholder="https://" /></td>
                <td>
                  <button type="button" className="link-button danger" onClick={() => (setList((l) => l.filter((_, j) => j !== i)), setDirty(true))}>删除</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="toolbar">
        <button type="button" className="button secondary" onClick={() => (setList((l) => [...l, { label: '', url: '' }]), setDirty(true))}>添加链接</button>
        <button type="button" className="button" disabled={!dirty} onClick={save}>保存</button>
        {message && <span className="muted" role="status">{message}</span>}
      </div>
    </div>
  )
}
