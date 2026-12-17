/**
 * 发给 AI 之前遮盖聊天里的号码和邮箱。
 * 号码：数字之间可以夹空格、横线、括号、点、加号（如 +1 555-123-4567、(555) 123 4567、555.123.4567），
 * 去掉这些分隔符后有 8 位及以上数字的，整段换成「[号码]」。
 * 日期（2026-12-17、17.12.2026）、时间（10:30）、金额（$12345678、12345678.50、12345678 元）不遮盖。
 */

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g

/** 先保护起来、不参与号码判断的写法 */
const KEEP: RegExp[] = [
  // 日期：2026-12-17、2026.12.17、2026/12/17、17-12-2026、12/17/2026
  /\b\d{4}[-./]\d{1,2}[-./]\d{1,2}\b/g,
  /\b\d{1,2}[-./]\d{1,2}[-./]\d{4}\b/g,
  // 时间：10:30、10:30:00
  /\b\d{1,2}:\d{2}(?::\d{2})?\b/g,
  // 金额：货币符号在前，或货币单位在后，或只有一个小数点、两位小数
  /[$€£¥￥]\s?\d[\d,]*(?:\.\d+)?/g,
  /\b\d[\d,]*(?:\.\d+)?\s?(?:USD|usd|EUR|eur|GBP|gbp|RMB|rmb|CNY|cny|dollars?|美元|美金|元|块|欧元|英镑)/g,
  /(?<![\d.])\d+\.\d{2}(?![\d.])/g
]

/** 一段可能是号码的文字：数字开头，中间是数字或分隔符（空格后面必须紧跟数字、括号或加号） */
const CANDIDATE = /[+(]?\d(?:[\d().+-]|[ \t](?=[\d(+]))*/g

const MIN_DIGITS = 8

/** 占位符里不能有数字（不然会被当成号码） */
const tag = (i: number): string => `${String(i).replace(/\d/g, (d) => 'abcdefghij'[Number(d)] ?? '')}`

export function maskPrivate(text: string): string {
  const kept: string[] = []
  let s = text.replace(EMAIL, '[邮箱]')
  for (const re of KEEP) {
    s = s.replace(re, (m) => {
      kept.push(m)
      return tag(kept.length - 1)
    })
  }
  s = s.replace(CANDIDATE, (m) => {
    // 末尾的分隔符（句号、横线、右括号等）不算进号码
    const body = m.replace(/[^\d]+$/, '')
    const tail = m.slice(body.length)
    return body.replace(/\D/g, '').length >= MIN_DIGITS ? `[号码]${tail}` : m
  })
  return s.replace(/([a-j]+)/g, (_, k: string) => kept[Number(k.replace(/[a-j]/g, (ch) => String(ch.charCodeAt(0) - 97)))] ?? '')
}
