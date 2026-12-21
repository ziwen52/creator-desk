/** 连接层的类型。所有号码都是不带「+」和空格的纯数字字符串（含国家码）。 */

/**
 * 连接状态：
 * - logged_out 未登录（需要扫码）
 * - logging_in 登录中（已扫码、正在同步）
 * - connected 已连接
 * - disconnected 断开（网络、被其他设备挤下线、页面崩溃等）
 * - banned 被封禁（TOS_BLOCK / SMB_TOS_BLOCK）
 * - unavailable 不可用（启动自检发现缺少要用的 WPP 函数 / 事件，或 WhatsApp 要求更新）
 */
export type ConnectionStatus = 'logged_out' | 'logging_in' | 'connected' | 'disconnected' | 'banned' | 'unavailable'

export const STATUS_LABELS: Record<ConnectionStatus, string> = {
  logged_out: '未登录',
  logging_in: '登录中',
  connected: '已连接',
  disconnected: '断开',
  banned: '被封禁',
  unavailable: '不可用'
}

export interface StatusInfo {
  status: ConnectionStatus
  /** 补充说明，如底层模式 TOS_BLOCK、缺少的函数名 */
  detail: string | null
}

export type MessageDirection = 'in' | 'out'

/** 从 WhatsApp 拿到的一条单聊消息（群聊、广播、状态、频道不在此列）。 */
export interface WaMessage {
  /** WhatsApp 消息 ID（序列化后的字符串），全局唯一 */
  id: string
  /** 原始对话标识，如 <国家码+号码>@c.us 或 <数字>@lid */
  chatId: string
  /** 手机号；只拿到 LID 且换算失败时为 null，以后补算 */
  phone: string | null
  direction: MessageDirection
  /** 消息时间（WhatsApp 记录的时间，Unix 毫秒） */
  at: number
  /** WhatsApp 消息类型：chat / image / video / document / ptt …… */
  type: string
  /** 文字内容；媒体消息为说明文字 */
  text: string
  mediaFileName: string | null
  /** 这条消息被编辑过（text 是编辑后的内容） */
  edited?: boolean
  /** 自己发出的消息：WhatsApp 的发送确认（-1 失败、0 还在本地排队、1 服务器已收到、2 已送达、3 已读）；不知道时没有 */
  ack?: number | null
}

export interface SendResult {
  id: string
  at: number
}

/** 下载一条媒体消息的结果。too_large：超过上限没下载；unavailable：当前 wa-js 没有下载函数或媒体已过期 */
export type MediaDownload =
  | { ok: true; bytes: Uint8Array; mimetype: string }
  | { ok: false; reason: 'too_large' | 'unavailable' | 'failed'; message: string; size?: number }

export type NumberCheck = 'registered' | 'not_registered'

export type Unsubscribe = () => void

/**
 * 连接层接口。真实实现在 src/main/whatsapp，测试用 FakeConnection。
 * 发送函数（sendText / sendImage）只允许 outbox 调用（tests/core/boundaries.test.ts 检查）。
 */
export interface Connection {
  status(): StatusInfo
  sendText(phone: string, text: string): Promise<SendResult>
  sendImage(phone: string, filePath: string, caption?: string): Promise<SendResult>
  /** 与该号码的最近 limit 条消息，按时间从旧到新 */
  getMessages(phone: string, limit: number): Promise<WaMessage[]>
  /** 号码是否注册了 WhatsApp（M2 发开场白前先调用） */
  checkNumber(phone: string): Promise<NumberCheck>
  /** 把 LID 等对话标识换算成手机号；换算不出返回 null */
  resolvePhone(chatId: string): Promise<string | null>
  /** 下载媒体消息（超过 maxBytes 不下载）；连接不可用时抛 ConnectionError */
  downloadMedia(messageId: string, maxBytes: number): Promise<MediaDownload>
  onIncoming(cb: (msg: WaMessage) => void): Unsubscribe
  /** 自己发出的消息，包括在手机或网页上手动发的 */
  onOutgoing(cb: (msg: WaMessage) => void): Unsubscribe
  /** 有人编辑了一条消息（msg.text 是编辑后的内容）；连接层收不到编辑事件时可以没有 */
  onEdited?(cb: (msg: WaMessage) => void): Unsubscribe
  onStatus(cb: (info: StatusInfo) => void): Unsubscribe
}

export type ConnectionErrorCode =
  | 'NOT_CONNECTED'
  | 'BANNED'
  | 'NOT_REGISTERED'
  | 'INVALID_PHONE'
  | 'SEND_FAILED'
  /** 调用已发出但没确认结果，可能已经发出去了，重试前要先核对聊天记录 */
  | 'POSSIBLY_SENT'
  | 'TIMEOUT'
  | 'UNAVAILABLE'

export class ConnectionError extends Error {
  constructor(
    readonly code: ConnectionErrorCode,
    message: string,
    /** WhatsApp 已经给这次发送分配了消息 ID（例如图片上传失败，本地留下了一条没发出去的消息） */
    readonly waId: string | null = null
  ) {
    super(message)
    this.name = 'ConnectionError'
  }
}

/** 界面看到的连接状态（带中文名） */
export interface ConnectionStatusView {
  status: ConnectionStatus
  label: string
  detail: string | null
}
