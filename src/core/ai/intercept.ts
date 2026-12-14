/**
 * 拦截：只拦这些，命中任何一条就不自动发，降为草稿并显示原因。程序不改写文字，只决定能不能自动发出。
 * 固定拦截：needs_human、置信度低于阈值、涉及金额或承诺、白名单以外的链接、和我方最近 3 条几乎一样（防复读）。
 * 可选检查（默认全部关闭，我打开的才检查）：金额 / 货币、评价打星、退款返现报销、事实卡外的数字、超长、语言不一致；以及拦截词表。
 */
import type { AiOutput } from './schema'
import type { AiSettings } from './settings'
import { findLinks, guessLanguage, linkAllowed, similarity } from './text'

export const REPEAT_SIMILARITY = 0.9

export interface InterceptInput {
  text: string
  output: AiOutput
  settings: AiSettings
  /** 链接白名单（前缀） */
  whitelist: readonly string[]
  /** 我方最近 3 条消息 */
  recentOutgoing: readonly string[]
  /** 事实卡文字（可选检查「事实卡里没有的数字」用） */
  facts: string
  /** 对方最近一条文字（可选检查「语言不一致」用） */
  lastIncoming: string | null
}

const MONEY = /[$€£¥₹₱₩₦]|\b(usd|eur|gbp|dollars?|bucks|euros?|pesos?|price|cost|paid|pay|payment|commission|fee|budget)\b|价格|多少钱|费用|佣金|报酬|美元|元\b/i
const REVIEW = /\breviews?\b|\brating\b|\bstars?\b|好评|评价|打星|星评|晒单/i
const REFUND = /refund|cash\s*back|reimburse|rebate|money back|退款|返现|返钱|报销/i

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

  const c = s.optionalChecks
  if (c.money && MONEY.test(text)) out.push('可选检查：出现金额 / 价格 / 货币')
  if (c.review && REVIEW.test(text)) out.push('可选检查：提到评价或打星')
  if (c.refund && REFUND.test(text)) out.push('可选检查：提到退款 / 返现 / 报销')
  if (c.unknownNumbers) {
    const known = new Set(i.facts.match(/\d+(?:[.,]\d+)?/g) ?? [])
    const unknown = (text.replace(/https?:\/\/\S+/g, '').match(/\d+(?:[.,]\d+)?/g) ?? []).filter((n) => !known.has(n))
    if (unknown.length > 0) out.push(`可选检查：事实卡里没有的数字 ${[...new Set(unknown)].join('、')}`)
  }
  if (c.length && [...text].length > s.maxLength) out.push(`可选检查：超过长度上限 ${s.maxLength} 字`)
  if (c.language && i.lastIncoming) {
    const theirs = guessLanguage(i.lastIncoming)
    const mine = guessLanguage(text)
    if (theirs && mine && theirs !== mine) out.push(`可选检查：语言和对方不一致（对方 ${theirs}，回复 ${mine}）`)
  }
  const hits = s.blockWords.filter((w) => text.toLowerCase().includes(w.toLowerCase()))
  if (hits.length > 0) out.push(`拦截词：${hits.join('、')}`)
  return out
}
