import { z } from 'zod'

/**
 * 素材库（M4）：用途只保留三种——
 * - opener 开场白：固定文案，发给新号码，多条轮换；
 * - product_images 产品图片：文字 + 图片，AI 判断要发图时从这里取；
 * - example 范例：只给 AI 当参考，不会被 AI 直接发出；AI 关闭时按用途标签作为兜底发送（M3 的方式）。
 * 程序里不写任何业务话术。
 */
export const PURPOSES = ['opener', 'product_images', 'example'] as const
export type Purpose = (typeof PURPOSES)[number]
export const PURPOSE_LABELS: Record<Purpose, string> = { opener: '开场白', product_images: '产品图片', example: '范例' }

/** 范例的用途标签（M3 的旧用途迁移过来时保留原标签） */
export const EXAMPLE_TAGS = ['reply', 'followup', 'nudge', 'ask_info', 'ask_video', 'form_link', 'stage_notice', 'recontact'] as const
export type ExampleTag = (typeof EXAMPLE_TAGS)[number]
export const TAG_LABELS: Record<ExampleTag, string> = {
  reply: '回复',
  followup: '跟进',
  nudge: '停留提醒',
  ask_info: '索取资料',
  ask_video: '索取验证视频',
  form_link: '发送填表链接',
  stage_notice: '阶段通知',
  recontact: '再次联系'
}
/** 挑素材时用的「用途」：开场白、产品图片，或某个用途标签的范例 */
export type TemplateUse = 'opener' | 'product_images' | ExampleTag
export const isExampleTag = (v: string): v is ExampleTag => (EXAMPLE_TAGS as readonly string[]).includes(v)
export const MAX_ROUND = 9
export const MAX_IMAGES = 5
export const MAX_BRAND_IMAGES = 3

export function purposeName(use: TemplateUse, round: number | null): string {
  if (use === 'followup') return `第 ${round ?? 2} 轮跟进`
  return isExampleTag(use) ? TAG_LABELS[use] : PURPOSE_LABELS[use]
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
  /** 范例的用途标签（purpose = example 时必填） */
  tag: ExampleTag | null
  /** 跟进轮次（tag = followup 时 ≥ 2），其他为 null */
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
    tag: z.enum(EXAMPLE_TAGS).nullable().default(null),
    round: z.number().int().min(2).max(MAX_ROUND).nullable().default(null),
    stages: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    brands: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
    body: z.string().trim().min(1, '话术文字不能为空').max(5000),
    images: z.array(imageNameSchema).max(MAX_IMAGES).default([]),
    enabled: z.boolean().default(true)
  })
  .strict()
  .refine((t) => t.purpose !== 'example' || t.tag !== null, { error: '范例要选用途标签' })
  .transform((t) => {
    const tag = t.purpose === 'example' ? t.tag : null
    return { ...t, tag, round: tag === 'followup' ? (t.round ?? 2) : null }
  })
export type TemplateInput = z.input<typeof templateInputSchema>
