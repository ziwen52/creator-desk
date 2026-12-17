import { z } from 'zod'

/**
 * 合作阶段（顺序见 docs/architecture.md「流程引擎」）。合作准备中是「一个阶段 + 一张清单」，清单项的通过 / 打回 / 跳过和进入产品讲解都由我操作。
 * 「已收货」之后按合作类型分叉；暂不感兴趣 / 明确拒绝 / 不符合要求是结束状态。
 */
export const STAGES = [
  '未联系',
  '已建联',
  '沟通中',
  '合作准备中',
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

/** 合作清单的状态（打回后回到未收到 / 未填，原因记在备注里） */
export const RECEIVE_STATUSES = ['未收到', '待审核', '通过', '跳过'] as const
export type ReceiveStatus = (typeof RECEIVE_STATUSES)[number]
export const FORM_STATUSES = ['未填', '待核对', '通过', '跳过'] as const
export type FormStatus = (typeof FORM_STATUSES)[number]
/** 达人页按清单状态筛选 */
export const CHECKLIST_FILTERS = ['profile_review', 'video_review', 'form_review', 'any_review', 'missing', 'ready'] as const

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
  /** 人工参与到期时间：在此之前 AI 只写草稿、不自动发、不自动应用建议 */
  takeoverUntil: number | null
  /** 我最近一次手动发消息的时刻（跟进从这里重新计时） */
  engagedAt: number | null
  /** 暂停 AI（只能我点，直到我点恢复）：这位达人完全不调用 AI */
  aiPaused: boolean
  note: string | null
  blacklisted: boolean
  /** 从飞书表格导入的历史达人 */
  fromHistory: boolean
  /** 来源：导入 / 手动 / 主动联系 */
  source: string | null
  amazonUrl: string | null
  /** 合作政策（我填的一段文字） */
  policy: string | null
  /** 合作政策里我标了「可以告诉达人」的部分（AI 只能看到这部分） */
  policyShare: string | null
  /** TK 账号 / 亚马逊主页是 AI 提取的，待我确认 */
  tkAccountAi: boolean
  amazonUrlAi: boolean
  /** 合作清单：亚马逊主页 + TK 账号 */
  profileStatus: ReceiveStatus
  profileNote: string | null
  profileAt: number | null
  /** 合作政策最后一次填写的时间（填了 policy = 已定） */
  policyAt: number | null
  /** 合作清单：验证视频 */
  videoStatus: ReceiveStatus
  videoNote: string | null
  videoAt: number | null
  /** 合作清单：报名填表 */
  formStatus: FormStatus
  formNote: string | null
  formAt: number | null
  /** 意向备注：一句话（AI 写或我手改），只记录，不触发任何动作；想要其他产品时产品名也写在这里 */
  intentNote: string | null
  /** 再联系日期 YYYY-MM-DD */
  recontactOn: string | null
  /** 意向备注的来源：AI / 手动 */
  intentSource: string | null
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
  engaged_at: number | null
  ai_paused: number
  note: string | null
  blacklisted: number
  from_history: number
  source: string | null
  amazon_url: string | null
  policy: string | null
  policy_share: string | null
  tk_account_ai: number
  amazon_url_ai: number
  profile_status: ReceiveStatus
  profile_note: string | null
  profile_at: number | null
  policy_at: number | null
  video_status: ReceiveStatus
  video_note: string | null
  video_at: number | null
  form_status: FormStatus
  form_note: string | null
  form_at: number | null
  intent_note: string | null
  recontact_on: string | null
  intent_source: string | null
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
  engagedAt: r.engaged_at,
  aiPaused: r.ai_paused === 1,
  note: r.note,
  blacklisted: r.blacklisted === 1,
  fromHistory: r.from_history === 1,
  source: r.source,
  amazonUrl: r.amazon_url,
  policy: r.policy,
  policyShare: r.policy_share,
  tkAccountAi: r.tk_account_ai === 1,
  amazonUrlAi: r.amazon_url_ai === 1,
  profileStatus: r.profile_status,
  profileNote: r.profile_note,
  profileAt: r.profile_at,
  policyAt: r.policy_at,
  videoStatus: r.video_status,
  videoNote: r.video_note,
  videoAt: r.video_at,
  formStatus: r.form_status,
  formNote: r.form_note,
  formAt: r.form_at,
  intentNote: r.intent_note,
  recontactOn: r.recontact_on,
  intentSource: r.intent_source,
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
    engagedAt: ms,
    aiPaused: z.boolean(),
    note: text(5000),
    blacklisted: z.boolean(),
    fromHistory: z.boolean(),
    source: text(20),
    amazonUrl: text(1000),
    policy: text(5000),
    policyShare: text(5000),
    tkAccountAi: z.boolean(),
    amazonUrlAi: z.boolean(),
    profileStatus: z.enum(RECEIVE_STATUSES),
    profileNote: text(1000),
    profileAt: ms,
    policyAt: ms,
    videoStatus: z.enum(RECEIVE_STATUSES),
    videoNote: text(1000),
    videoAt: ms,
    formStatus: z.enum(FORM_STATUSES),
    formNote: text(1000),
    formAt: ms,
    intentNote: text(1000),
    recontactOn: date,
    intentSource: text(10),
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
  engagedAt: 'engaged_at',
  aiPaused: 'ai_paused',
  note: 'note',
  blacklisted: 'blacklisted',
  fromHistory: 'from_history',
  source: 'source',
  amazonUrl: 'amazon_url',
  policy: 'policy',
  policyShare: 'policy_share',
  tkAccountAi: 'tk_account_ai',
  amazonUrlAi: 'amazon_url_ai',
  profileStatus: 'profile_status',
  profileNote: 'profile_note',
  profileAt: 'profile_at',
  policyAt: 'policy_at',
  videoStatus: 'video_status',
  videoNote: 'video_note',
  videoAt: 'video_at',
  formStatus: 'form_status',
  formNote: 'form_note',
  formAt: 'form_at',
  intentNote: 'intent_note',
  recontactOn: 'recontact_on',
  intentSource: 'intent_source',
  intentUpdatedAt: 'intent_updated_at',
  scammer: 'scammer',
  blacklistReason: 'blacklist_reason',
  enrolledAt: 'enrolled_at'
}

/** 存成 0 / 1 的字段 */
export const BOOLEAN_FIELDS: ReadonlySet<keyof CreatorPatch> = new Set(['blacklisted', 'fromHistory', 'scammer', 'tkAccountAi', 'amazonUrlAi', 'aiPaused'])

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
    origin: z.enum(['outreach', 'inbound', 'history']).optional(),
    /** 合作清单：资料 / 视频 / 填表等我审核、任一项等我审核、还有缺项、都处理完了 */
    checklist: z.enum(CHECKLIST_FILTERS).optional()
  })
  .strict()
export type CreatorFilter = z.infer<typeof creatorFilterSchema>
