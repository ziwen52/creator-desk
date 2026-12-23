/** outbox 对外的数据结构（只依赖 zod 和别的 model.ts，界面也用 import type 引用）。 */
import { z } from 'zod'
import type { SafetyConfig } from '../safety/model'

export const TASK_STATUSES = ['pending', 'sending', 'sent', 'failed', 'cancelled'] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  pending: '待发',
  sending: '发送中',
  sent: '已发',
  failed: '失败',
  cancelled: '已取消'
}
export type TaskKind = 'open' | 'follow' | 'other'
export const SEND_MODES = ['auto', 'manual'] as const
export type SendMode = (typeof SEND_MODES)[number]

export const MAX_EXPIRE_HOURS = 720

/** 任务的一部分（文字或一张图片）：各自记录状态和 WhatsApp 消息 ID */
export const partStateSchema = z.object({
  type: z.enum(['text', 'image']),
  text: z.string(),
  /** 图片文件名 */
  name: z.string().nullable(),
  status: z.enum(['pending', 'sent', 'failed']),
  waId: z.string().nullable(),
  reason: z.string().nullable(),
  /** 最近一次开始发送这一部分的时间（判断「自己发出的消息」事件是不是本应用发的） */
  triedAt: z.number().nullable().optional(),
  /** 没有算发出的尝试留下的 WhatsApp 消息 ID（上传失败的本地消息等） */
  attempts: z.array(z.string()).optional()
})
export type PartState = z.infer<typeof partStateSchema>

/** 发件箱任务 */
export const outboxTaskSchema = z.object({
  id: z.number().int(),
  /** 唯一编号，如 open:12、follow:12:2 */
  key: z.string(),
  kind: z.enum(['open', 'follow', 'other']),
  creatorId: z.number().int().nullable(),
  phone: z.string(),
  scheduledAt: z.number(),
  body: z.string(),
  /** 图片文件名（数据目录 images/ 下） */
  images: z.array(z.string()),
  templateId: z.number().int().nullable(),
  /** 来源，如「开场白」「手动」 */
  source: z.string(),
  mode: z.enum(SEND_MODES),
  status: z.enum(TASK_STATUSES),
  attempts: z.number().int(),
  partsSent: z.number().int(),
  /** 文字和每张图片的状态（0.7.0） */
  parts: z.array(partStateSchema),
  reason: z.string().nullable(),
  nextTryAt: z.number().nullable(),
  sendingAt: z.number().nullable(),
  sentAt: z.number().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
  /** 附加信息（如合作准备中停留提醒的 missing：还缺哪几项，传给 AI） */
  meta: z.record(z.string(), z.unknown()).nullable()
})
export type OutboxTask = z.infer<typeof outboxTaskSchema>

/** 发送设置（发件箱部分） */
export const outboxSettingsSchema = z
  .object({
    /** 「发送开场白」默认选中的模式 */
    defaultMode: z.enum(SEND_MODES),
    /** 计划时间超过这么多小时还没发的任务改为已取消，不补发 */
    expireHours: z.number(),
    /** {客户名} 为空时使用的称呼 */
    defaultName: z.string().max(200)
  })
  .strict()
export type OutboxSettings = z.infer<typeof outboxSettingsSchema>

export interface OpenerResult {
  added: number
  /** 已经在发件箱里的（编号重复，忽略） */
  existing: number
  skipped: { creatorId: number; phone: string | null; reason: string }[]
}

/** 发件箱页顶部的状态 */
export interface OutboxStatusView {
  counts: Record<TaskStatus, number>
  /** 等我点「确认发送」的任务（人工确认模式） */
  awaitingConfirm: OutboxTask[]
  /** 我已经点了发送（或全自动）、到时间但还没发出的任务，原因在 reason 里 */
  waiting: OutboxTask[]
  /** 最近一次 tick 的结果说明（如「随机间隔，10:32 后再发」） */
  lastTick: { outcome: string; reason: string | null; at: number } | null
}

/** 「设置」页的「发送节奏与安全」 */
export interface SendSettingsView {
  isDev: boolean
  /** 随机间隔最小值的下限（正式 30 秒，开发 5 秒） */
  intervalFloor: number
  /** 正式模式的下限（开发模式下用于标注「仅开发模式」） */
  productionFloor: number
  safety: SafetyConfig
  outbox: OutboxSettings
  status: {
    usedToday: number
    /** 今天实际生效的上限；null = 不限 */
    limit: number | null
    /** 设置的每日上限 */
    base: number
    /** 预热：day 从 1 起，可能超过 totalDays（预热已结束） */
    warmup: { day: number; totalDays: number; limitToday: number | null } | null
    inWindow: boolean
    nextSend: { at: number | null; reason: string }
    state: 'normal' | 'throttled' | 'stopped'
    stopReason: string | null
    throttleReason: string | null
    health: { samples: number; failureRate: number; refusalRate: number; abnormal: boolean }
  }
  recentChanges: { id: number; at: number; label: string; from: string; to: string }[]
}


/** 「发送节奏与安全」保存时提交的部分修改：只校验类型，数值是否合理由 core 检查，给出中文提示 */
export const sendSettingsPatchSchema = z
  .object({
    safety: z
      .object({
        minIntervalSec: z.number(),
        maxIntervalSec: z.number(),
        replyMinIntervalSec: z.number(),
        replyMaxIntervalSec: z.number(),
        dailyLimit: z.number(),
        dailyUnlimited: z.boolean(),
        windowStart: z.string().max(10),
        windowEnd: z.string().max(10),
        windowAllDay: z.boolean(),
        warmupEnabled: z.boolean(),
        warmupStartedAt: z.number().nullable(),
        perCreatorDailyAuto: z.number(),
        perCreatorUnlimited: z.boolean(),
        healthSampleSize: z.number(),
        healthMinSamples: z.number(),
        maxFailureRate: z.number(),
        maxRefusalRate: z.number()
      })
      .partial()
      .strict()
      .optional(),
    outbox: z
      .object({ defaultMode: z.enum(['manual', 'auto']), expireHours: z.number(), defaultName: z.string().max(200) })
      .partial()
      .strict()
      .optional()
  })
  .strict()
export type SendSettingsPatch = z.input<typeof sendSettingsPatchSchema>
