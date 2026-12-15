/**
 * 拦截：只拦这些，命中任何一条就不自动发，降为草稿并显示原因。程序不改写文字，只决定能不能自动发出。
 * 只有这五条：AI 自己标了需要人工、置信度低于阈值、AI 自己标了涉及金额或承诺、白名单以外的链接、和我方最近 3 条几乎一样（防复读）。
 * 软件不用关键词检查内容：措辞和底线交给 AI（内容底线），审核在我。
 */
import type { AiOutput } from './schema'
import type { AiSettings } from './settings'
import { findLinks, linkAllowed, similarity } from './text'

export const REPEAT_SIMILARITY = 0.9

export interface InterceptInput {
  text: string
  output: AiOutput
  settings: AiSettings
  /** 链接白名单（前缀） */
  whitelist: readonly string[]
  /** 我方最近 3 条消息 */
  recentOutgoing: readonly string[]
}

export function intercept(i: InterceptInput): string[] {
  const out: string[] = []
  const { output: o, settings: s, text } = i
  if (o.needs_human) out.push(`AI 认为需要人工处理${o.needs_human_reason ? `：${o.needs_human_reason}` : ''}`)
  if (o.confidence < s.confidenceThreshold) out.push(`置信度 ${o.confidence} 低于阈值 ${s.confidenceThreshold}`)
  if (o.involves_money_or_promise) out.push('AI 判断涉及金额或承诺')
  const bad = findLinks(text).filter((l) => !linkAllowed(l, i.whitelist))
  if (bad.length > 0) out.push(`有白名单以外的链接：${bad.join('、')}`)
  const same = i.recentOutgoing.find((m) => similarity(m, text) >= REPEAT_SIMILARITY)
  if (same !== undefined) out.push('和我方最近 3 条消息之一几乎一样（防止复读）')

  return out
}
