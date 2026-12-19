/**
 * 链接白名单（填表链接、品牌链接）：存在 settings 表的 templates.linkWhitelist，在「素材库」页管理。
 * AI 写的文字里出现白名单以外的链接时不自动发（见 ai 的拦截）。
 */
import type { Clock } from '../clock'
import { defineSetting, readValue, writeValue, type Db } from '../db'
import { linkWhitelistSchema, type LinkEntry } from './model'

export { linkWhitelistSchema, type LinkEntry }

/** 链接白名单在注册表里的登记 */
export const LINK_WHITELIST_SETTING = defineSetting<LinkEntry[]>({
  key: 'templates.linkWhitelist',
  page: 'templates',
  label: '链接白名单',
  description: 'AI 写的文字里出现白名单以外的链接时不自动发',
  schema: linkWhitelistSchema,
  defaultValue: []
})

export function getLinkWhitelist(db: Db): LinkEntry[] {
  return readValue(db, LINK_WHITELIST_SETTING)
}

export function saveLinkWhitelist(db: Db, clock: Clock, list: LinkEntry[]): LinkEntry[] {
  return writeValue(db, clock, LINK_WHITELIST_SETTING, list)
}
