import { z } from 'zod'

/**
 * 素材库（M4）：用途只保留三种——
 * - opener 开场白：固定文案，发给新号码，多条轮换；
 * - product_images 产品图片：文字 + 图片，AI 判断要发图时从这里取；
 * - example 范例：只给 AI 当参考（按适用阶段挑，最多 5 条），软件永远不自动发范例。
 * 三种都可以在对话页「选素材发送」里由我手动选了发。程序里不写任何业务话术。
 */
export const PURPOSES = ['opener', 'product_images', 'example'] as const
export type Purpose = (typeof PURPOSES)[number]
export const PURPOSE_LABELS: Record<Purpose, string> = { opener: '开场白', product_images: '产品图片', example: '范例' }
export const MAX_IMAGES = 5
export const MAX_BRAND_IMAGES = 3

/** 图片文件名（数据目录 images/ 下，内容哈希命名） */
export const imageNameSchema = z.string().regex(/^[0-9a-f]{16,64}\.(png|jpg|jpeg|webp|gif)$/)

export interface Brand {
  id: number
  name: string
  tkAccount: string | null
  /** 标签，如 #xxx #yyy */
  hashtags: string | null
  /** 合作标注（广告披露），如 #ad #gifted */
  disclosure: string | null
  videoRequirements: string | null
  /** 事实卡：产品卖点、材质、尺码等，回答达人问题时参考 */
  facts: string | null
  links: string | null
  images: string[]
  /** 广告披露提醒（只提醒，不阻止保存） */
  warnings: string[]
  createdAt: number
  updatedAt: number
}

const optText = (max: number) => z.string().trim().max(max).nullable().default(null)

export const brandInputSchema = z
  .object({
    name: z.string().trim().min(1, '品牌名称不能为空').max(100),
    tkAccount: optText(100),
    hashtags: optText(500),
    disclosure: optText(200),
    videoRequirements: optText(5000),
    facts: optText(10_000),
    links: optText(2000),
    images: z.array(imageNameSchema).max(MAX_BRAND_IMAGES).default([])
  })
  .strict()
export type BrandInput = z.input<typeof brandInputSchema>

export interface Template {
  id: number
  /** 稳定编号 T1、T2……（删除后不复用） */
  code: string
  name: string
  purpose: Purpose
  /** 适用阶段，空 = 全部（范例按这个挑给 AI 参考） */
  stages: string[]
  /** 适用品牌（品牌名称），空 = 全部 */
  brands: string[]
  body: string
  images: string[]
  enabled: boolean
  createdAt: number
  updatedAt: number
}

export const templateInputSchema = z
  .object({
    name: z.string().trim().min(1, '素材名称不能为空').max(100),
    purpose: z.enum(PURPOSES),
    stages: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    brands: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
    body: z.string().trim().min(1, '素材文字不能为空').max(5000),
    images: z.array(imageNameSchema).max(MAX_IMAGES).default([]),
    enabled: z.boolean().default(true)
  })
  .strict()
  .transform((t) => ({ ...t, stages: [...new Set(t.stages)] }))
export type TemplateInput = z.input<typeof templateInputSchema>
