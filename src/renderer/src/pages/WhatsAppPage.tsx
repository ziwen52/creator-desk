import { useEffect, useRef, useState } from 'react'
import { AssistantBar } from './whatsapp/AssistantBar'
import { useAssistant } from './whatsapp/useAssistant'
import { BAR_MAX, BAR_MIN, useBarLayout } from './whatsapp/useBarLayout'

/**
 * 左边：WhatsApp Web 由主进程的 WebContentsView 显示在占位区域上方（这里只把位置告诉主进程，离开页面时隐藏视图）。
 * 右边：AI 助手栏（可拖动宽度、可收起，收起后只剩一条细边，有待处理时显示圆点）。
 * 拖动时先隐藏 WhatsApp 视图（原生视图会吃掉鼠标事件），松手后按新位置显示；只是隐藏，不影响登录和 wa-js。
 */
export function WhatsAppPage(): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)
  const [dragging, setDragging] = useState(false)
  const layout = useBarLayout()
  const data = useAssistant()

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const report = (): void => {
      if (draggingRef.current) return void window.api.whatsapp.setBounds(null)
      const r = host.getBoundingClientRect()
      void window.api.whatsapp.setBounds({
        x: Math.max(0, Math.round(r.left)),
        y: Math.max(0, Math.round(r.top)),
        width: Math.max(0, Math.round(r.width)),
        height: Math.max(0, Math.round(r.height))
      })
    }
    report()
    const observer = new ResizeObserver(report)
    observer.observe(host)
    window.addEventListener('resize', report)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', report)
      void window.api.whatsapp.setBounds(null)
    }
  }, [dragging])

  const startDrag = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const startX = e.clientX
    const startW = layout.width
    let w = startW
    draggingRef.current = true
    setDragging(true)
    const move = (ev: PointerEvent): void => {
      w = startW + (startX - ev.clientX)
      pageRef.current?.style.setProperty('--assistant-w', `${Math.min(BAR_MAX, Math.max(BAR_MIN, w))}px`)
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      layout.setWidth(w)
      draggingRef.current = false
      setDragging(false)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const attention = data.pending?.attention.length ?? 0
  return (
    <div ref={pageRef} className="wa-page" style={{ '--assistant-w': `${layout.width}px` } as React.CSSProperties}>
      <div ref={hostRef} className="wa-host">
        <p className="muted">{dragging ? '松开鼠标后显示 WhatsApp…' : '正在加载 WhatsApp Web…'}</p>
      </div>
      {layout.collapsed ? (
        <button
          type="button"
          className="assistant-rail"
          onClick={layout.toggle}
          aria-label={`展开 AI 助手（${data.queue.length} 位待处理）`}
          title={`展开 AI 助手（${data.queue.length} 位待处理）`}
        >
          {data.queue.length > 0 && <span className={attention > 0 ? 'rail-dot urgent' : 'rail-dot'} />}
          <span className="rail-arrow">‹</span>
        </button>
      ) : (
        <>
          <div className="assistant-resizer" role="separator" aria-orientation="vertical" aria-label="拖动调整助手栏宽度" onPointerDown={startDrag} />
          <AssistantBar data={data} onCollapse={layout.toggle} />
        </>
      )}
    </div>
  )
}
