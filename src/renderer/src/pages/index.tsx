import { ConversationsPage } from './ConversationsPage'
import { EmptyPage } from './EmptyPage'
import { SettingsPage } from './SettingsPage'
import { WhatsAppPage } from './WhatsAppPage'

export type PageId = 'whatsapp' | 'creators' | 'conversations' | 'outbox' | 'templates' | 'review' | 'settings'

export const PAGES: { id: PageId; label: string; component: () => React.JSX.Element }[] = [
  { id: 'whatsapp', label: 'WhatsApp', component: WhatsAppPage },
  { id: 'creators', label: '达人', component: EmptyPage },
  { id: 'conversations', label: '对话', component: ConversationsPage },
  { id: 'outbox', label: '发件箱', component: EmptyPage },
  { id: 'templates', label: '话术', component: EmptyPage },
  { id: 'review', label: '复盘', component: EmptyPage },
  { id: 'settings', label: '设置', component: SettingsPage }
]
