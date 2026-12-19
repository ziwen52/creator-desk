import { CreatorsPage } from './CreatorsPage'
import { EmptyPage } from './EmptyPage'
import { OutboxPage } from './OutboxPage'
import { SettingsPage } from './SettingsPage'
import { TemplatesPage } from './TemplatesPage'
import { TodoPage } from './TodoPage'
import { WhatsAppPage } from './WhatsAppPage'

export type PageId = 'whatsapp' | 'creators' | 'conversations' | 'outbox' | 'templates' | 'review' | 'settings'

export const PAGES: { id: PageId; label: string; component: () => React.JSX.Element }[] = [
  { id: 'whatsapp', label: 'WhatsApp', component: WhatsAppPage },
  { id: 'creators', label: '达人', component: CreatorsPage },
  { id: 'conversations', label: '待办', component: TodoPage },
  { id: 'outbox', label: '发件箱', component: OutboxPage },
  { id: 'templates', label: '素材库', component: TemplatesPage },
  { id: 'review', label: '复盘', component: EmptyPage },
  { id: 'settings', label: '设置', component: SettingsPage }
]
