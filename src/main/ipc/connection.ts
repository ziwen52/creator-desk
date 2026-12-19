/** WhatsApp 视图位置、连接状态与自检、消息中心。 */
import type { Clock } from '../../core/clock'
import { listConversations, listMessages, mediaDataUri, type MessageSync } from '../../core/messages'
import { contract } from '../../contract'
import type { RealConnection } from '../whatsapp/real-connection'
import { runSelfCheck, statusView } from '../whatsapp/self-check'
import { setWhatsAppViewBounds } from '../whatsapp/view'
import type { Db } from '../../core/db'
import { handle } from './handle'

export function registerConnectionIpc(deps: { db: Db; clock: Clock; connection: RealConnection; messageSync: MessageSync; mediaDir: string }): void {
  const { db, clock, connection, messageSync } = deps
  handle(contract.whatsapp.setBounds, (bounds) => setWhatsAppViewBounds(bounds))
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
