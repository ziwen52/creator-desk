import { EmptyPage } from './EmptyPage'
import { SettingsPage } from './SettingsPage'

export type PageId = 'creators' | 'conversations' | 'outbox' | 'templates' | 'review' | 'settings'

export const PAGES: { id: PageId; label: string; component: () => React.JSX.Element }[] = [
  { id: 'creators', label: '达人', component: EmptyPage },
  { id: 'conversations', label: '对话', component: EmptyPage },
  { id: 'outbox', label: '发件箱', component: EmptyPage },
  { id: 'templates', label: '话术', component: EmptyPage },
  { id: 'review', label: '复盘', component: EmptyPage },
  { id: 'settings', label: '设置', component: SettingsPage }
]
