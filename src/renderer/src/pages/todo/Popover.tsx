/** 点按钮弹出的小层（「稍后」「通知」）：固定定位，不会被列表的滚动区域裁掉；点外面、按 Esc、滚动时关闭。 */
import { useEffect, useRef, useState } from 'react'

export function Popover(props: {
  label: React.ReactNode
  className: string
  menuClass?: string
  title?: string
  disabled?: boolean
  /** 弹层里的内容；close 用来在选完之后关闭 */
  children: (close: () => void) => React.ReactNode
}): React.JSX.Element {
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<React.CSSProperties | null>(null)
  const close = (): void => setAt(null)
  const toggle = (): void => {
    if (at) return close()
    const r = button.current!.getBoundingClientRect()
    // 按钮在左半边就左对齐、在右半边就右对齐，弹层不会跑出窗口；下面放不下就往上弹
    const x = r.left < window.innerWidth / 3 ? { left: r.left } : { right: Math.max(8, window.innerWidth - r.right) }
    setAt(window.innerHeight - r.bottom < 180 ? { ...x, bottom: window.innerHeight - r.top + 4 } : { ...x, top: r.bottom + 4 })
  }
  useEffect(() => {
    if (!at) return
    const outside = (e: Event): void => {
      const t = e.target as Node
      if (!menu.current?.contains(t) && !button.current?.contains(t)) setAt(null)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      setAt(null)
      button.current?.focus()
    }
    const resize = (): void => setAt(null)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('scroll', outside, true)
    document.addEventListener('keydown', key)
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('scroll', outside, true)
      document.removeEventListener('keydown', key)
      window.removeEventListener('resize', resize)
    }
  }, [at])
  return (
    <>
      <button ref={button} type="button" className={props.className} title={props.title} disabled={props.disabled} aria-haspopup="true" aria-expanded={at !== null} onClick={toggle}>
        {props.label}
      </button>
      {at && <div ref={menu} className={`popover ${props.menuClass ?? ''}`} style={at}>{props.children(close)}</div>}
    </>
  )
}

const SNOOZE = [
  { choice: '1h', label: '1 小时' },
  { choice: 'later', label: '今天晚些' },
  { choice: 'tomorrow', label: '明天' }
] as const

/** 「稍后」：1 小时 / 今天晚些 / 明天 */
export function SnoozeButton(props: { className: string; disabled?: boolean; onPick: (choice: '1h' | 'later' | 'tomorrow') => void }): React.JSX.Element {
  return (
    <Popover label="稍后" className={props.className} menuClass="popover-menu" disabled={props.disabled} title="到点前先不显示；对方再发消息会提前回来">
      {(close) => SNOOZE.map((s) => <button key={s.choice} type="button" onClick={() => { close(); props.onPick(s.choice) }}>{s.label}</button>)}
    </Popover>
  )
}
