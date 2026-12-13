import { z } from 'zod'

/**
 * 合作阶段（顺序见 docs/architecture.md「流程引擎」）。待定政策 / 待审核视频 / 待确认填表是关口，必须由我点通过。
 * 「已收货」之后按合作类型分叉；暂不感兴趣 / 明确拒绝 / 不符合要求是结束状态。
 */
export const STAGES = [
  '未联系',
  '已建联',
  '已回复',
  '有意向',
  '资料收集中',
  '待定政策',
  '待验证视频',
  '待审核视频',
  '待填表',
  '待确认填表',
  '产品讲解',
  '待下单',
  '已寄样',
  '已收货',
  '视频已发布',
  '已收到反馈',
  '已完成',
  '暂不感兴趣',
  '明确拒绝',
  '不符合要求'
] as const
export type Stage = (typeof STAGES)[number]
export const FIRST_STAGE: Stage = '未联系'

/** 合作类型：TK 视频（收货后发视频）/ 私下反馈（收货后私下反馈）。为空按 TK 视频处理。 */
export const COOP_TYPES = ['TK 视频', '私下反馈'] as const
export const CREATOR_SOURCES = ['导入', '手动', '主动联系'] as const
export const INTENT_SOURCES = ['手动', 'AI'] as const
export const DEFAULT_COOP_TYPE = 'TK 视频'

export interface Creator {
  id: number
  phone: string
  name: string | null
  tkAccount: string | null
  followers: number | null
  country: string | null
  brand: string | null
  coopType: string | null
  stage: string
  stageUpdatedAt: number | null
  styleColor: string | null
  wishlistUrl: string | null
  orderNo: string | null
  /** 预计送达日期 YYYY-MM-DD */
  eta: string | null
  videoUrl: string | null
  /** 人工接管到期时间；在此之前不自动发消息 */
  takeoverUntil: number | null
  note: string | null
  blacklisted: boolean
  /** 从飞书表格导入的历史达人 */
  fromHistory: boolean
  /** 来源：导入 / 手动 / 主动联系 */
  source: string | null
  amazonUrl: string | null
  /** 合作政策（我填的一段文字） */
  policy: string | null
  videoReceivedAt: number | null
  /** 验证视频审核结果：通过 / 打回 */
  videoReview: string | null
  videoReviewNote: string | null
  formConfirmed: boolean
  intent: string | null
  intentProducts: string | null
  /** 再联系日期 YYYY-MM-DD */
  recontactOn: string | null
  intentSource: string | null
  intentReason: string | null
  intentUpdatedAt: number | null
  scammer: boolean
  blacklistReason: string | null
  /** 历史达人纳入自动流程的时刻 */
  enrolledAt: number | null
  /** 只拿到 LID、手机号还没换算出来：这时 phone 是 LID 对话标识（如 123@lid） */
  phonePending: boolean
  createdAt: number
  updatedAt: number | null
}

export interface CreatorRow {
  id: number
  phone: string
  name: string | null
  tk_account: string | null
  followers: number | null
  country: string | null
  brand: string | null
  coop_type: string | null
  stage: string
  stage_updated_at: number | null
  style_color: string | null
  wishlist_url: string | null
  order_no: string | null
  eta: string | null
  video_url: string | null
  takeover_until: number | null
  note: string | null
  blacklisted: number
  from_history: number
  source: string | null
  amazon_url: string | null
  policy: string | null
  video_received_at: number | null
  video_review: string | null
  video_review_note: string | null
  form_confirmed: number
  intent: string | null
  intent_products: string | null
  recontact_on: string | null
  intent_source: string | null
  intent_reason: string | null
  intent_updated_at: number | null
  scammer: number
  blacklist_reason: string | null
  enrolled_at: number | null
  phone_pending: number
  created_at: number
  updated_at: number | null
}

export const toCreator = (r: CreatorRow): Creator => ({
  id: r.id,
  phone: r.phone,
  name: r.name,
  tkAccount: r.tk_account,
  followers: r.followers,
  country: r.country,
  brand: r.brand,
  coopType: r.coop_type,
  stage: r.stage,
  stageUpdatedAt: r.stage_updated_at,
  styleColor: r.style_color,
  wishlistUrl: r.wishlist_url,
  orderNo: r.order_no,
  eta: r.eta,
  videoUrl: r.video_url,
  takeoverUntil: r.takeover_until,
  note: r.note,
  blacklisted: r.blacklisted === 1,
  fromHistory: r.from_history === 1,
  source: r.source,
  amazonUrl: r.amazon_url,
  policy: r.policy,
  videoReceivedAt: r.video_received_at,
  videoReview: r.video_review,
  videoReviewNote: r.video_review_note,
  formConfirmed: r.form_confirmed === 1,
  intent: r.intent,
  intentProducts: r.intent_products,
  recontactOn: r.recontact_on,
  intentSource: r.intent_source,
  intentReason: r.intent_reason,
  intentUpdatedAt: r.intent_updated_at,
  scammer: r.scammer === 1,
  blacklistReason: r.blacklist_reason,
  enrolledAt: r.enrolled_at,
  phonePending: r.phone_pending === 1,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const text = (max: number) => z.string().trim().max(max).nullable()
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD').nullable()
const ms = z.number().int().min(0).nullable()

/** 可编辑的字段（单个编辑和批量修改共用；IPC 入参也用它校验）。号码不能改。 */
export const creatorPatchSchema = z
  .object({
    name: text(100),
    tkAccount: text(100),
    followers: z.number().int().min(0).max(10_000_000_000).nullable(),
    country: text(60),
    brand: text(100),
    coopType: text(40),
    stage: z.string().trim().min(1).max(40),
    styleColor: text(200),
    wishlistUrl: text(1000),
    orderNo: text(100),
    eta: date,
    videoUrl: text(1000),
    takeoverUntil: ms,
    note: text(5000),
    blacklisted: z.boolean(),
    fromHistory: z.boolean(),
    source: text(20),
    amazonUrl: text(1000),
    policy: text(5000),
    videoReceivedAt: ms,
    videoReview: text(20),
    videoReviewNote: text(2000),
    formConfirmed: z.boolean(),
    intent: text(20),
    intentProducts: text(1000),
    recontactOn: date,
    intentSource: text(10),
    intentReason: text(2000),
    intentUpdatedAt: ms,
    scammer: z.boolean(),
    blacklistReason: text(1000),
    enrolledAt: ms
  })
  .partial()
  .strict()
export type CreatorPatch = z.infer<typeof creatorPatchSchema>

/**
 * 界面上「编辑资料」「批量修改」能改的字段：不含黑名单 / 骗子（黑名单只能通过「标记为骗子」产生）。
 */
export const editablePatchSchema = creatorPatchSchema.refine(
  (p) => p.blacklisted === undefined && p.scammer === undefined && p.blacklistReason === undefined,
  { error: '黑名单只能通过「标记为骗子」设置' }
)

/** 字段 → 列名 */
export const PATCH_COLUMNS: Record<keyof CreatorPatch, string> = {
  name: 'name',
  tkAccount: 'tk_account',
  followers: 'followers',
  country: 'country',
  brand: 'brand',
  coopType: 'coop_type',
  stage: 'stage',
  styleColor: 'style_color',
  wishlistUrl: 'wishlist_url',
  orderNo: 'order_no',
  eta: 'eta',
  videoUrl: 'video_url',
  takeoverUntil: 'takeover_until',
  note: 'note',
  blacklisted: 'blacklisted',
  fromHistory: 'from_history',
  source: 'source',
  amazonUrl: 'amazon_url',
  policy: 'policy',
  videoReceivedAt: 'video_received_at',
  videoReview: 'video_review',
  videoReviewNote: 'video_review_note',
  formConfirmed: 'form_confirmed',
  intent: 'intent',
  intentProducts: 'intent_products',
  recontactOn: 'recontact_on',
  intentSource: 'intent_source',
  intentReason: 'intent_reason',
  intentUpdatedAt: 'intent_updated_at',
  scammer: 'scammer',
  blacklistReason: 'blacklist_reason',
  enrolledAt: 'enrolled_at'
}

/** 存成 0 / 1 的字段 */
export const BOOLEAN_FIELDS: ReadonlySet<keyof CreatorPatch> = new Set(['blacklisted', 'fromHistory', 'formConfirmed', 'scammer'])

export const creatorFilterSchema = z
  .object({
    search: z.string().max(200).optional(),
    stages: z.array(z.string().max(40)).max(50).optional(),
    brands: z.array(z.string().max(100)).max(100).optional(),
    /** 品牌为空的达人（筛选「未设品牌」） */
    noBrand: z.boolean().optional(),
    blacklisted: z.boolean().optional(),
    fromHistory: z.boolean().optional(),
    scammer: z.boolean().optional(),
    /** 来源：outreach 主动建联（导入 / 手动，非历史）/ inbound 主动联系 / history 来自历史数据 */
    origin: z.enum(['outreach', 'inbound', 'history']).optional()
  })
  .strict()
export type CreatorFilter = z.infer<typeof creatorFilterSchema>
