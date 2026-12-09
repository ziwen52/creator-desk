import { useEffect, useRef } from 'react'

/**
 * WhatsApp Web 由主进程的 WebContentsView 显示在这个占位区域上方。
 * 这里只负责把占位区域的位置告诉主进程；离开页面时隐藏视图。
 */
export function WhatsAppPage(): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const report = (): void => {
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
  }, [])

  return (
    <div ref={hostRef} className="wa-host">
      <p className="muted">正在加载 WhatsApp Web…</p>
    </div>
  )
}
