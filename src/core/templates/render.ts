/**
 * 变量替换（参考旧插件 shared/template.js）：
 * - 变量写成 {变量名}，变量名两边的空格忽略；
 * - {客户名} 为空时用「默认称呼」；其他变量为空时替换成空字符串；
 * - 不认识的 {xxx} 原样保留，方便发现写错的变量名。
 */
import { isExampleTag, type Brand, type Template, type TemplateUse } from './types'

export const CREATOR_VARS = ['客户名', 'TK 账号', '国家', '款式颜色', '心愿单链接'] as const
export const BRAND_VARS = ['品牌名', '品牌账号', '品牌标签', '视频要求', '品牌链接', '合作标注'] as const
export const TEMPLATE_VARS = [...CREATOR_VARS, ...BRAND_VARS] as const

/** 渲染需要的达人资料（与 creators 的 Creator 结构兼容的子集） */
export interface CreatorVars {
  name: string | null
  tkAccount: string | null
  country: string | null
  styleColor: string | null
  wishlistUrl: string | null
  brand: string | null
  stage: string
}

const DEFAULT_DISCLOSURE = '#ad #gifted'

/** 变量名 → 值 */
export function variablesFor(creator: CreatorVars, brand: Brand | null): Record<string, string> {
  return {
    客户名: creator.name ?? '',
    'TK 账号': creator.tkAccount ?? '',
    国家: creator.country ?? '',
    款式颜色: creator.styleColor ?? '',
    心愿单链接: creator.wishlistUrl ?? '',
    品牌名: brand?.name ?? creator.brand ?? '',
    品牌账号: brand?.tkAccount ?? '',
    品牌标签: brand?.hashtags ?? '',
    视频要求: brand?.videoRequirements ?? '',
    品牌链接: brand?.links ?? '',
    合作标注: brand?.disclosure?.trim() || (brand ? DEFAULT_DISCLOSURE : '')
  }
}

const normKey = (k: string): string => k.replace(/\s+/g, '').toLowerCase()
const KNOWN = new Map<string, string>(TEMPLATE_VARS.map((v) => [normKey(v), v]))

export function renderText(text: string, vars: Record<string, string>, defaultName = ''): string {
  return text
    .replace(/\{([^{}\n]+)\}/g, (whole, rawKey: string) => {
      const key = KNOWN.get(normKey(rawKey))
      if (!key) return whole
      const value = (vars[key] ?? '').trim()
      if (value) return value
      return key === '客户名' ? defaultName : ''
    })
    .trim()
}

/** 文字里不认识的变量名（编辑时提示）。 */
export function unknownVariables(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(/\{([^{}\n]+)\}/g)) if (!KNOWN.has(normKey(m[1]!))) out.add(m[1]!.trim())
  return [...out]
}

/** 话术是否适用于这个达人（阶段、品牌为空表示全部）。 */
export function appliesTo(t: Template, creator: Pick<CreatorVars, 'stage' | 'brand'>): boolean {
  if (t.stages.length > 0 && !t.stages.includes(creator.stage)) return false
  if (t.brands.length > 0 && !(creator.brand && t.brands.includes(creator.brand))) return false
  return true
}

/** 素材是否属于这个用途：开场白 / 产品图片按 purpose，其余按范例的用途标签 */
export function matchesUse(t: Template, use: TemplateUse): boolean {
  return isExampleTag(use) ? t.purpose === 'example' && t.tag === use : t.purpose === use
}

/**
 * 为达人挑一条素材：启用、用途和轮次对得上、适用于该达人、不在 exclude（已发给这位达人的）里；
 * 优先挑指定了品牌的，再随机选一条。
 * 没有可用话术返回 null。
 */
export function pickTemplate(
  list: Template[],
  use: TemplateUse,
  creator: Pick<CreatorVars, 'stage' | 'brand'>,
  options: { round?: number; random?: () => number; exclude?: ReadonlySet<number> } = {}
): Template | null {
  const candidates = list.filter(
    (t) =>
      t.enabled &&
      matchesUse(t, use) &&
      (use !== 'followup' || t.round === (options.round ?? 2)) &&
      appliesTo(t, creator) &&
      !options.exclude?.has(t.id)
  )
  const branded = candidates.filter((t) => t.brands.length > 0)
  const pool = branded.length > 0 ? branded : candidates
  if (pool.length === 0) return null
  const r = (options.random ?? Math.random)()
  return pool[Math.min(pool.length - 1, Math.floor(r * pool.length))]!
}
