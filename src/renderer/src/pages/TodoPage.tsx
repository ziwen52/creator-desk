import { useEffect, useMemo, useRef, useState } from 'react'
import type { CreatorsMeta, CreatorView, TodoPerson } from '../../../preload/api'
import { onShowDetail, openInWhatsApp } from '../navigation'
import { errorText } from '../ui'
import { TodoDetail } from './todo/TodoDetail'
import { TodoList, type RowActions } from './todo/TodoList'
import { TodoNotices } from './todo/TodoNotices'
import { groupsFor, nextAfter, phonesOf, type TodoFilter } from './todo/todo-rows'
import { useTodo } from './todo/useTodo'

/** 每分钟更新一次「等了多久」 */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  return now
}

/** 待办：现在谁需要我、为什么、点一下怎么处理。左边一人一行，右边是选中达人的详情。 */
export function TodoPage(): React.JSX.Element {
  const { view, version, reload } = useTodo()
  const [filter, setFilter] = useState<TodoFilter>('all')
  const [selected, setSelected] = useState<string | null>(null)
  const [creator, setCreator] = useState<CreatorView | null>(null)
  const [meta, setMeta] = useState<CreatorsMeta | null>(null)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [catching, setCatching] = useState(false)
  const minute = useNow()
  // 数据刚更新时也用最新的时间，刚来的消息不会显示成负数
  const now = useMemo(() => Math.max(minute, Date.now()), [minute, version])
  const groups = useMemo(() => (view ? groupsFor(view, filter) : []), [view, filter])
  const phones = useMemo(() => phonesOf(groups), [groups])

  useEffect(() => onShowDetail((phone) => { setFilter('all'); setSelected(phone) }), [])
  useEffect(() => void window.api.creators.meta().then(setMeta), [])

  // 选中的达人处理完、从列表里消失：自动选下一位（换筛选不算；本来就不在列表里的不动）
  const shown = useRef<{ filter: TodoFilter; phones: string[] }>({ filter, phones })
  useEffect(() => {
    const before = shown.current
    shown.current = { filter, phones }
    if (!selected || before.filter !== filter || !before.phones.includes(selected) || phones.includes(selected)) return
    setSelected(nextAfter(before.phones, phones, selected))
  }, [phones, filter, selected])

  useEffect(() => {
    if (!selected) return setCreator(null)
    let stale = false
    void window.api.creators.list({ search: selected }).then((rows) => {
      if (!stale) setCreator(rows.find((r) => r.phone === selected) ?? null)
    })
    return () => {
      stale = true
    }
  }, [selected, version])

  const fail = (e: unknown): void => setMessage({ text: `没有成功：${errorText(e)}`, error: true })
  const act = (p: Promise<unknown>): void => {
    setMessage(null)
    p.then(reload).catch(fail)
  }
  /** 行上的操作做完就算处理过这位：选中的是 TA 时移到下一位（即使 TA 还有等审核的事） */
  const finish = (p: TodoPerson, work: Promise<unknown>): void =>
    act(work.then(() => setSelected((cur) => (cur === p.phone ? nextAfter(phones, phones, p.phone) : cur))))
  const open = (phone: string): void => void openInWhatsApp(phone).catch(fail)
  const actions: RowActions = {
    open,
    noReply: (p) => finish(p, window.api.todo.noReply(p.creatorId)),
    snooze: (p, choice) => finish(p, window.api.flow.action({ kind: 'snooze', id: p.creatorId, choice }))
  }
  const catchUp = (): void => {
    setCatching(true)
    window.api.messages
      .catchUp()
      .then((r) =>
        setMessage({
          text: r.skipped ? '未连接，已跳过补抓' : `补抓 ${r.phones} 个号码，新增 ${r.inserted} 条${r.errors.length ? `，${r.errors.length} 个号码失败` : ''}${r.phonesUnresolved ? `，${r.phonesUnresolved} 个对话号码待换算` : ''}`,
          error: false
        })
      )
      .catch(fail)
      .finally(() => setCatching(false))
  }

  if (!view) return <p className="muted">加载中…</p>
  const person = [...view.people, ...view.snoozed].find((p) => p.phone === selected) ?? null
  return (
    <div className="todo-page">
      <div className="toolbar">
        <TodoNotices view={view} onOpen={open} onDone={act} />
        <button type="button" className="button secondary small" onClick={catchUp} disabled={catching} title="启动连上后和每 30 分钟会自动补抓">{catching ? '补抓中…' : '立即补抓'}</button>
        {message && <span className={message.error ? 'warn' : 'muted'} role={message.error ? 'alert' : 'status'}>{message.text}</span>}
      </div>
      <div className={creator ? 'todo-split open' : 'todo-split'}>
        <TodoList view={view} groups={groups} filter={filter} selected={selected} now={now} onFilter={setFilter} onSelect={setSelected} actions={actions} />
        <div className="todo-detail">
          {creator && meta ? (
            <TodoDetail key={creator.id} meta={meta} creator={creator} person={person} version={version} now={now} onOpen={() => open(creator.phone)} onDone={reload} />
          ) : (
            <p className="muted todo-hint">点左边一行，在这里处理</p>
          )}
        </div>
      </div>
    </div>
  )
}
