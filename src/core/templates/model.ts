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
/** 单张图片最大字节数 */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024

/** 图片文件名（数据目录 images/ 下，内容哈希命名） */
export const imageNameSchema = z.string().regex(/^[0-9a-f]{16,64}\.(png|jpg|jpeg|webp|gif)$/)

const optText = (max: number) => z.string().trim().max(max).nullable().default(null)

/** 品牌里我能填的字段（保存时校验；品牌本身 = 这些字段 + 编号、提醒、时间） */
const brandFields = {
  name: z.string().trim().min(1, '品牌名称不能为空').max(100),
  tkAccount: optText(100),
  /** 标签，如 #xxx #yyy */
  hashtags: optText(500),
  /** 合作标注（广告披露），如 #ad #gifted */
  disclosure: optText(200),
  videoRequirements: optText(5000),
  /** 事实卡：产品卖点、材质、尺码等，回答达人问题时参考 */
  facts: optText(10_000),
  links: optText(2000),
  images: z.array(imageNameSchema).max(MAX_BRAND_IMAGES).default([])
}

export const brandInputSchema = z.object(brandFields).strict()
export type BrandInput = z.input<typeof brandInputSchema>
/** 界面提交的完整品牌资料（每项都填了） */
export type BrandFields = z.output<typeof brandInputSchema>

export const brandSchema = z.object({
  id: z.number().int(),
  ...brandFields,
  /** 广告披露提醒（只提醒，不阻止保存） */
  warnings: z.array(z.string()),
  createdAt: z.number(),
  updatedAt: z.number()
})
export type Brand = z.infer<typeof brandSchema>

/** 素材里我能填的字段（保存时校验；素材本身 = 这些字段 + 编号、时间） */
const templateFields = {
  name: z.string().trim().min(1, '素材名称不能为空').max(100),
  purpose: z.enum(PURPOSES),
  /** 适用阶段，空 = 全部（范例按这个挑给 AI 参考） */
  stages: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  /** 适用品牌（品牌名称），空 = 全部 */
  brands: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  /** 文字：产品图片素材有图片时可以不写；开场白和范例必须有文字（templateInputSchema 检查） */
  body: z.string().trim().max(5000),
  images: z.array(imageNameSchema).max(MAX_IMAGES).default([]),
  enabled: z.boolean().default(true)
}

export const templateInputSchema = z
  .object(templateFields)
  .strict()
  .refine((t) => t.body !== '' || (t.purpose === 'product_images' && t.images.length > 0), {
    error: (iss) => ((iss.input as { purpose?: string })?.purpose === 'product_images' ? '产品图片素材至少要有文字或一张图片' : '素材文字不能为空'),
    path: ['body']
  })
  .transform((t) => ({ ...t, stages: [...new Set(t.stages)] }))
export type TemplateInput = z.input<typeof templateInputSchema>
/** 界面提交的完整素材（每项都填了） */
export type TemplateFields = z.output<typeof templateInputSchema>

export const templateSchema = z.object({
  id: z.number().int(),
  /** 稳定编号 T1、T2……（删除后不复用） */
  code: z.string(),
  ...templateFields,
  createdAt: z.number(),
  updatedAt: z.number()
})
export type Template = z.infer<typeof templateSchema>

/** 从文档里解析出来、还没保存的素材（确认导入时整批提交回来，所以也要校验） */
export const importedTemplateSchema = z.object({
  category: z.string().max(200),
  name: z.string().max(200),
  purpose: z.enum(PURPOSES),
  /** 适用阶段（范例按这个挑给 AI 参考） */
  stages: z.array(z.string().max(40)).max(20),
  brands: z.array(z.string().max(100)).max(50),
  body: z.string().max(5000),
  note: z.string().max(5000),
  /** data URI，确认导入时才存成文件 */
  images: z.array(z.string().max(8 * 1024 * 1024)).max(MAX_IMAGES),
  enabled: z.boolean(),
  warnings: z.array(z.string()).max(50)
})
export type ImportedTemplate = z.infer<typeof importedTemplateSchema>

/** 「素材库」页需要的选项 */
export interface TemplatesMeta {
  variables: string[]
  defaultName: string
}

/** 链接白名单（填表链接、品牌链接） */
export const linkWhitelistSchema = z
  .array(
    z
      .object({
        /** 说明，如「报名表」「品牌主页」 */
        label: z.string().trim().max(100),
        /** 允许的链接前缀，如 https://forms.example.com/abc */
        url: z
          .string()
          .trim()
          .min(1)
          .max(1000)
          .regex(/^https?:\/\/[^\s/]+\.[^\s]+$/i, '链接要以 http:// 或 https:// 开头')
      })
      .strict()
  )
  .max(200)
export type LinkEntry = z.infer<typeof linkWhitelistSchema>[number]
