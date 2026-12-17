/** messages 对外的数据结构（纯类型，界面也用 import type 引用）。 */

export type MessageSource = 'incoming' | 'app' | 'manual'
export type CapturedBy = 'live' | 'catchup' | 'send'
export type RecordOutcome = 'inserted' | 'duplicate' | 'upgraded'

export interface StoredMessage {
  id: number
  waId: string
  chatId: string
  phone: string | null
  direction: 'in' | 'out'
  sentAt: number
  type: string
  body: string
  mediaFileName: string | null
  source: MessageSource
  templateId: number | null
  outboxTaskId: number | null
  capturedBy: CapturedBy
}

export interface Conversation {
  /** 手机号；只有 LID 且还没换算出号码时用 chat_id */
  key: string
  phone: string | null
  chatId: string
  name: string | null
  lastAt: number
  lastBody: string
  lastDirection: 'in' | 'out'
  count: number
}

/** 一次补抓的结果 */
export interface CatchUpResult {
  skipped: boolean
  phones: number
  inserted: number
  errors: { phone: string; message: string }[]
  phonesResolved: number
  phonesUnresolved: number
}

