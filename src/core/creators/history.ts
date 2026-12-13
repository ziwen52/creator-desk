/**
 * 飞书表格（插件时期的达人数据）的「状态 / 阶段」→ 合作阶段。
 * 规则（拒绝类最优先，其次看「阶段」列，最后看「状态」列）：
 * - 状态为已拒绝，或阶段为已流失 → 明确拒绝，并加入黑名单
 * - 阶段：已回复 → 已回复；已报价 → 待下单；已寄样 → 已寄样；已成交 → 已完成
 * - 阶段为空时看状态：已发送 / 待跟进 / 已结束-无回复 → 已建联；已回复 → 已回复；
 *   待发送 / 跳过 → 未联系；失败 → 未联系，并在备注写「历史发送失败」
 * - 其他对不上的值：unknown，预览里标黄，由用户选。
 */
import type { Stage } from './types'

export interface HistoryInput {
  status: string
  stage: string
  intent: string
}

export interface HistoryResult {
  /** 得出的合作阶段；对不上时为 null（需要用户选） */
  stage: Stage | null
  blacklist: boolean
  /** 要写进备注的几行 */
  notes: string[]
  /** 对不上的原始值（说明用） */
  unknown: string | null
}

const BY_STAGE: Record<string, Stage> = { 已回复: '已回复', 已报价: '待下单', 已寄样: '已寄样', 已成交: '已完成' }
const BY_STATUS: Record<string, Stage> = {
  已发送: '已建联',
  待跟进: '已建联',
  '已结束-无回复': '已建联',
  已回复: '已回复',
  待发送: '未联系',
  跳过: '未联系',
  失败: '未联系'
}

/** 统一各种横杠和空白，便于对照（「已结束 — 无回复」也能认出来）。 */
export function normalizeHistoryValue(v: string): string {
  return v
    .replace(/[​-‏﻿]/g, '')
    .replace(/\s+/g, '')
    .replace(/[‐-―－~～_]/g, '-')
    .replace(/-+/g, '-')
}

export function historyStage(input: HistoryInput): HistoryResult {
  const status = normalizeHistoryValue(input.status)
  const stage = normalizeHistoryValue(input.stage)
  const intent = input.intent.trim()
  const notes: string[] = []
  if (intent) notes.push(`历史意向：${intent}`)
  if (input.status.trim()) notes.push(`历史状态：${input.status.trim()}`)
  if (input.stage.trim()) notes.push(`历史阶段：${input.stage.trim()}`)

  if (status === '已拒绝' || stage === '已流失') return { stage: '明确拒绝', blacklist: true, notes, unknown: null }
  if (stage) {
    const s = BY_STAGE[stage]
    return s ? { stage: s, blacklist: false, notes, unknown: null } : { stage: null, blacklist: false, notes, unknown: `阶段「${input.stage.trim()}」` }
  }
  if (!status) return { stage: '未联系', blacklist: false, notes, unknown: null }
  const s = BY_STATUS[status]
  if (!s) return { stage: null, blacklist: false, notes, unknown: `状态「${input.status.trim()}」` }
  if (status === '失败') notes.unshift('历史发送失败')
  return { stage: s, blacklist: false, notes, unknown: null }
}
