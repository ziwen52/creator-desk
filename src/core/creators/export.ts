import { toCsv } from './table'
import type { Creator } from './model'

const COLUMNS: [string, (c: Creator, fmt: (ms: number) => string) => string][] = [
  ['手机号', (c) => c.phone],
  ['名字', (c) => c.name ?? ''],
  ['TK 账号', (c) => c.tkAccount ?? ''],
  ['粉丝数', (c) => (c.followers === null ? '' : String(c.followers))],
  ['国家', (c) => c.country ?? ''],
  ['品牌', (c) => c.brand ?? ''],
  ['合作类型', (c) => c.coopType ?? ''],
  ['合作阶段', (c) => c.stage],
  ['阶段更新时间', (c, fmt) => (c.stageUpdatedAt === null ? '' : fmt(c.stageUpdatedAt))],
  ['意向备注', (c) => c.intentNote ?? ''],
  ['再联系日期', (c) => c.recontactOn ?? ''],
  ['款式颜色', (c) => c.styleColor ?? ''],
  ['心愿单链接', (c) => c.wishlistUrl ?? ''],
  ['我方订单号', (c) => c.orderNo ?? ''],
  ['预计送达', (c) => c.eta ?? ''],
  ['视频链接', (c) => c.videoUrl ?? ''],
  ['人工参与到期', (c, fmt) => (c.takeoverUntil === null ? '' : fmt(c.takeoverUntil))],
  ['黑名单', (c) => (c.blacklisted ? '是' : '')],
  ['来自历史数据', (c) => (c.fromHistory ? '是' : '')],
  ['备注', (c) => c.note ?? '']
]

/** 本地时间 YYYY-MM-DD HH:mm */
export function formatLocal(ms: number): string {
  const d = new Date(ms)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 达人列表 → CSV 文字（带 BOM，Excel 直接打开）。 */
export function creatorsToCsv(list: Creator[]): string {
  return toCsv([COLUMNS.map(([h]) => h), ...list.map((c) => COLUMNS.map(([, get]) => get(c, formatLocal)))])
}
