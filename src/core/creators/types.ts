import { z } from 'zod'

/** 合作阶段：依次推进；「不感兴趣」「不符合要求」是结束状态。 */
export const STAGES = [
  '未联系',
  '已建联',
  '有意向',
  '已确认',
  '待寄样',
  '已寄样',
  '已收货',
  '视频已发布',
  '已完成',
  '不感兴趣',
  '不符合要求'
] as const
export type Stage = (typeof STAGES)[number]
export const FIRST_STAGE: Stage = '未联系'

export const COOP_TYPES = ['TK 视频', 'TK 直播', '其他'] as const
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
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const text = (max: number) => z.string().trim().max(max).nullable()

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
    eta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD').nullable(),
    videoUrl: text(1000),
    takeoverUntil: z.number().int().min(0).nullable(),
    note: text(5000),
    blacklisted: z.boolean(),
    fromHistory: z.boolean()
  })
  .partial()
  .strict()
export type CreatorPatch = z.infer<typeof creatorPatchSchema>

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
  fromHistory: 'from_history'
}

export const creatorFilterSchema = z
  .object({
    search: z.string().max(200).optional(),
    stages: z.array(z.string().max(40)).max(50).optional(),
    brands: z.array(z.string().max(100)).max(100).optional(),
    /** 品牌为空的达人（筛选「未设品牌」） */
    noBrand: z.boolean().optional(),
    blacklisted: z.boolean().optional()
  })
  .strict()
export type CreatorFilter = z.infer<typeof creatorFilterSchema>
