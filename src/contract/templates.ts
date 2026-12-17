/** 「素材库」页：素材、品牌、图片、链接白名单。 */
import { z } from 'zod'
import {
  brandInputSchema,
  imageNameSchema,
  importedTemplateSchema,
  linkWhitelistSchema,
  MAX_IMAGE_BYTES,
  templateInputSchema,
  type Brand,
  type ImportedTemplate,
  type LinkEntry,
  type Template,
  type TemplatesMeta
} from '../core/templates/model'
import { bytesSchema, optionalId, positiveId } from './common'
import { call, returns } from './define'

export const templatesContract = {
  templates: {
    list: call(z.tuple([]), returns<Template[]>()),
    meta: call(z.tuple([]), returns<TemplatesMeta>()),
    save: call(z.tuple([optionalId, templateInputSchema]), returns<Template>()),
    remove: call(z.tuple([positiveId]), returns<void>()),
    importDoc: call(
      z.tuple([z.string().min(1).max(255), bytesSchema(50 * 1024 * 1024)]),
      returns<{ items: ImportedTemplate[]; ignored: number; messages: string[] }>()
    ),
    importApply: call(z.tuple([z.array(importedTemplateSchema).max(2000)]), returns<{ imported: number; failed: { name: string; reason: string }[] }>())
  },
  brands: {
    list: call(z.tuple([]), returns<Brand[]>()),
    save: call(z.tuple([optionalId, brandInputSchema]), returns<Brand>()),
    remove: call(z.tuple([positiveId]), returns<void>())
  },
  images: {
    /** 保存图片，返回文件名 */
    save: call(z.tuple([bytesSchema(MAX_IMAGE_BYTES)]), returns<string>()),
    /** 图片 → data URI（预览用） */
    data: call(z.tuple([imageNameSchema]), returns<string>())
  },
  links: {
    get: call(z.tuple([]), returns<LinkEntry[]>()),
    save: call(z.tuple([linkWhitelistSchema]), returns<LinkEntry[]>())
  }
}
