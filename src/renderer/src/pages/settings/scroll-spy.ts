/** 设置页滚动时，左侧导航高亮正在看的分区；点导航直接跳到那个分区。 */
import { useCallback, useEffect, useRef, useState } from 'react'

/** 正在看哪个分区：标题已经滚到顶部附近的最后一个；滚到底时是最后一个。tops 是各分区离可视区域顶部的距离 */
export function currentSection(tops: readonly { id: string; top: number }[], line: number, atBottom: boolean): string | null {
  if (tops.length === 0) return null
  if (atBottom) return tops[tops.length - 1]!.id
  let id = tops[0]!.id
  for (const t of tops) if (t.top <= line) id = t.id
  return id
}

const LINE = 120

export function useScrollSpy(ids: readonly string[]): { active: string; jump: (id: string) => void; sectionRef: (id: string) => (el: HTMLElement | null) => void } {
  const [active, setActive] = useState('')
  const els = useRef(new Map<string, HTMLElement>())
  // 点了导航后先认点的那个（靠近页底的短分区滚不到顶部），直到我自己再滚动
  const picked = useRef(false)
  const key = ids.join()

  useEffect(() => {
    const list = key.split(',')
    const box = els.current.get(list[0]!)?.closest<HTMLElement>('.content')
    if (!box) return
    const update = (): void => {
      if (picked.current) return
      const from = box.getBoundingClientRect().top
      const tops = list.flatMap((id) => {
        const el = els.current.get(id)
        return el ? [{ id, top: el.getBoundingClientRect().top - from }] : []
      })
      const scrollable = box.scrollHeight - box.clientHeight
      const id = currentSection(tops, LINE, scrollable > 1 && box.scrollTop >= scrollable - 1)
      if (id) setActive(id)
    }
    const byUser = (): void => {
      picked.current = false
    }
    update()
    box.addEventListener('scroll', update, { passive: true })
    for (const e of ['wheel', 'pointerdown', 'keydown'] as const) box.addEventListener(e, byUser, { passive: true })
    return () => {
      box.removeEventListener('scroll', update)
      for (const e of ['wheel', 'pointerdown', 'keydown'] as const) box.removeEventListener(e, byUser)
    }
  }, [key])

  const jump = useCallback((id: string) => {
    picked.current = true
    setActive(id)
    els.current.get(id)?.scrollIntoView({ block: 'start' })
  }, [])
  const sectionRef = useCallback(
    (id: string) => (el: HTMLElement | null) => {
      if (el) els.current.set(id, el)
      else els.current.delete(id)
    },
    []
  )
  return { active: active || (ids[0] ?? ''), jump, sectionRef }
}
