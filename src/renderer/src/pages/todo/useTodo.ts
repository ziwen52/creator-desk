import { useCallback, useEffect, useRef, useState } from 'react'
import type { TodoView } from '../../../../preload/api'

/** 待办数据（待办页和左侧「待办」角标共用）：达人、消息、流程、发件箱有变化就重新读 */
export function useTodo(): { view: TodoView | null; version: number; reload: () => void } {
  const [state, setState] = useState<{ view: TodoView | null; version: number }>({ view: null, version: 0 })
  // 连续几次重新读时只用最后一次的结果，避免旧数据盖住新数据
  const last = useRef(0)
  const reload = useCallback(() => {
    const n = ++last.current
    void window.api.todo.list().then((view) => {
      if (n === last.current) setState((s) => ({ view, version: s.version + 1 }))
    })
  }, [])
  useEffect(() => {
    reload()
    const offs = [window.api.flow.onChanged(reload), window.api.messages.onChanged(reload), window.api.creators.onChanged(reload), window.api.outbox.onChanged(reload)]
    return () => offs.forEach((off) => off())
  }, [reload])
  return { ...state, reload }
}
