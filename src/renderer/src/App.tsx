import { useCallback, useEffect, useRef, useState } from 'react'
import { PAGES, type PageId } from './pages'
import { useConnectionStatus } from './useConnectionStatus'
import { UpdateBanner } from './pages/settings/UpdatePanel'
import { onGoTo } from './navigation'
import { confirmLeave } from './leave-guard'
import { NavIcon } from './nav-icons'
import { usePending } from './assistant/usePending'

/** 需要醒目提示的状态 */
const ALERTS: Record<string, string> = {
  unavailable: 'WhatsApp 连接不可用：启动自检发现缺少要用的功能，暂时不能收发消息。请到「设置 → 关于与诊断 → 连接自检」查看缺少什么。',
  banned: 'WhatsApp 账号被封禁，已停止收发消息。',
  logged_out: 'WhatsApp 未登录：请到「WhatsApp」页扫码登录。',
  disconnected: 'WhatsApp 连接已断开。'
}

export function App(): React.JSX.Element {
  const [current, setCurrentRaw] = useState<PageId>('whatsapp')
  // 设置页有没保存的修改时，切页前先问一下
  const currentRef = useRef(current)
  const setCurrent = useCallback((id: PageId) => {
    if (id === currentRef.current || !confirmLeave()) return
    currentRef.current = id
    setCurrentRaw(id)
  }, [])
  const status = useConnectionStatus()
  // 待处理人数：左侧导航「WhatsApp」「待办」上的数字角标（有「需要你处理」时红色）
  const { queue, attention } = usePending()
  // 左侧导航可以收成只有图标的窄栏（记住选择，默认展开）
  const [navNarrow, setNavNarrow] = useState(() => localStorage.getItem('navNarrow') === '1')
  const toggleNav = (): void =>
    setNavNarrow((v) => {
      localStorage.setItem('navNarrow', v ? '0' : '1')
      return !v
    })
  // 人工确认发送时主进程让界面切到 WhatsApp 页
  useEffect(() => window.api.onNavigate((id) => PAGES.some((p) => p.id === id) && setCurrent(id as PageId)), [setCurrent])
  // 界面里的跳转（在 WhatsApp 中打开、看详情）
  useEffect(() => onGoTo(setCurrent), [setCurrent])
  const page = PAGES.find((p) => p.id === current) ?? PAGES[0]!
  const Page = page.component
  const alert = status ? ALERTS[status.status] : undefined
  const severe = status?.status === 'unavailable' || status?.status === 'banned'

  return (
    <div className="layout">
      <nav className={navNarrow ? 'sidebar narrow' : 'sidebar'} aria-label="主导航">
        <div className="brand">
          <span className="brand-name">Creator Desk</span>
          <button type="button" className="nav-toggle" onClick={toggleNav} aria-label={navNarrow ? '展开导航' : '把导航收成图标'} title={navNarrow ? '展开导航' : '把导航收成图标'}>
            {navNarrow ? '»' : '«'}
          </button>
        </div>
        {PAGES.map((p) => {
          const badge = (p.id === 'whatsapp' || p.id === 'conversations') && queue.length > 0
          return (
            <button
              key={p.id}
              type="button"
              className={p.id === current ? 'nav-item active' : 'nav-item'}
              aria-current={p.id === current ? 'page' : undefined}
              title={navNarrow ? p.label : undefined}
              onClick={() => setCurrent(p.id)}
            >
              <NavIcon id={p.id} />
              <span className="nav-label">{p.label}</span>
              {badge && (
                <span className={attention > 0 ? 'nav-badge urgent' : 'nav-badge'} aria-label={`${queue.length} 位待处理${attention > 0 ? `，${attention} 位需要你处理` : ''}`}>
                  {queue.length > 99 ? '99+' : queue.length}
                </span>
              )}
            </button>
          )
        })}
        <div className={`conn-status conn-${status?.status ?? 'unknown'}`} role="status" title={status?.detail ?? undefined}>
          <span className="dot" aria-hidden="true" />
          <span className="nav-label">WhatsApp：{status?.label ?? '…'}</span>
        </div>
      </nav>
      <main className={current === 'whatsapp' ? 'content content-flush' : 'content'}>
        <UpdateBanner />
        {alert && (
          <div className={severe ? 'banner banner-severe' : 'banner'} role="alert">
            {alert}
            {status?.detail ? <span className="banner-detail">（{status.detail}）</span> : null}
          </div>
        )}
        {current !== 'whatsapp' && <h1>{page.label}</h1>}
        <Page />
      </main>
    </div>
  )
}
