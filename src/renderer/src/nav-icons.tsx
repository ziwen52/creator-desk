/** 左侧导航的图标（收成窄栏时只显示图标，悬停显示名称）。 */
import type { PageId } from './pages'

const PATHS: Record<PageId, string> = {
  whatsapp: 'M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3z',
  creators: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm-6 9c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 4.5a3.5 3.5 0 0 1 0 6.5m2 3.6c1.8.8 3 2.6 3 5.4',
  conversations: 'M5 4h14v16H5zM8.5 9l1.5 1.5L13 7.5M8.5 15l1.5 1.5 3-3',
  outbox: 'M3 12l18-8-7 17-3-7z',
  templates: 'M4 5h16v14H4zM4 15l5-5 4 4 3-3 4 4',
  review: 'M4 20V10m6 10V4m6 16v-7m4 7H2',
  settings: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm7.4-3.5l2-1.5-2-3.5-2.4.9a7 7 0 0 0-1.7-1L15 4.5h-4l-.4 2.4a7 7 0 0 0-1.7 1L6.6 7 4.6 10.5l2 1.5a7 7 0 0 0 0 2l-2 1.5 2 3.5 2.4-.9a7 7 0 0 0 1.7 1l.4 2.4h4l.4-2.4a7 7 0 0 0 1.7-1l2.4.9 2-3.5-2-1.5a7 7 0 0 0 0-2z'
}

export function NavIcon(props: { id: PageId }): React.JSX.Element {
  return (
    <svg className="nav-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
      <path d={PATHS[props.id]} />
    </svg>
  )
}
