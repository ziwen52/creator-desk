/** messages 对外的数据结构（界面也用 import type 引用）。 */
import { z } from 'zod'

/** 下载一条媒体消息的结果（与 connection 的 MediaDownload 结构一致；只有 outbox 能引用 connection） */
export type MediaDownload =
  | { ok: true; bytes: Uint8Array; mimetype: string }
  | { ok: false; reason: 'too_large' | 'unavailable' | 'failed'; message: string; size?: number }

export type Direction = 'in' | 'out'

/** 从连接收到的一条消息（与 connection 的 WaMessage 结构一致） */
export interface InboundMessage {
  id: string
  chatId: string
  phone: string | null
  direction: Direction
  at: number
  type: string
  text: string
  mediaFileName: string | null
  ack?: number | null
  edited?: boolean
}

export type MessageSource = 'incoming' | 'app' | 'manual'
export type CapturedBy = 'live' | 'catchup' | 'send'
export type RecordOutcome = 'inserted' | 'duplicate' | 'upgraded'

/** 只下载、识别对方发来的这些类型（贴纸、动图、视频、语音不处理） */
export const MEDIA_TYPES: readonly string[] = ['image']
/** 单张图片超过这个大小不下载 */
export const MAX_MEDIA_BYTES = 10 * 1024 * 1024
/** 补抓的旧消息只下载这么新的 */
export const CATCHUP_MEDIA_MS = 7 * 86_400_000

/** pending 等下载 / ok 已下载 / skipped 不下载 / failed 下载失败 / expired 到期已清理 */
export type MediaStatus = 'pending' | 'ok' | 'skipped' | 'failed' | 'expired'
/** pending 等识别 / done 已识别 / failed 识别失败 / unsupported 没有能看图的适配器 / off 已关闭 / limit 达到每日上限 / none 不识别 */
export type VisionStatus = 'pending' | 'done' | 'failed' | 'unsupported' | 'off' | 'limit' | 'none'

export interface MessageMedia {
  status: MediaStatus
  /** 数据目录 media/ 下的文件名 */
  file: string | null
  /** 不下载 / 下载失败的原因 */
  error: string | null
  size: number | null
}

export interface MessageVision {
  status: VisionStatus
  /** 图里有什么（已遮盖号码邮箱） */
  description: string | null
  /** 图中文字摘录（已遮盖号码邮箱） */
  text: string | null
  /** 类型猜测 */
  kind: string | null
  at: number | null
}

/** media/ 里的文件名：消息编号-哈希.扩展名 */
export const mediaNameSchema = z.string().regex(/^\d+-[0-9a-f]{8}\.(jpg|png|webp|gif|bin)$/, '文件名不对')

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
  /** 最后一次编辑的时间（没编辑过为 null） */
  editedAt: number | null
  /** 对方发来的图片：下载状态（其他消息为 null） */
  media: MessageMedia | null
  /** 对方发来的图片：识别结果（其他消息为 null） */
  vision: MessageVision | null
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

