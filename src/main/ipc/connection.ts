/** WhatsApp 视图位置、连接状态与自检、消息中心。 */
import type { Clock } from '../../core/clock'
import { listConversations, listMessages, mediaDataUri, type MessageSync } from '../../core/messages'
import { handleOpenNotRegistered, type FlowContext } from '../../core/flow'
import { contract } from '../../contract'
import type { RealConnection } from '../whatsapp/real-connection'
import { runSelfCheck, statusView } from '../whatsapp/self-check'
import { setWhatsAppViewBounds, viewState } from '../whatsapp/view'
import { activeChat, pageTheme } from '../whatsapp/active-chat-state'
import { z } from 'zod'
import type { Db } from '../../core/db'
import { handle } from './handle'

export function registerConnectionIpc(deps: { db: Db; clock: Clock; connection: RealConnection; messageSync: MessageSync; mediaDir: string; flow: FlowContext }): void {
  const { db, clock, connection, messageSync } = deps
  handle(contract.whatsapp.setBounds, (bounds) => setWhatsAppViewBounds(bounds))
  handle(contract.whatsapp.activeChat, () => activeChat())
  handle(contract.whatsapp.theme, () => pageTheme())
  handle(contract.whatsapp.openChat, async (phone) => {
    const client = viewState.client
    if (!client || connection.status().status !== 'connected') throw new Error('WhatsApp 还没连接，打不开对话')
    const r = z.union([z.object({ ok: z.literal(true) }), z.object({ error: z.string() })]).parse(await client.request('openChat', { phone }, 30_000))
    if ('error' in r) {
      const outcome = r.error === 'NOT_REGISTERED' ? handleOpenNotRegistered(deps.flow, phone) : 'ignored'
      if (outcome === 'need_check') throw new Error('这个号码没有注册 WhatsApp，可能缺了 +1，已放进「需要你处理」')
      throw new Error(outcome === 'marked' ? '这个号码没有注册 WhatsApp，已改为「未注册 WhatsApp」' : '这个号码没有注册 WhatsApp')
    }
  })
  handle(contract.connection.status, () => statusView(connection))
  handle(contract.connection.selfCheck, () => runSelfCheck(connection, clock.now()))
  handle(contract.messages.conversations, () => listConversations(db))
  handle(contract.messages.list, (key) => listMessages(db, key))
  handle(contract.messages.catchUp, () => messageSync.catchUp())
  handle(contract.messages.media, (name) => {
    try {
      return mediaDataUri(deps.mediaDir, name)
    } catch {
      return null
    }
  })
}
