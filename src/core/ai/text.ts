/** 文字工具：链接、相似度、改动程度、粗略的语言判断、格式校验。 */

/** 文字里的链接（http(s)://…、www.…、裸域名带路径） */
export function findLinks(text: string): string[] {
  const out = new Set<string>()
  const re = /\b(?:https?:\/\/[^\s<>"'）)\]]+|www\.[^\s<>"'）)\]]+|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|me|ly|link|app|shop|store|info|xyz|gl|gg|to|cc|us|uk|de|fr|es|it|cn|page|site|online|bio)(?:\/[^\s<>"'）)\]]*)?)/gi
  for (const m of text.matchAll(re)) out.add(m[0].replace(/[.,;:!?。，；！？]+$/, ''))
  return [...out]
}

const normUrl = (u: string): string =>
  u
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/+$/, '')

/** 链接是否在白名单里（白名单项是前缀） */
export function linkAllowed(link: string, whitelist: readonly string[]): boolean {
  const l = normUrl(link)
  return whitelist.some((w) => {
    const p = normUrl(w)
    return p !== '' && (l === p || l.startsWith(`${p}/`) || l.startsWith(`${p}?`) || l.startsWith(`${p}#`) || (p.includes('/') && l.startsWith(p)))
  })
}

const norm = (s: string): string => s.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>()
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2)
    m.set(g, (m.get(g) ?? 0) + 1)
  }
  return m
}

/** 相似度 0–1（字符二元组的 Dice 系数，忽略空白和标点） */
export function similarity(a: string, b: string): number {
  const x = norm(a)
  const y = norm(b)
  if (x === y) return 1
  if (x.length < 2 || y.length < 2) return 0
  const bx = bigrams(x)
  const by = bigrams(y)
  let inter = 0
  for (const [g, n] of bx) inter += Math.min(n, by.get(g) ?? 0)
  return (2 * inter) / (x.length - 1 + (y.length - 1))
}

/** 改动程度 0–1：编辑距离 / 较长的长度 */
export function editRatio(before: string, after: string): number {
  const a = [...before]
  const b = [...after]
  if (a.length === 0 && b.length === 0) return 0
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return Math.round((prev[b.length]! / Math.max(a.length, b.length)) * 1000) / 1000
}

/** 小改：改动程度不超过这个值算「采纳」 */
export const SMALL_EDIT = 0.2

/** 粗略判断文字的语言（只用来比较两段文字是不是同一种语言） */
export function guessLanguage(text: string): string | null {
  const t = text.replace(/https?:\/\/\S+/g, '')
  if (/[぀-ヿ]/.test(t)) return 'ja'
  if (/[가-힯]/.test(t)) return 'ko'
  if (/[一-鿿]/.test(t)) return 'zh'
  if (/[؀-ۿ]/.test(t)) return 'ar'
  if (/[Ѐ-ӿ]/.test(t)) return 'ru'
  if (/[฀-๿]/.test(t)) return 'th'
  const words = t.toLowerCase().match(/[a-zà-ÿ]+/g) ?? []
  if (words.length < 3) return null
  const score = (list: string[]): number => words.filter((w) => list.includes(w)).length
  const langs: [string, string[]][] = [
    ['en', ['the', 'and', 'you', 'is', 'to', 'for', 'thanks', 'thank', 'i', 'it', 'yes', 'hi', 'my', 'please', 'will']],
    ['es', ['el', 'la', 'que', 'y', 'de', 'gracias', 'hola', 'por', 'para', 'es', 'sí', 'si', 'mi', 'con']],
    ['pt', ['obrigado', 'obrigada', 'olá', 'você', 'não', 'sim', 'para', 'com', 'meu', 'que', 'é']],
    ['fr', ['le', 'la', 'et', 'merci', 'bonjour', 'je', 'vous', 'oui', 'pour', 'avec', 'est']],
    ['de', ['und', 'der', 'die', 'das', 'danke', 'ich', 'sie', 'ja', 'mit', 'ist', 'hallo']]
  ]
  const best = langs.map(([l, list]) => [l, score(list)] as const).sort((a, b) => b[1] - a[1])[0]!
  return best[1] > 0 ? best[0] : null
}

/** TikTok 账号格式：可带 @，字母数字下划线点，2–24 位 */
export function validTkAccount(v: string | null): string | null {
  if (!v) return null
  const t = v.trim().replace(/^https?:\/\/(www\.)?tiktok\.com\/@/i, '@').replace(/[/?#].*$/, '')
  const m = /^@?([A-Za-z0-9._]{2,24})$/.exec(t)
  return m ? `@${m[1]}` : null
}

/** 亚马逊主页链接格式：https://www.amazon.<域名>/shop/… 或 /gp/profile/… */
export function validAmazonUrl(v: string | null): string | null {
  if (!v) return null
  const t = v.trim()
  return /^https:\/\/(www\.)?amazon\.[a-z.]{2,8}\/(shop\/[A-Za-z0-9._-]+|gp\/profile\/[A-Za-z0-9._-]+)([/?#]\S*)?$/i.test(t) ? t : null
}

/** 日期 YYYY-MM-DD */
export const validDate = (v: string | null): string | null => (v && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null)
