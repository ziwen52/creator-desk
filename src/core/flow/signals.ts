/**
 * 只认「明确的信号」：链接、视频消息、明确的退订说法、设置里的关键词。不用关键词猜意图。
 */

/** 亚马逊个人主页：amazon.xx/shop/<名字>（店铺页）或 amazon.xx/gp/profile/<账号> */
const AMAZON_PROFILE = /https?:\/\/(?:www\.|smile\.)?amazon\.[a-z.]{2,10}\/(?:shop\/[A-Za-z0-9._-]+|gp\/profile\/[A-Za-z0-9._-]+)[^\s]*/i
/** TikTok 视频：tiktok.com/@x/video/<数字>、vm./vt.tiktok.com/<短码>、tiktok.com/t/<短码> */
const TK_VIDEO = /https?:\/\/(?:(?:www\.|m\.)?tiktok\.com\/@[A-Za-z0-9._]+\/video\/\d+|(?:vm|vt)\.tiktok\.com\/[A-Za-z0-9]+|(?:www\.)?tiktok\.com\/t\/[A-Za-z0-9]+)[^\s]*/i
/** TikTok 主页：tiktok.com/@用户名（后面不是 /video/） */
const TK_PROFILE = /https?:\/\/(?:www\.|m\.)?tiktok\.com\/@([A-Za-z0-9._]{2,24})(?!\/video)(?:[/?#][^\s]*)?(?=\s|$)/i
/** 单独写的 @用户名（前面是开头、空白或标点，不是邮箱或链接的一部分） */
const BARE_HANDLE = /(?:^|[\s(（:：,，"'“])@([A-Za-z0-9_][A-Za-z0-9._]{1,23})/

const trimDots = (s: string): string => s.replace(/\.+$/, '')

export function findAmazonProfile(text: string): string | null {
  const m = AMAZON_PROFILE.exec(text)
  return m ? trimDots(m[0]) : null
}

export function findTkVideo(text: string): string | null {
  const m = TK_VIDEO.exec(text)
  return m ? trimDots(m[0]) : null
}

/** TK 账号（统一写成 @用户名）；视频链接里的用户名不算 */
export function findTkAccount(text: string): string | null {
  const withoutVideos = text.replace(new RegExp(TK_VIDEO.source, 'gi'), ' ').replace(new RegExp(AMAZON_PROFILE.source, 'gi'), ' ')
  const link = TK_PROFILE.exec(withoutVideos)
  if (link) return `@${trimDots(link[1]!)}`
  const bare = BARE_HANDLE.exec(withoutVideos.replace(/https?:\/\/\S+/g, ' '))
  return bare ? `@${trimDots(bare[1]!)}` : null
}

/** 对方发来的是视频（WhatsApp 消息类型 video） */
export const isVideoMessage = (type: string): boolean => type === 'video'

/** 统一大小写、引号、空白，去掉首尾标点和表情 */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’`´]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    .trim()
}

const ASCII = /^[\x20-\x7e]+$/
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 文字里是否含这个说法：英文按整词匹配，中文按包含匹配 */
function containsPhrase(norm: string, phrase: string): boolean {
  const p = normalizeText(phrase)
  if (!p) return false
  if (!ASCII.test(p)) return norm.includes(p)
  return new RegExp(`(^|[^a-z0-9'])${escapeRe(p)}($|[^a-z0-9'])`).test(norm)
}

/**
 * 明确的退订说法。只有一个英文单词的说法（如 STOP、unsubscribe）必须是整条消息；
 * 多个词或中文的说法出现在消息里就算。「还有别的产品吗」这类不会命中。
 */
export function isUnsubscribe(text: string, phrases: readonly string[]): boolean {
  const norm = normalizeText(text)
  if (!norm) return false
  return phrases.some((raw) => {
    const p = normalizeText(raw)
    if (!p) return false
    if (ASCII.test(p) && !p.includes(' ')) return norm === p
    return containsPhrase(norm, p)
  })
}

/** 「收到了」类说法（设置里可编辑） */
export function mentionsReceived(text: string, keywords: readonly string[]): boolean {
  const norm = normalizeText(text)
  return norm !== '' && keywords.some((k) => containsPhrase(norm, k))
}
