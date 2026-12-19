/** connection：与 WhatsApp 的连接层。发送函数（sendText / sendImage）只允许 outbox 调用。 */
export type {
  Connection,
  ConnectionErrorCode,
  ConnectionStatus,
  ConnectionStatusView,
  MediaDownload,
  MessageDirection,
  NumberCheck,
  SendResult,
  StatusInfo,
  Unsubscribe,
  WaMessage
} from './model'
export { ConnectionError, STATUS_LABELS } from './model'
export { deriveStatus, type RawConnectionSnapshot } from './status'
export { isPersonalChat, normalizePhone, phoneFromChatId } from './phone'
export { createFakeConnection, type FakeConnection } from './fake'
