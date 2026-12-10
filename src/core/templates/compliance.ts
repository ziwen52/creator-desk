/**
 * 合规底线（见 CLAUDE.md）：
 * - 不要求达人在任何平台留评价、打星或好评；
 * - 不提退款、返现；
 * - 视频要求里必须带广告披露（#ad / #gifted 或 TikTok 的内容披露开关）。
 */
const FORBIDDEN: [RegExp, string][] = [
  [/\breviews?\b|\brating\b|\b(5|five)[\s-]*stars?\b|好评|评价|打星|星评|晒单/i, '不能要求达人留评价、打星或好评'],
  [/refund|cash\s*back|reimburse|rebate|退款|返现|返钱|报销/i, '不能提退款、返现']
]

const DISCLOSURE = /#ad\b|#gifted\b|内容披露|披露开关|content disclosure|branded content|paid partnership/i

/** 话术文字里的合规问题；没有问题返回空数组。 */
export function complianceProblems(text: string): string[] {
  return FORBIDDEN.filter(([re]) => re.test(text)).map(([, why]) => why)
}

export function hasDisclosure(text: string): boolean {
  return DISCLOSURE.test(text)
}

/** 品牌的合规问题：视频要求或合作标注里必须有广告披露；各文字字段不能有违规内容。 */
export function brandProblems(b: { videoRequirements: string | null; disclosure: string | null; facts: string | null }): string[] {
  const problems: string[] = []
  const video = b.videoRequirements ?? ''
  if (video.trim() && !hasDisclosure(video)) {
    problems.push('视频要求里必须带广告披露（#ad / #gifted，或注明打开 TikTok 的内容披露开关）')
  }
  if (b.disclosure?.trim() && !hasDisclosure(b.disclosure)) problems.push('合作标注应包含 #ad 或 #gifted')
  for (const t of [video, b.facts ?? '']) problems.push(...complianceProblems(t))
  return [...new Set(problems)]
}
