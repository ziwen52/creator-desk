/**
 * 链接白名单（填表链接、品牌链接）：存在 settings 表的 templates.linkWhitelist，在「素材库」页管理。
 * AI 写的文字里出现白名单以外的链接时不自动发（见 ai 的拦截）。
 */
import { z } from 'zod'
import type { Clock } from '../clock'
import { getSetting, setSetting, type Db } from '../db'

export interface LinkEntry {
  /** 说明，如「报名表」「品牌主页」 */
  label: string
  /** 允许的链接前缀，如 https://forms.example.com/abc */
  url: string
}

export const linkWhitelistSchema = z
  .array(
    z
      .object({
        label: z.string().trim().max(100),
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

const KEY = 'templates.linkWhitelist'

export function getLinkWhitelist(db: Db): LinkEntry[] {
  const parsed = linkWhitelistSchema.safeParse(getSetting(db, KEY) ?? [])
  return parsed.success ? parsed.data : []
}

export function saveLinkWhitelist(db: Db, clock: Clock, list: LinkEntry[]): LinkEntry[] {
  const v = linkWhitelistSchema.parse(list)
  setSetting(db, clock, KEY, v)
  return v
}
