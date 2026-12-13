import { z } from 'zod'

/**
 * 用途：开场白 / 第 N 轮跟进（N ≥ 2）/ 停留提醒 / 索取资料 / 索取验证视频 / 发送填表链接 / 产品图片 / 再次联系。
 * 流程引擎按用途挑话术，程序里不写任何业务话术。
 */
export const PURPOSES = ['opener', 'followup', 'nudge', 'ask_info', 'ask_video', 'form_link', 'product_images', 'recontact'] as const
export type Purpose = (typeof PURPOSES)[number]
export const PURPOSE_LABELS: Record<Purpose, string> = {
  opener: '开场白',
  followup: '跟进',
  nudge: '停留提醒',
  ask_info: '索取资料',
  ask_video: '索取验证视频',
  form_link: '发送填表链接',
  product_images: '产品图片',
  recontact: '再次联系'
}
export const MAX_ROUND = 9
export const MAX_IMAGES = 5
export const MAX_BRAND_IMAGES = 3

export function purposeName(purpose: Purpose, round: number | null): string {
  return purpose === 'followup' ? `第 ${round ?? 2} 轮跟进` : PURPOSE_LABELS[purpose]
}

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
  /** 跟进轮次（purpose = followup 时 ≥ 2），其他为 null */
  round: number | null
  /** 适用阶段，空 = 全部 */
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
    name: z.string().trim().min(1, '话术名称不能为空').max(100),
    purpose: z.enum(PURPOSES),
    round: z.number().int().min(2).max(MAX_ROUND).nullable().default(null),
    stages: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    brands: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
    body: z.string().trim().min(1, '话术文字不能为空').max(5000),
    images: z.array(imageNameSchema).max(MAX_IMAGES).default([]),
    enabled: z.boolean().default(true)
  })
  .strict()
  .transform((t) => ({ ...t, round: t.purpose === 'followup' ? (t.round ?? 2) : null }))
export type TemplateInput = z.input<typeof templateInputSchema>
