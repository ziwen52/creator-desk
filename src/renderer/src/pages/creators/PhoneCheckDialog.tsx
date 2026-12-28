import { useEffect, useState } from 'react'
import type { PhoneFixResult, PhoneIssue } from '../../../../core/flow/model'
import { errorText, Modal } from '../../ui'
import { phoneText } from './flow-ui'

/**
 * 「检查号码格式」：列出疑似缺国家区号的号码（+ 后面 10 位、补上默认区号后有效），勾选后一键修正；
 * 和已有号码重复时合并（不丢消息）。修正后因「号码未注册」失败的开场白可以批量重新排队。
 */
export function PhoneCheckDialog(props: { onClose: () => void; onDone: (msg: string) => void }): React.JSX.Element {
  const [issues, setIssues] = useState<PhoneIssue[] | null>(null)
  const [checked, setChecked] = useState<Set<number>>(new Set())
  const [result, setResult] = useState<PhoneFixResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    window.api.flow
      .phoneIssues()
      .then((list) => {
        setIssues(list)
        // 当国际号码也有效的不默认勾选，由我判断
        setChecked(new Set(list.filter((i) => !i.ambiguous).map((i) => i.creatorId)))
      })
      .catch((e: unknown) => setError(errorText(e)))
  }, [])

  const fix = (): void => {
    setBusy(true)
    setError(null)
    window.api.flow
      .fixPhones([...checked])
      .then(setResult)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }
  const requeue = (r: PhoneFixResult): void => {
    setBusy(true)
    window.api.flow
      .requeueNotRegistered(r.creatorIds)
      .then((n) => props.onDone(`已修正 ${r.fixed} 个号码，${n} 条开场白重新排队`))
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }
  const toggle = (id: number): void =>
    setChecked((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  return (
    <Modal title="检查号码格式" onClose={props.onClose} wide>
      {result ? (
        <div className="stack">
          <p role="status">
            已修正 {result.fixed} 个号码{result.merged > 0 ? `（其中 ${result.merged} 个和已有号码重复，已合并，消息和记录都保留）` : ''}。
            {result.recheck.length > 0 && `其中 ${result.recheck.length} 位以前提示未注册，正在按新号码自动重新检查。`}
          </p>
          {result.failedOpeners > 0 ? (
            <div className="toolbar">
              <span>有 {result.failedOpeners} 条开场白之前因「号码未注册」失败</span>
              <button type="button" className="button" disabled={busy} onClick={() => requeue(result)}>全部重新排队</button>
              <button type="button" className="button secondary" onClick={() => props.onDone(`已修正 ${result.fixed} 个号码`)}>先不发</button>
            </div>
          ) : (
            <button type="button" className="button" onClick={() => props.onDone(`已修正 ${result.fixed} 个号码`)}>完成</button>
          )}
        </div>
      ) : (
        <div className="stack">
          <p className="muted">列出存成 10 位、补上设置里的默认国家区号后才有效的号码（以前导入时没有补国家区号的美国号码）。修正后号码变成补好的号码；补好的号码已经有记录时两条合并，不丢消息。</p>
          {issues === null && !error && <p className="muted">检查中…</p>}
          {issues?.length === 0 && <p>没有发现疑似缺国家区号的号码。</p>}
          {issues && issues.length > 0 && (
            <div className="table-wrap preview">
              <table className="grid">
                <thead>
                  <tr><th /><th>名字</th><th>现在</th><th>修正为</th><th>说明</th></tr>
                </thead>
                <tbody>
                  {issues.map((i) => (
                    <tr key={i.creatorId}>
                      <td><input type="checkbox" checked={checked.has(i.creatorId)} onChange={() => toggle(i.creatorId)} aria-label={`修正 ${i.phone}`} /></td>
                      <td>{i.name ?? `达人 #${i.creatorId}`}</td>
                      <td>{phoneText(i.phone)}</td>
                      <td>{phoneText(i.fixed)}</td>
                      <td className="muted">
                        {[i.ambiguous && '发送时提示未注册；这 10 位也可能是别的国家的号码，请核对', i.mergeWith !== null && `和已有的达人 #${i.mergeWith} 合并`, i.failedOpeners > 0 && `${i.failedOpeners} 条开场白因未注册失败`].filter(Boolean).join('；')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="toolbar">
            <button type="button" className="button" disabled={busy || checked.size === 0} onClick={fix}>修正 {checked.size} 个号码</button>
          </div>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </Modal>
  )
}
