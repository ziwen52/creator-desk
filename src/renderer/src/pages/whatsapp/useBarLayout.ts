/**
 * 助手栏的宽度和收起状态：可拖动、可一键收起，记住上次的状态（localStorage）；窗口太窄时自动收起（不记住）。
 */
import { useCallback, useEffect, useState } from 'react'

export const BAR_DEFAULT = 320
export const BAR_MIN = 260
export const BAR_MAX = 520
/** 内容区比这个窄时自动收起 */
export const NARROW_PX = 1000
const KEY = 'assistantBar'

interface Stored {
  width: number
  collapsed: boolean
}

function load(): Stored {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Stored> | null
    const width = typeof v?.width === 'number' ? Math.min(BAR_MAX, Math.max(BAR_MIN, v.width)) : BAR_DEFAULT
    return { width, collapsed: v?.collapsed === true }
  } catch {
    return { width: BAR_DEFAULT, collapsed: false }
  }
}

export function useBarLayout(): { width: number; collapsed: boolean; narrow: boolean; setWidth: (w: number) => void; toggle: () => void } {
  const [stored, setStored] = useState<Stored>(load)
  const [narrow, setNarrow] = useState(() => window.innerWidth < NARROW_PX)
  /** 窄窗口下我手动展开了 */
  const [forceOpen, setForceOpen] = useState(false)

  useEffect(() => {
    const onResize = (): void => {
      const n = window.innerWidth < NARROW_PX
      setNarrow(n)
      if (!n) setForceOpen(false)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const save = useCallback((next: Stored) => {
    setStored(next)
    localStorage.setItem(KEY, JSON.stringify(next))
  }, [])

  const collapsed = narrow ? !forceOpen : stored.collapsed
  return {
    width: stored.width,
    collapsed,
    narrow,
    setWidth: (w) => save({ ...stored, width: Math.round(Math.min(BAR_MAX, Math.max(BAR_MIN, w))) }),
    toggle: () => (narrow ? setForceOpen(collapsed) : save({ ...stored, collapsed: !stored.collapsed }))
  }
}
