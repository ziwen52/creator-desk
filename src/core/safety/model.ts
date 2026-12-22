/** safety 对外的数据结构（只依赖 zod，界面也用 import type 引用）。 */
import { z } from 'zod'

/** 字段的绝对下限（开发模式）；正式模式更严，见 safetyConfigProblems */
export const MIN_FLOOR = 5
/** 回复间隔的下限（秒） */
export const REPLY_FLOOR = 1
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '时间格式应为 HH:MM')

/** 不带交叉校验的字段定义（部分更新时用 .partial()） */
export const safetyConfigFields = z
  .object({
    /** 两条消息之间的随机间隔（秒） */
    minIntervalSec: z.number().int().min(MIN_FLOOR).max(3600),
    maxIntervalSec: z.number().int().min(MIN_FLOOR).max(7200),
    /** 回复的随机间隔（秒）：对方最近 24 小时内发过消息后，我方的回复（草稿、AI 自动回复、临时指令、手动选素材） */
    replyMinIntervalSec: z.number().int().min(REPLY_FLOOR).max(600),
    replyMaxIntervalSec: z.number().int().min(REPLY_FLOOR).max(600),
    /** 每日上限（条） */
    dailyLimit: z.number().int().min(1).max(1000),
    /** 每日不限：不按每日上限拦截，预热和异常减半也不起作用；上限的数字保留，关闭后恢复 */
    dailyUnlimited: z.boolean(),
    /** 允许发送的时间段（本地时间）；end 小于 start 表示跨午夜 */
    windowStart: hhmm,
    windowEnd: hhmm,
    /** 全天可发送：打开后不按时间段拦截；开始 / 结束时间保留，关闭后恢复 */
    windowAllDay: z.boolean(),
    /** 新号预热：开启后前 14 天的每日上限从 10 逐步升到 dailyLimit */
    warmupEnabled: z.boolean(),
    /** 预热开始日期（本地 0 点）；开启时没填就用今天 */
    warmupStartedAt: z.number().int().nullable(),
    /** 每个达人每天最多几条自动消息 */
    perCreatorDailyAuto: z.number().int().min(1).max(50),
    /** 每个达人的自动消息不限条数；上限的数字保留 */
    perCreatorUnlimited: z.boolean(),
    /** 近 N 条新建联用于计算失败率 / 拒绝率 */
    healthSampleSize: z.number().int().min(10).max(500),
    /** 样本数达到这么多才判断 */
    healthMinSamples: z.number().int().min(5).max(500),
    maxFailureRate: z.number().min(0).max(1),
    maxRefusalRate: z.number().min(0).max(1)
  })
  .strict()
export const safetyConfigSchema = safetyConfigFields
  .refine((c) => c.maxIntervalSec >= c.minIntervalSec, { message: '最大间隔不能小于最小间隔' })
  .refine((c) => c.replyMaxIntervalSec >= c.replyMinIntervalSec, { message: '回复间隔最大值不能小于最小值' })
export type SafetyConfig = z.infer<typeof safetyConfigSchema>

