/**
 * messages 需要的连接能力（只读）。core 里只有 outbox 能引用 connection 模块，
 * 所以这里按结构声明自己要用的部分；主进程把真实 Connection（或测试里的 FakeConnection）直接传进来。
 * 这里没有任何发送函数，messages 从类型上就调不到发送。
 */
export type Direction = 'in' | 'out'

/** 与 connection 的 WaMessage 结构一致 */
export interface InboundMessage {
  id: string
  chatId: string
  phone: string | null
  direction: Direction
  at: number
  type: string
  text: string
  mediaFileName: string | null
}

/** 与 connection 的 SendResult 结构一致 */
export interface SentResult {
  id: string
  at: number
}

export interface MessageFeed {
  status(): { status: string }
  getMessages(phone: string, limit: number): Promise<InboundMessage[]>
  resolvePhone(chatId: string): Promise<string | null>
  onIncoming(cb: (msg: InboundMessage) => void): () => void
  onOutgoing(cb: (msg: InboundMessage) => void): () => void
  onStatus(cb: (info: { status: string }) => void): () => void
}

/** 只处理单聊：手机号对话（@c.us）和隐藏号码的 LID 对话（@lid）。 */
export function isPersonalChat(chatId: string): boolean {
  return /^[^@]+@(c.us|lid)$/.test(chatId)
}
