import { useEffect, useState } from 'react'
import { PAGES, type PageId } from './pages'
import { useConnectionStatus } from './useConnectionStatus'
import { UpdateBanner } from './pages/settings/UpdatePanel'
import { onGoTo } from './navigation'

/** 需要醒目提示的状态 */
const ALERTS: Record<string, string> = {
  unavailable: 'WhatsApp 连接不可用：启动自检发现缺少要用的功能，暂时不能收发消息。请到「设置 → 连接自检」查看缺少什么。',
  banned: 'WhatsApp 账号被封禁，已停止收发消息。',
  logged_out: 'WhatsApp 未登录：请到「WhatsApp」页扫码登录。',
  disconnected: 'WhatsApp 连接已断开。'
}

export function App(): React.JSX.Element {
  const [current, setCurrent] = useState<PageId>('whatsapp')
  const status = useConnectionStatus()
  // 「需要你处理」的条数：左侧导航「待办」上的红色数字角标
  const [attention, setAttention] = useState(0)
  useEffect(() => {
    const load = (): void => void window.api.flow.pending().then((p) => setAttention(p.attention.length))
    load()
    return window.api.flow.onChanged(load)
  }, [])
  // 人工确认发送时主进程让界面切到 WhatsApp 页
  useEffect(() => window.api.onNavigate((id) => PAGES.some((p) => p.id === id) && setCurrent(id as PageId)), [])
  // 界面里的跳转（在 WhatsApp 中打开、看详情）
  useEffect(() => onGoTo(setCurrent), [])
  const page = PAGES.find((p) => p.id === current) ?? PAGES[0]!
  const Page = page.component
  const alert = status ? ALERTS[status.status] : undefined
  const severe = status?.status === 'unavailable' || status?.status === 'banned'

  return (
    <div className="layout">
      <nav className="sidebar" aria-label="主导航">
        <div className="brand">Creator Desk</div>
        {PAGES.map((p) => (
          <button
            key={p.id}
            type="button"
            className={p.id === current ? 'nav-item active' : 'nav-item'}
            aria-current={p.id === current ? 'page' : undefined}
            onClick={() => setCurrent(p.id)}
          >
            {p.label}
            {p.id === 'conversations' && attention > 0 && (
              <span className="nav-badge" aria-label={`${attention} 位达人需要你处理`}>
                {attention > 99 ? '99+' : attention}
              </span>
            )}
          </button>
        ))}
        <div className={`conn-status conn-${status?.status ?? 'unknown'}`} role="status" title={status?.detail ?? undefined}>
          <span className="dot" aria-hidden="true" />
          WhatsApp：{status?.label ?? '…'}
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
