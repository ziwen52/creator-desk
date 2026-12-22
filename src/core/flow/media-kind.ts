/** 只看消息类型：是不是视频、文字里有没有链接（不看链接是哪个网站、视频拍了什么）。 */
export const VIDEO_TYPES: readonly string[] = ['video', 'ptv']
/** http(s)://…、www.…，或者对方省略了开头、带路径的网址（amazon.com/shop/…） */
const LINK_RE = /(?:https?:\/\/|www\.)[^\s<>"'）)】\]]+|(?<![@\w.])[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/[^\s<>"'）)】\]]+/i

/** 消息里的第一个链接（去掉结尾的标点） */
export function firstLink(text: string | null | undefined): string | null {
  const m = text ? LINK_RE.exec(text) : null
  return m ? m[0].replace(/[.,;:!?，。；：！？]+$/, '') : null
}
