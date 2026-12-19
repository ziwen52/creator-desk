/**
 * AI 返回的格式（zod 校验）。输出不是合法 JSON 或不符合格式时由调用方重试 1 次，还不行按 needs_human 处理。
 */
import { type AiOutput, aiOutputSchema, type AiTrigger } from './model'

export { aiOutputSchema, type AiOutput }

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

/**
 * 解析并校验。reply 可以为 null（不适合对外发消息时）：阶段通知只有内部结果、跟进时 AI 认为这次不用发，都算正常结果。
 * trigger 保留给以后按触发区分校验。
 */
export function parseAiOutput(text: string, _trigger?: AiTrigger): ParseResult {
  let raw: unknown
  try {
    raw = extractJson(text)
  } catch (error) {
    return { ok: false, error: `不是合法 JSON：${error instanceof Error ? error.message : String(error)}` }
  }
  const r = aiOutputSchema.safeParse(raw)
  if (!r.success) return { ok: false, error: `不符合格式：${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('；').slice(0, 500)}` }
  const value = { ...r.data, reply: r.data.reply?.trim() ? r.data.reply.trim() : null }
  return { ok: true, value }
}

/** 阶段建议统一成数组 */
export const suggestionsOf = (o: AiOutput): string[] =>
  o.suggested_stage === null ? [] : (Array.isArray(o.suggested_stage) ? o.suggested_stage : [o.suggested_stage]).map((s) => s.trim()).filter(Boolean)

/** 发给模型的格式说明（固定，不能删） */
export const OUTPUT_FORMAT_DOC = `只输出一个 JSON 对象，不要输出任何其他文字，字段如下：
{
  "reply": string | null,            // 要发给对方的文字；不需要或不适合对外发消息时为 null
  "reply_language": string | null,   // 回复用的语言，如 en、es、zh
  "intent_note": string | null,      // 一句话意向备注，例如「愿意合作，想先看产品图」「想要其他颜色：蓝色」；只是记录
  "extracted": {
    "tk_account": string | null,           // 对方提供的 TikTok 账号
    "amazon_profile_url": string | null,   // 对方提供的亚马逊主页链接
    "recontact_date": string | null        // 建议「暂不感兴趣」时，对方说的再联系日期 YYYY-MM-DD（没说就 null）
  },
  "suggested_stage": string | string[] | null,   // 只能从「可以建议的阶段变化」里选，没有就 null
  "product_image_template_id": number | null,    // 要发的产品图片素材编号（只能从列表里选），没有就 null
  "involves_money_or_promise": boolean,  // 回复是否涉及金额或承诺
  "needs_human": boolean,                // 需要人来处理
  "needs_human_reason": string | null,
  "confidence": number                   // 0 到 1
}`
