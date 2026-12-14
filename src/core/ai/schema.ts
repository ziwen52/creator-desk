/**
 * AI 返回的格式（zod 校验）。输出不是合法 JSON 或不符合格式时由调用方重试 1 次，还不行按 needs_human 处理。
 */
import { z } from 'zod'
import { INTENTS } from '../flow'
import type { AiTrigger } from './types'

const nullableText = (max: number) => z.string().trim().max(max).nullable()

export const aiOutputSchema = z.object({
  reply: z.string().max(5000).nullable(),
  reply_language: z.string().max(40).nullable().default(null),
  intent: z.enum(INTENTS),
  intent_reason: z.string().max(1000).default(''),
  extracted: z
    .object({
      tk_account: nullableText(200).default(null),
      amazon_profile_url: nullableText(1000).default(null),
      interested_product: nullableText(500).default(null),
      recontact_date: nullableText(20).default(null)
    })
    .default({ tk_account: null, amazon_profile_url: null, interested_product: null, recontact_date: null }),
  /** 一个，或几个（同时到了几项清单） */
  suggested_stage: z.union([z.string().max(40), z.array(z.string().max(40)).max(5)]).nullable().default(null),
  product_image_template_id: z.union([z.number().int(), z.string().regex(/^\d+$/).transform(Number)]).nullable().default(null),
  involves_money_or_promise: z.boolean(),
  needs_human: z.boolean(),
  needs_human_reason: z.string().max(1000).nullable().default(null),
  confidence: z.number().min(0).max(1)
})
export type AiOutput = z.infer<typeof aiOutputSchema>

/** 从模型输出里取出 JSON 对象（允许外面包了 ```json 代码块或前后有说明文字） */
export function extractJson(text: string): unknown {
  const t = text.trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(t)
  const candidate = fenced ? fenced[1]!.trim() : t
  try {
    return JSON.parse(candidate) as unknown
  } catch {
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start < 0 || end <= start) throw new Error('输出里没有 JSON 对象')
    return JSON.parse(candidate.slice(start, end + 1)) as unknown
  }
}

export type ParseResult = { ok: true; value: AiOutput } | { ok: false; error: string }

/** 解析并校验；回复以外的触发必须有 reply */
export function parseAiOutput(text: string, trigger: AiTrigger): ParseResult {
  let raw: unknown
  try {
    raw = extractJson(text)
  } catch (error) {
    return { ok: false, error: `不是合法 JSON：${error instanceof Error ? error.message : String(error)}` }
  }
  const r = aiOutputSchema.safeParse(raw)
  if (!r.success) return { ok: false, error: `不符合格式：${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('；').slice(0, 500)}` }
  const value = { ...r.data, reply: r.data.reply?.trim() ? r.data.reply.trim() : null }
  if (trigger !== 'reply' && value.reply === null) return { ok: false, error: '跟进 / 阶段通知 / 再次联系必须有 reply' }
  return { ok: true, value }
}

/** 阶段建议统一成数组 */
export const suggestionsOf = (o: AiOutput): string[] =>
  o.suggested_stage === null ? [] : (Array.isArray(o.suggested_stage) ? o.suggested_stage : [o.suggested_stage]).map((s) => s.trim()).filter(Boolean)

/** 发给模型的格式说明（固定，不能删） */
export const OUTPUT_FORMAT_DOC = `只输出一个 JSON 对象，不要输出任何其他文字，字段如下：
{
  "reply": string | null,            // 要发给达人的文字；「回复」触发不需要回复时可以为 null，其他触发必须有内容
  "reply_language": string | null,   // 回复用的语言，如 en、es、zh
  "intent": "有兴趣" | "犹豫" | "想要其他产品" | "暂不感兴趣" | "明确拒绝" | "无法判断",
  "intent_reason": string,           // 一句话理由
  "extracted": {
    "tk_account": string | null,           // 对方提供的 TikTok 账号
    "amazon_profile_url": string | null,   // 对方提供的亚马逊主页链接
    "interested_product": string | null,   // 对方想要的产品
    "recontact_date": string | null        // 对方说的再联系日期 YYYY-MM-DD
  },
  "suggested_stage": string | string[] | null,   // 只能从「可以建议的阶段变化」里选，没有就 null
  "product_image_template_id": number | null,    // 要发的产品图片素材编号（只能从列表里选），没有就 null
  "involves_money_or_promise": boolean,  // 回复是否涉及金额或承诺
  "needs_human": boolean,                // 需要人来处理
  "needs_human_reason": string | null,
  "confidence": number                   // 0 到 1
}`
