/**
 * 待办页左边：一人一行。行里只有名字、阶段、最重要的一件事、等了多久、还有几件，和三个常用操作。
 * 行高固定、文字单行省略；按重要程度分组，同组里等得久的在前。
 */
import { useEffect, useRef } from 'react'
import type { TodoView } from '../../../../preload/api'
import { fmtTime } from '../../ui'
import { SnoozeButton } from './Popover'
import { canNoReply, countFor, FILTERS, personName, waitText, type TodoFilter, type TodoGroup, type TodoRowData } from './todo-rows'

export interface RowActions {
  open: (phone: string) => void
  noReply: (r: TodoRowData['person']) => void
  snooze: (r: TodoRowData['person'], choice: '1h' | 'later' | 'tomorrow') => void
}

function Row(props: { r: TodoRowData; urgent: boolean; active: boolean; now: number; onSelect: () => void; actions: RowActions }): React.JSX.Element {
  const { person: p, item, more } = props.r
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (props.active) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [props.active])
  const name = personName(p)
  const text = item?.text ?? '到时间会提醒你'
  return (
    <li ref={ref} className={`todo-row${props.urgent ? ' urgent' : ''}${props.active ? ' active' : ''}`}>
      <button type="button" className="todo-main" aria-pressed={props.active} onClick={props.onSelect}>
        <span className="todo-who">
          <b title={name}>{name}</b>
          <span className="tag tag-stage">{p.stage}</span>
          {p.scammer && <span className="tag tag-amber">骗子</span>}
        </span>
        <span className="todo-what" title={text}>{text}</span>
        <span className="todo-wait">{p.snoozeUntil !== null ? fmtTime(p.snoozeUntil) : item && waitText(props.now - item.since)}</span>
        <span className="todo-more" title={more > 0 ? `还有 ${more} 件` : undefined}>{more > 0 ? `+${more}` : ''}</span>
      </button>
      <span className="todo-ops">
        <button type="button" className="todo-op" onClick={() => props.actions.open(p.phone)}>打开对话</button>
        <button type="button" className="todo-op" disabled={!canNoReply(p)} title={canNoReply(p) ? '只清掉这一次，对方再发消息照常出现' : '没有要回复的，点这一行在右边处理'} onClick={() => props.actions.noReply(p)}>不用回复</button>
        <SnoozeButton className="todo-op" onPick={(c) => props.actions.snooze(p, c)} />
      </span>
    </li>
  )
}

export function TodoList(props: {
  view: TodoView
  groups: TodoGroup[]
  filter: TodoFilter
  selected: string | null
  now: number
  onFilter: (f: TodoFilter) => void
  onSelect: (phone: string) => void
  actions: RowActions
}): React.JSX.Element {
  return (
    <div className="todo-list">
      <div className="todo-filters" role="tablist" aria-label="筛选">
        {FILTERS.map((f) => {
          const n = countFor(props.view, f.id)
          return (
            <button key={f.id} type="button" role="tab" aria-selected={props.filter === f.id} className={props.filter === f.id ? 'todo-filter active' : 'todo-filter'} onClick={() => props.onFilter(f.id)}>
              {f.label}
              <span className={f.id === 'attention' && n > 0 ? 'todo-count urgent' : 'todo-count'}>{n}</span>
            </button>
          )
        })}
      </div>
      <div className="todo-scroll">
        {props.groups.length === 0 && <p className="muted todo-empty">{props.filter === 'all' ? '都处理完了，现在没有人在等你' : '没有'}</p>}
        {props.groups.map((g) => (
          <section key={g.key} aria-label={g.label}>
            <h2 className={g.kind === 'attention' ? 'todo-group urgent' : 'todo-group'}>{g.label}（{g.rows.length}）</h2>
            <ul className="todo-rows">
              {g.rows.map((r) => (
                <Row key={r.person.creatorId} r={r} urgent={g.kind === 'attention'} active={r.person.phone === props.selected} now={props.now} onSelect={() => props.onSelect(r.person.phone)} actions={props.actions} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}
