/**
 * 广告披露提醒（见 CLAUDE.md「合规底线」）：品牌的视频要求里应带 #ad / #gifted 或注明打开 TikTok 的内容披露开关。
 * 只提醒，不阻止保存。软件不用关键词检查话术和回复的内容：措辞底线写在发给 AI 的内容底线里。
 */
const DISCLOSURE = /#ad\b|#gifted\b|内容披露|披露开关|content disclosure|branded content|paid partnership/i

export function hasDisclosure(text: string): boolean {
  return DISCLOSURE.test(text)
}

/** 品牌的广告披露提醒（显示为黄色提醒，不阻止保存）；没有返回空数组 */
export function brandWarnings(b: { videoRequirements: string | null; disclosure: string | null }): string[] {
  const out: string[] = []
  const video = b.videoRequirements ?? ''
  if (video.trim() && !hasDisclosure(video)) out.push('视频要求里没有广告披露（#ad / #gifted，或注明打开 TikTok 的内容披露开关）')
  if (b.disclosure?.trim() && !hasDisclosure(b.disclosure)) out.push('合作标注里没有 #ad 或 #gifted')
  return out
}
