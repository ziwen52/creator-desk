/** ai 模块共用的类型和常量。 */

/** 四种触发：回复 / 跟进（含停留提醒）/ 阶段通知 / 再次联系 */
export const AI_TRIGGERS = ['reply', 'followup', 'stage_notice', 'recontact'] as const
export type AiTrigger = (typeof AI_TRIGGERS)[number]
export const AI_TRIGGER_LABELS: Record<AiTrigger, string> = { reply: '回复', followup: '跟进', stage_notice: '阶段通知', recontact: '再次联系' }

/** 档位：影子（只记录）/ 草稿（我审核后发）/ 自动（没被拦截的直接进发件箱） */
export const TIERS = ['shadow', 'draft', 'auto'] as const
export type Tier = (typeof TIERS)[number]
export const TIER_LABELS: Record<Tier, string> = { shadow: '影子', draft: '草稿', auto: '自动' }

/** 五种模型适配器（fake 只给测试用） */
export const ADAPTER_KINDS = ['anthropic', 'openai', 'ollama', 'claude_cli', 'codex_cli', 'fake'] as const
export type AdapterKind = (typeof ADAPTER_KINDS)[number]
export const ADAPTER_LABELS: Record<AdapterKind, string> = {
  anthropic: 'Anthropic API',
  openai: 'OpenAI 兼容 API',
  ollama: 'Ollama',
  claude_cli: 'Claude Code CLI',
  codex_cli: 'Codex CLI',
  fake: '测试用'
}
export const isCliKind = (k: AdapterKind): boolean => k === 'claude_cli' || k === 'codex_cli'

/** 错误类型：超时、限流或额度用完、认证失败、格式错误、其他 */
export type AdapterErrorKind = 'timeout' | 'rate_limit' | 'auth' | 'format' | 'other'
export const ERROR_LABELS: Record<AdapterErrorKind, string> = {
  timeout: '超时',
  rate_limit: '限流或额度用完',
  auth: '认证失败',
  format: '格式错误',
  other: '其他错误'
}

export interface AdapterRequest {
  system: string
  user: string
  timeoutMs: number
}

export interface AdapterResult {
  ok: boolean
  text: string
  durationMs: number
  tokensIn: number | null
  tokensOut: number | null
  /** 实际用的模型名 */
  model: string | null
  errorKind: AdapterErrorKind | null
  /** 给人看的错误说明（不含密钥） */
  error: string | null
}

export interface ModelAdapter {
  kind: AdapterKind
  call(req: AdapterRequest): Promise<AdapterResult>
}

export interface AdapterConfig {
  kind: AdapterKind
  /** 模型名；CLI 可以留空用默认 */
  model: string
  /** API 地址（OpenAI 兼容 / Ollama；Anthropic 留空用官方地址） */
  baseUrl: string | null
  /** CLI 命令或可执行文件路径（留空用 claude / codex） */
  command: string | null
}

/** 按触发类型和阶段单独设置档位的键：`触发|阶段`，`*` 表示全部 */
export type TierKey = `${AiTrigger | '*'}|${string}`
