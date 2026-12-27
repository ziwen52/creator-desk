import { z } from 'zod'

import type { Stage } from '../stages'

export { FIRST_STAGE, STAGES, type Stage } from '../stages'

/** 合作类型：未定 / TK 视频（收货后发视频）/ 私下反馈（收货后私下反馈）。没填的一律是「未定」（写入时统一）。 */
export const COOP_TYPES = ['未定', 'TK 视频', '私下反馈'] as const
export const CREATOR_SOURCES = ['导入', '手动', '主动联系'] as const
export const INTENT_SOURCES = ['手动', 'AI'] as const
export const DEFAULT_COOP_TYPE = '未定'
/** 还没定合作类型 */
export const isCoopUndecided = (coopType: string | null): boolean => !coopType?.trim() || coopType === DEFAULT_COOP_TYPE

/** 合作清单的状态（打回后回到未收到 / 未填，原因记在备注里） */
export const RECEIVE_STATUSES = ['未收到', '待审核', '通过', '跳过'] as const
export type ReceiveStatus = (typeof RECEIVE_STATUSES)[number]
export const FORM_STATUSES = ['未填', '待核对', '通过', '跳过'] as const
export type FormStatus = (typeof FORM_STATUSES)[number]
/** 达人页按清单状态筛选 */
export const CHECKLIST_FILTERS = ['amazon_review', 'tk_review', 'video_review', 'form_review', 'any_review', 'missing', 'ready'] as const

const text = (max: number) => z.string().trim().max(max).nullable()
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD').nullable()
const ms = z.number().int().min(0).nullable()

/**
 * 达人：只在这里定义一次。类型、IPC 入参校验（可编辑字段）、数据库列名（字段名转蛇形）、0 / 1 列（布尔字段）都由它推出。
 * 加字段：这里加一行 + 一个迁移（列名用字段名的蛇形写法）。
 */
export const creatorSchema = z.object({
  id: z.number().int(),
  phone: z.string(),
  name: text(100),
  tkAccount: text(100),
  followers: z.number().int().min(0).max(10_000_000_000).nullable(),
  country: text(60),
  brand: text(100),
  coopType: text(40),
  stage: z.string().trim().min(1).max(40),
  stageUpdatedAt: ms,
  styleColor: text(200),
  wishlistUrl: text(1000),
  orderNo: text(100),
  /** 预计送达日期 YYYY-MM-DD */
  eta: date,
  videoUrl: text(1000),
  /** 人工参与到期时间：在此之前 AI 只写草稿、不自动发、不自动应用建议 */
  takeoverUntil: ms,
  /** 我最近一次手动发消息的时刻（跟进从这里重新计时） */
  engagedAt: ms,
  /** 暂停 AI（只能我点，直到我点恢复）：这位达人完全不调用 AI */
  aiPaused: z.boolean(),
  note: text(5000),
  blacklisted: z.boolean(),
  /** 从飞书表格导入的历史达人 */
  fromHistory: z.boolean(),
  /** 来源：导入 / 手动 / 主动联系 */
  source: text(20),
  amazonUrl: text(1000),
  /** 合作政策（我填的一段文字） */
  policy: text(5000),
  /** 合作政策里我标了「可以告诉达人」的部分（AI 只能看到这部分） */
  policyShare: text(5000),
  /** TK 账号 / 亚马逊主页是 AI 提取的，待我确认 */
  tkAccountAi: z.boolean(),
  amazonUrlAi: z.boolean(),
  /** 合作清单：亚马逊主页 */
  amazonStatus: z.enum(RECEIVE_STATUSES),
  amazonNote: text(1000),
  amazonAt: ms,
  /** 合作清单：TK 账号 */
  tkStatus: z.enum(RECEIVE_STATUSES),
  tkNote: text(1000),
  tkAt: ms,
  /** 合作政策最后一次填写的时间（填了 policy = 已定） */
  policyAt: ms,
  /** 合作清单：验证视频 */
  videoStatus: z.enum(RECEIVE_STATUSES),
  videoNote: text(1000),
  videoAt: ms,
  /** 合作清单：报名填表 */
  formStatus: z.enum(FORM_STATUSES),
  formNote: text(1000),
  formAt: ms,
  /** 意向备注：一句话（AI 写或我手改），只记录，不触发任何动作；想要其他产品时产品名也写在这里 */
  intentNote: text(1000),
  /** 再联系日期 YYYY-MM-DD */
  recontactOn: date,
  /** 意向备注的来源：AI / 手动 */
  intentSource: text(10),
  intentUpdatedAt: ms,
  scammer: z.boolean(),
  blacklistReason: text(1000),
  /** 历史达人纳入自动流程的时刻 */
  enrolledAt: ms,
  /** 只拿到 LID、手机号还没换算出来：这时 phone 是 LID 对话标识（如 123@lid） */
  phonePending: z.boolean(),
  createdAt: z.number(),
  updatedAt: z.number().nullable()
})
export type Creator = z.infer<typeof creatorSchema>

/** 不能通过修改资料改的字段：编号、号码（号码不能改）、由程序维护的时间和标记 */
const READONLY_FIELDS = { id: true, phone: true, stageUpdatedAt: true, phonePending: true, createdAt: true, updatedAt: true } as const

/** 可编辑的字段（单个编辑和批量修改共用；IPC 入参也用它校验）。 */
export const creatorPatchSchema = creatorSchema.omit(READONLY_FIELDS).partial().strict()
export type CreatorPatch = z.infer<typeof creatorPatchSchema>

/** 字段名 → 列名（蛇形） */
const toColumn = (field: string): string => field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)

/** 全部字段 → 列名 */
export const CREATOR_COLUMNS: Readonly<Record<keyof Creator, string>> = Object.fromEntries(
  Object.keys(creatorSchema.shape).map((k) => [k, toColumn(k)])
) as Record<keyof Creator, string>

/** 可编辑字段 → 列名 */
export const PATCH_COLUMNS: Readonly<Record<keyof CreatorPatch, string>> = CREATOR_COLUMNS

/** 存成 0 / 1 的字段（schema 里是布尔的字段） */
export const BOOLEAN_FIELDS: ReadonlySet<string> = new Set(
  Object.entries(creatorSchema.shape)
    .filter(([, v]) => v instanceof z.ZodBoolean)
    .map(([k]) => k)
)

/** 数据库的一行（列名 → 值） */
export type CreatorRow = Record<string, unknown>

export function toCreator(r: CreatorRow): Creator {
  const out: Record<string, unknown> = {}
  for (const [field, column] of Object.entries(CREATOR_COLUMNS)) {
    const v = r[column]
    out[field] = BOOLEAN_FIELDS.has(field) ? v === 1 : v
  }
  return out as Creator
}

/**
 * 界面上「编辑资料」「批量修改」能改的字段：不含黑名单 / 骗子（黑名单只能通过「标记为骗子」产生）。
 */
export const editablePatchSchema = creatorPatchSchema.refine(
  (p) => p.blacklisted === undefined && p.scammer === undefined && p.blacklistReason === undefined,
  { error: '黑名单只能通过「标记为骗子」设置' }
)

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
    /** 合作清单：亚马逊主页 / TK 账号 / 视频 / 填表等我审核、任一项等我审核、还有缺项、都处理完了 */
    checklist: z.enum(CHECKLIST_FILTERS).optional()
  })
  .strict()
export type CreatorFilter = z.infer<typeof creatorFilterSchema>

/** 导入时可以映射到的列 */
export const IMPORT_FIELDS = [
  'ignore',
  'phone',
  'name',
  'tkAccount',
  'followers',
  'country',
  'brand',
  'coopType',
  'stage',
  'note',
  'historyStatus',
  'historyIntent',
  'historyStage'
] as const
export type ImportField = (typeof IMPORT_FIELDS)[number]

export const IMPORT_FIELD_LABELS: Record<ImportField, string> = {
  ignore: '不导入',
  phone: '手机号',
  name: '名字',
  tkAccount: 'TK 账号',
  followers: '粉丝数',
  country: '国家',
  brand: '品牌',
  coopType: '合作类型',
  stage: '合作阶段',
  note: '备注',
  historyStatus: '历史状态（飞书「状态」）',
  historyIntent: '意向（写进意向备注）',
  historyStage: '历史阶段（飞书「阶段」）'
}

export const mappingSchema = z.array(z.enum(IMPORT_FIELDS)).max(200)
export type Mapping = ImportField[]

export type RowStatus = 'new' | 'invalid' | 'duplicate' | 'exists'

export interface PreviewRow {
  /** 文件里的行号（表头是第 1 行） */
  line: number
  rawPhone: string
  phone: string
  /** 号码的提示：「已补 +1」、按国家区号解析无效、有歧义（warning 为 true 时标黄，可以在预览里改号码） */
  phoneNote: string
  phoneWarning: boolean
  status: RowStatus
  reason: string
  fields: CreatorPatch
  /** 得出的合作阶段；需要用户选时为 null */
  stage: Stage | null
  /** 对不上的历史值（标黄） */
  unknown: string | null
}

export interface ImportPreview {
  history: boolean
  rows: PreviewRow[]
  counts: Record<RowStatus, number> & { needsStage: number; phoneWarnings: number }
  /** 被识别为收件地址、不会导入的列 */
  addressColumns: string[]
}

const MAX_FILE_BYTES = 20 * 1024 * 1024

/** 一批达人编号 */
export const creatorIdsSchema = z.array(z.number().int().positive()).min(1).max(100_000)
/** 导入的二维表 */
export const importTableSchema = z.array(z.array(z.string().max(10_000)).max(300)).max(100_000)
export const countryCodeSchema = z.string().regex(/^\d{0,4}$/, '国家区号只能是 1~4 位数字')
/** 导入来源：粘贴的文字或选择的文件 */
export const importSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('paste'), text: z.string().max(10 * 1024 * 1024) }),
  z.object({
    kind: z.literal('file'),
    name: z.string().min(1).max(255),
    bytes: z.custom<Uint8Array>((b) => b instanceof Uint8Array).refine((b) => b.length <= MAX_FILE_BYTES, '文件超过 20MB')
  })
])
export type ImportSource = z.infer<typeof importSourceSchema>
/** 需要我选阶段的行：行号 → 阶段 */
export const stageChoicesSchema = z.record(z.string().regex(/^\d+$/), z.string().max(40)).transform((r) =>
  Object.fromEntries(Object.entries(r).map(([k, v]) => [Number(k), v]))
)

/** 解析出的表格和猜出的列映射 */
export interface ImportTable {
  table: string[][]
  mapping: ImportField[]
}

/** 「达人」页需要的选项 */
export interface CreatorsMeta {
  stages: string[]
  coopTypes: string[]
  brands: string[]
  importFields: { value: ImportField; label: string }[]
  defaultCountryCode: string
}
