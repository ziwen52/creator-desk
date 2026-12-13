/** messages：消息记录（收到的和发出的），messages 表归本模块所有。 */
export {
  getMessageByWaId,
  lastIncomingAt,
  lastOutgoingAt,
  listConversations,
  listMessages,
  phoneLookupAttempts,
  recordMessage,
  recordSent
} from './store'
export type {
  CapturedBy,
  Conversation,
  MessageSource,
  RecordOptions,
  RecordOutcome,
  SentMessageInput,
  StoredMessage
} from './store'
export { CATCH_UP_INTERVAL_MS, CATCH_UP_LIMIT, createMessageSync } from './sync'
export type { CatchUpResult, MessageSync, MessageSyncOptions } from './sync'
export type { InboundMessage, MessageFeed, SentResult } from './port'
export { isSystemMessageType } from './port'
