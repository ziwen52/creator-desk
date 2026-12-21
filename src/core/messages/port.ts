/**
 * messages 需要的连接能力（只读）。core 里只有 outbox 能引用 connection 模块，
 * 所以这里按结构声明自己要用的部分；主进程把真实 Connection（或测试里的 FakeConnection）直接传进来。
 * 这里没有任何发送函数，messages 从类型上就调不到发送。
 */
import type { Direction, InboundMessage, MediaDownload } from './model'

export type { Direction, InboundMessage }

/** 与 connection 的 SendResult 结构一致 */
export interface SentResult {
  id: string
  at: number
}

export interface MessageFeed {
  status(): { status: string }
  getMessages(phone: string, limit: number): Promise<InboundMessage[]>
  resolvePhone(chatId: string): Promise<string | null>
  /** 下载媒体消息（连接层有就用；没有就不下载图片） */
  downloadMedia?(messageId: string, maxBytes: number): Promise<MediaDownload>
  onIncoming(cb: (msg: InboundMessage) => void): () => void
  onOutgoing(cb: (msg: InboundMessage) => void): () => void
  /** 编辑消息（连接层收不到编辑事件时没有；补抓时也会按拉到的内容同步） */
  onEdited?(cb: (msg: InboundMessage) => void): () => void
  onStatus(cb: (info: { status: string }) => void): () => void
}

/** 只处理单聊：手机号对话（@c.us）和隐藏号码的 LID 对话（@lid）。 */
export function isPersonalChat(chatId: string): boolean {
  return /^[^@]+@(c.us|lid)$/.test(chatId)
}

/**
 * WhatsApp 自动插入的系统提示（「消息已端到端加密」、商家提示、群通知、通话记录、撤回占位等），
 * 也会触发 chat.new_message，但不是双方真正发的消息，不入库。
 * 实测见过的类型：e2e_notification、notification_template。
 * 页面桥里有一份相同的规则（注入页面的函数必须自包含），改这里时一起改。
 */
export function isSystemMessageType(type: string): boolean {
  return /notification/.test(type) || /^(gp2|call_log|protocol|ciphertext|revoked|debug)$/.test(type)
}
