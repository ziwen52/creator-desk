/** 待办详情最上面：这位达人所有待处理的事，逐条列出，每条有自己的操作。 */
import { useCallback, useEffect, useState } from 'react'
import type { AiBarStateView, AiRunView, CreatorView, FlowAction, TodoItem, TodoPerson } from '../../../../preload/api'
import { askText } from '../../ask-text'
import { errorText } from '../../ui'
import { Draft } from '../whatsapp/AssistantDraft'
import { Hint } from '../whatsapp/AssistantHints'
import { PhoneCheckDialog } from '../creators/PhoneCheckDialog'
import { KIND_LABELS, waitText } from './todo-rows'

/** 一条 AI 草稿：和助手栏同一张卡片（发送、丢弃、只应用建议、重新生成） */
function DraftItem(props: { creatorId: number; draftId: number; onDone: () => void }): React.JSX.Element {
  const [draft, setDraft] = useState<AiRunView | null>(null)
  const [bar, setBar] = useState<AiBarStateView | null>(null)
  const { creatorId, draftId } = props
  const load = useCallback(() => {
    void window.api.ai.drafts(creatorId).then((l) => setDraft(l.find((d) => d.id === draftId) ?? null))
    void window.api.ai.barState(creatorId).then(setBar).catch(() => setBar(null))
  }, [creatorId, draftId])
  useEffect(() => {
    load()
    return window.api.ai.onState((e) => {
      if (e.creatorId === creatorId) load()
    })
  }, [load, creatorId])
  return draft ? <Draft r={draft} bar={bar} onDone={props.onDone} /> : <p className="muted">加载中…</p>
}

function ItemOps(props: { c: CreatorView; i: TodoItem; busy: boolean; act: (p: Promise<unknown>) => void; onOpen: () => void; onDone: () => void }): React.JSX.Element | null {
  const { c, i, busy, act } = props
  const [checking, setChecking] = useState(false)
  const flow = (a: FlowAction): void => act(window.api.flow.action(a))
  const button = (label: string, onClick: () => void, primary = false): React.JSX.Element => (
    <button key={label} type="button" className={primary ? 'button small' : 'button small secondary'} disabled={busy} onClick={onClick}>{label}</button>
  )
  if (i.kind === 'review' && i.item) {
    const item = i.item
    const reject = async (): Promise<void> => {
      const reason = await askText('打回原因（会记录下来，状态回到未收到 / 未填）')
      if (reason) flow({ kind: 'itemReject', id: c.id, item, reason })
    }
    return <>{button('通过', () => flow({ kind: 'itemApprove', id: c.id, item }), true)}{button('打回', () => void reject())}</>
  }
  if (i.kind === 'reply') return <>{button('打开对话', props.onOpen, true)}{button('不用回复', () => act(window.api.todo.noReply(c.id)))}</>
  if (i.coopType) return <>{(['TK 视频', '私下反馈'] as const).map((t) => button(t, () => act(window.api.creators.update([c.id], { coopType: t }))))}</>
  if (i.phoneCheck) {
    return (
      <>
        {button('检查号码格式', () => setChecking(true), true)}
        {button('号码没问题，重新检查', () => act(window.api.flow.recheckRegistration([c.id], true).then((r) => { if (r.failed > 0) throw new Error('这次没有查到结果，稍后再试') })))}
        {button('已处理', () => flow({ kind: 'dismissAlert', alertId: i.alertId! }))}
        {checking && <PhoneCheckDialog onClose={() => setChecking(false)} onDone={() => { setChecking(false); props.onDone() }} />}
      </>
    )
  }
  if (i.alertId !== undefined) return button(i.kind === 'attention' ? '已处理' : '知道了', () => flow({ kind: 'dismissAlert', alertId: i.alertId! }))
  return null
}

/** 审核这两项要看的内容 */
const reviewValue = (c: CreatorView, i: TodoItem): string | null => (i.item === 'amazon' ? c.amazonUrl : i.item === 'tk' ? c.tkAccount : null)

export function TodoItems(props: { creator: CreatorView; person: TodoPerson | null; now: number; onOpen: () => void; onDone: () => void }): React.JSX.Element {
  const { creator: c, person } = props
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = (p: Promise<unknown>): void => {
    setBusy(true)
    setError(null)
    p.then(props.onDone)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }
  const items = person?.items ?? []
  return (
    <section aria-label="待处理">
      <h3>待处理（{items.length}）</h3>
      {items.length === 0 && <p className="muted">这位达人现在没有要处理的事。</p>}
      <ul className="todo-items">
        {items.map((i) => {
          const extra = i.detail ?? reviewValue(c, i)
          return (
            <li key={i.key} className={i.kind === 'attention' ? 'urgent' : undefined}>
              <div className="todo-item-head">
                <span className="todo-kind">{KIND_LABELS[i.kind]}</span>
                <span className="muted">{waitText(props.now - i.since)}</span>
              </div>
              {i.draftId !== undefined ? (
                <DraftItem creatorId={c.id} draftId={i.draftId} onDone={props.onDone} />
              ) : i.hint ? (
                <Hint a={i.hint} onDone={props.onDone} />
              ) : (
                <>
                  <p className="todo-item-text">{i.text}</p>
                  {extra && <p className="todo-item-text muted">{extra}</p>}
                  <div className="todo-item-ops"><ItemOps c={c} i={i} busy={busy} act={act} onOpen={props.onOpen} onDone={props.onDone} /></div>
                </>
              )}
            </li>
          )
        })}
      </ul>
      {error && <p className="error" role="alert">没有成功：{error}</p>}
    </section>
  )
}
