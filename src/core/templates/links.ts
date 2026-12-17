/**
 * 链接白名单（填表链接、品牌链接）：存在 settings 表的 templates.linkWhitelist，在「素材库」页管理。
 * AI 写的文字里出现白名单以外的链接时不自动发（见 ai 的拦截）。
 */
import type { Clock } from '../clock'
import { getSetting, setSetting, type Db } from '../db'
import { linkWhitelistSchema, type LinkEntry } from './model'

export { linkWhitelistSchema, type LinkEntry }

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
