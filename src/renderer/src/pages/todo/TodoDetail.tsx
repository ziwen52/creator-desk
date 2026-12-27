/**
 * 待办页右边：选中达人的待处理事项（逐条、各有操作），下面是合作清单、阶段、意向备注；
 * 「为什么」「AI 记录」和不常用的操作默认折叠。聊天内容不在这里看，点「打开对话」去 WhatsApp 页。
 */
import { useState } from 'react'
import type { CreatorsMeta, CreatorView, TodoPerson } from '../../../../preload/api'
import { fmtTime } from '../../ui'
import { AiStatus } from '../creators/AiStatus'
import { ChecklistPanel } from '../creators/ChecklistPanel'
import { CreatorEditor } from '../creators/CreatorEditor'
import { phoneText, useFlowAction } from '../creators/flow-ui'
import { IntentNote } from '../creators/IntentNote'
import { MoreActions } from '../creators/MoreActions'
import { StageActions } from '../creators/StageActions'
import { WhyPanel } from '../creators/WhyPanel'
import { AiRunLog } from './AiRunLog'
import { TemplateSendButton } from './TemplateSendButton'
import { TodoItems } from './TodoItems'
import { personName } from './todo-rows'

/** 默认折叠的一段；展开了才加载里面的内容 */
function Fold(props: { title: string; children: React.ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <details className="todo-fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{props.title}</summary>
      {open && props.children}
    </details>
  )
}

export function TodoDetail(props: { meta: CreatorsMeta; creator: CreatorView; person: TodoPerson | null; version: number; now: number; onOpen: () => void; onDone: () => void }): React.JSX.Element {
  const { creator: c, onDone } = props
  const [editing, setEditing] = useState(false)
  const { run, busy, error } = useFlowAction(onDone)
  return (
    <div>
      <div className="todo-detail-head">
        <h2 title={personName(c)}>{personName(c)}</h2>
        <span className="muted">{phoneText(c.phone)}</span>
        <span className="spacer" />
        <button type="button" className="button small secondary" onClick={() => setEditing(true)}>编辑资料</button>
        <button type="button" className="button small" onClick={props.onOpen}>打开对话</button>
      </div>
      <div className="toolbar wrap todo-tags">
        <span className="tag tag-stage">{c.stage}</span>
        <span className="tag">合作类型：{c.coopType ?? '未定'}</span>
        {c.fromHistory && <span className="tag">历史数据（未纳入自动流程）</span>}
        {c.scammer && <span className="tag tag-amber">骗子：{c.blacklistReason}</span>}
        {props.person?.snoozeUntil && <span className="tag tag-amber">稍后提醒：{fmtTime(props.person.snoozeUntil)}</span>}
        <AiStatus creator={c} run={run} busy={busy} />
      </div>
      {c.phonePending && <div className="banner" role="status">号码待解析：暂时换算不出手机号，换算出来后会自动合并，在此之前不会给 TA 发消息。</div>}
      <div className="stack">
        <TodoItems creator={c} person={props.person} now={props.now} onOpen={props.onOpen} onDone={onDone} />
        <ChecklistPanel creator={c} run={run} busy={busy} runError={error} onSaved={onDone} />
        <section>
          <h3>阶段</h3>
          <p className="muted todo-stage">现在是「{c.stage}」{c.stageUpdatedAt ? `，${fmtTime(c.stageUpdatedAt)} 开始` : ''}</p>
          <StageActions key={`${c.id}-${c.stage}`} creator={c} run={run} busy={busy} />
        </section>
        <IntentNote key={`intent-${c.intentUpdatedAt ?? 0}`} creator={c} run={run} busy={busy} />
      </div>
      <Fold title="为什么"><WhyPanel creatorId={c.id} version={props.version} run={run} /></Fold>
      <Fold title="AI 记录"><AiRunLog creatorId={c.id} /></Fold>
      <Fold title="更多操作（选素材发送、改阶段、明确拒绝、标记骗子……）">
        <div className="stack">
          <TemplateSendButton creator={c} run={run} busy={busy} />
          <MoreActions meta={props.meta} creator={c} run={run} busy={busy} />
        </div>
      </Fold>
      {editing && <CreatorEditor meta={props.meta} creator={c} onClose={() => { setEditing(false); onDone() }} />}
    </div>
  )
}
