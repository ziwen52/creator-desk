import { useCallback, useEffect, useState } from 'react'
import type { CreatorsMeta, CreatorView } from '../../../../preload/api'
import { Modal } from '../../ui'
import { AiStatus } from './AiStatus'
import { ChecklistPanel } from './ChecklistPanel'
import { CreatorEditor } from './CreatorEditor'
import { phoneText, useFlowAction } from './flow-ui'
import { IntentNote } from './IntentNote'
import { MoreActions } from './MoreActions'
import { StageActions } from './StageActions'
import { WhyPanel } from './WhyPanel'

/**
 * 达人详情：资料清单、关口操作、意向、为什么、AI 状态（人工参与 / 暂停）、骗子、忽略此号码。
 * 达人页里的弹窗；待办页右边是另一个组件（pages/todo/TodoDetail），共用里面的各个小块。
 */
export function CreatorDetail(props: { meta: CreatorsMeta; creator: CreatorView; onClose: () => void; actions?: React.ReactNode }): React.JSX.Element {
  const [c, setC] = useState<CreatorView | null>(props.creator)
  const [version, setVersion] = useState(0)
  const [editing, setEditing] = useState(false)
  const refresh = useCallback(() => {
    void window.api.creators.list({ search: props.creator.phone }).then((rows) => {
      setC(rows.find((r) => r.id === props.creator.id) ?? null)
      setVersion((v) => v + 1)
    })
  }, [props.creator.id, props.creator.phone])
  useEffect(() => window.api.creators.onChanged(refresh), [refresh])
  const { run, busy, error } = useFlowAction((updated) => {
    if (updated === null) props.onClose()
    else refresh()
  })

  if (!c) return <Modal title="达人" onClose={props.onClose}><p className="muted">这位达人已被删除。</p></Modal>

  return (
    <Modal title={`${c.name ?? '达人'} ${phoneText(c.phone)}`} onClose={props.onClose} wide>
      {c.phonePending && <div className="banner" role="status">号码待解析：对方只显示为 LID，暂时换算不出手机号。换算出来后会自动合并（消息和阶段记录一起），在此之前不会给 TA 发消息。</div>}
      {c.scammer && <div className="banner banner-severe" role="alert">已标记为骗子：{c.blacklistReason}</div>}
      <div className="toolbar wrap">
        <span className="tag tag-stage">{c.stage}</span>
        {c.coopType && <span className="tag">{c.coopType}</span>}
        {c.source && <span className="tag">来源：{c.source}</span>}
        {c.fromHistory && <span className="tag">历史数据（未纳入自动流程）</span>}
        <AiStatus creator={c} run={run} busy={busy} />
        <span className="spacer" />
        {props.actions}
        <button type="button" className="button secondary" onClick={() => setEditing(true)}>编辑资料</button>
      </div>
      <div className="detail-grid">
        <div className="stack">
          <ChecklistPanel key={`check-${c.id}`} creator={c} run={run} busy={busy} runError={error} onSaved={refresh} />
          <StageActions key={`${c.id}-${c.stage}`} creator={c} run={run} busy={busy} />
          <IntentNote key={`intent-${c.id}-${c.intentUpdatedAt ?? 0}`} creator={c} run={run} busy={busy} />
          <MoreActions meta={props.meta} creator={c} run={run} busy={busy} />
          {error && <p className="error" role="alert">{error}</p>}
        </div>
        <WhyPanel creatorId={c.id} version={version} run={run} />
      </div>
      {editing && <CreatorEditor meta={props.meta} creator={c} onClose={() => { setEditing(false); refresh() }} />}
    </Modal>
  )
}
