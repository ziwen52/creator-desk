import { useEffect, useState } from 'react'
import type { EnrollPreviewView } from '../../../../preload/api'
import { errorText, fmtTime, Modal } from '../../ui'

/** 历史达人纳入自动流程：先预览每人下一步和大概时间，确认后才去掉历史标记（计时从纳入时刻算起）。 */
export function EnrollDialog(props: { ids: number[]; onClose: () => void; onDone: (msg: string) => void }): React.JSX.Element {
  const [rows, setRows] = useState<EnrollPreviewView[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    window.api.flow
      .enrollPreview(props.ids)
      .then(setRows)
      .catch((e: unknown) => setError(errorText(e)))
  }, [props.ids])
  const confirm = (): void => {
    window.api.flow
      .enroll(props.ids)
      .then((n) => props.onDone(`已把 ${n} 个历史达人纳入自动流程`))
      .catch((e: unknown) => setError(errorText(e)))
  }
  return (
    <Modal title="纳入自动流程（预览）" onClose={props.onClose} wide>
      <p className="muted">计时从确认那一刻算起。勾选里不是历史数据的达人会被忽略。</p>
      {rows === null && !error && <p className="muted">计算中…</p>}
      {rows && (
        <div className="table-wrap preview">
          <table className="grid">
            <thead>
              <tr><th>号码</th><th>名字</th><th>阶段</th><th>下一步</th><th>大概时间</th><th>说明</th></tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={6} className="muted empty">勾选的达人里没有历史数据</td></tr>}
              {rows.map((r) => (
                <tr key={r.creatorId}>
                  <td>+{r.phone}</td><td>{r.name}</td><td>{r.stage}</td><td>{r.next ?? '—'}</td><td>{fmtTime(r.at)}</td><td>{r.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="toolbar">
        <button type="button" className="button" disabled={!rows || rows.length === 0} onClick={confirm}>确认纳入 {rows?.length ?? 0} 个</button>
        <button type="button" className="button secondary" onClick={props.onClose}>取消</button>
        {error && <span className="error" role="alert">{error}</span>}
      </div>
    </Modal>
  )
}
