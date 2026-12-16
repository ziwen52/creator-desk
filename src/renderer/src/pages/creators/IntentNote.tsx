import { useState } from 'react'
import type { CreatorView, FlowAction } from '../../../../preload/api'
import { fmtTime } from '../../ui'

/** 意向备注：一句话（AI 写或我手改）。只记录，不改阶段、不触发任何动作。 */
export function IntentNote(props: { creator: CreatorView; run: (a: FlowAction, confirmText?: string) => void; busy: boolean }): React.JSX.Element {
  const c = props.creator
  const [note, setNote] = useState(c.intentNote ?? '')
  const changed = note.trim() !== (c.intentNote ?? '')
  return (
    <fieldset className="intent">
      <legend>意向备注</legend>
      <div className="toolbar wrap">
        <input className="grow" placeholder="一句话，例如「愿意合作，想要蓝色款」" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} aria-label="意向备注" />
        <button type="button" className="button secondary" disabled={props.busy || !changed} onClick={() => props.run({ kind: 'setIntentNote', id: c.id, note: note.trim() || null })}>
          保存
        </button>
      </div>
      <p className="muted">
        {c.intentNote ? `来源：${c.intentSource ?? '手动'}${c.intentUpdatedAt ? `，${fmtTime(c.intentUpdatedAt)}` : ''}。` : ''}
        只是记录，不会改阶段，也不会触发任何动作。
      </p>
    </fieldset>
  )
}
