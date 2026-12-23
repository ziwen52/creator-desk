/** 待办页：这位达人的 AI 记录（可以只看「指令」）。 */
import { useCallback, useEffect, useState } from 'react'
import type { AiRunView } from '../../../../preload/api'
import { fmtTime } from '../../ui'

const OUTCOME_LABELS: Record<string, string> = {
  logged: '只记录',
  draft: '草稿',
  discarded: '已丢弃',
  void: '已作废',
  failed: '调用失败',
  applied: '只应用了建议'
}

function outcome(r: AiRunView): string {
  if (r.status === 'skipped') return `没调用：${r.error ?? ''}`
  if (r.status === 'superseded') return '作废重来'
  // 要发的内容：按每一部分的真实结果显示，不看「点过发送」
  if (r.delivery) return `${r.outcome === 'edited' ? '改后发 · ' : ''}${r.delivery.text}`
  return OUTCOME_LABELS[r.outcome ?? ''] ?? r.outcome ?? '调用中'
}

export function AiRunLog(props: { creatorId: number }): React.JSX.Element {
  const [runs, setRuns] = useState<AiRunView[]>([])
  const [onlyInstruction, setOnlyInstruction] = useState(false)
  const reload = useCallback(() => void window.api.ai.runs(props.creatorId).then(setRuns), [props.creatorId])
  useEffect(() => {
    reload()
    const offs = [window.api.flow.onChanged(reload), window.api.outbox.onChanged(reload)]
    return () => offs.forEach((off) => off())
  }, [reload])
  const list = onlyInstruction ? runs.filter((r) => r.trigger === 'instruction') : runs
  return (
    <section className="detail-section" aria-label="AI 记录">
      <div className="toolbar">
        <h3>AI 记录（{list.length}）</h3>
        <label className="inline">
          <input type="checkbox" checked={onlyInstruction} onChange={(e) => setOnlyInstruction(e.target.checked)} /> 只看「指令」
        </label>
      </div>
      <ul className="compact">
        {list.length === 0 && <li className="muted">没有</li>}
        {list.map((r) => {
          const text = r.finalText ?? r.draftText ?? ''
          return (
            <li key={r.id}>
              <span className="muted">{fmtTime(r.createdAt)}</span> {r.triggerLabel} · <span className={r.delivery?.state === 'partial' || r.delivery?.state === 'none' ? 'warn' : undefined}>{outcome(r)}</span>
              {r.instruction ? <span> · 指令：{r.instruction}</span> : null}
              {r.editRatio !== null && r.editRatio > 0 ? <span className="muted"> · 改动 {Math.round(r.editRatio * 100)}%</span> : null}
              {r.intentNote ? ` · ${r.intentNote}` : ''} {text ? <span className="muted" title={text}>「{text.slice(0, 40)}」</span> : null}
              {r.adapter ? <span className="muted"> · {r.adapter}{r.model ? ` / ${r.model}` : ''}</span> : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
