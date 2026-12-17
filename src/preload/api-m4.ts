/** M4「AI 回复」的通信类型（只放类型）。 */

export type AiTriggerName = 'reply' | 'followup' | 'stage_notice' | 'recontact'
export type TierName = 'shadow' | 'draft' | 'auto'
export type AdapterKindName = 'anthropic' | 'openai' | 'ollama' | 'claude_cli' | 'codex_cli'
export type KeySlot = 'primary' | 'backup'

export interface AdapterConfigView {
  kind: AdapterKindName
  model: string
  baseUrl: string | null
  command: string | null
}

export interface AiSettingsData {
  enabled: boolean
  primary: AdapterConfigView | null
  backup: AdapterConfigView | null
  rules: { default: string; byCoopType: Record<string, string> }
  baselineEnabled: boolean
  baselineText: string
  allowedStages: string[]
  tierGlobal: TierName
  /** 键：`触发|阶段`，`*` 表示全部 */
  tierOverrides: Record<string, TierName>
  confidenceThreshold: number
  mergeWaitSec: number
  dailyCallLimit: number
  perCreatorDaily: number
  retentionDays: number
  timeoutSec: number
}

export interface AiSettingsView {
  settings: AiSettingsData
  /** 已保存密钥（只告诉有没有，不回传内容） */
  keys: Record<KeySlot, boolean>
  encryptionAvailable: boolean
  /** 正在用备用模型（到期时间） */
  backupUntil: number | null
  stageChoices: string[]
  coopTypes: string[]
  defaultBaseline: string
  techRules: string
  adapterLabels: Record<AdapterKindName, string>
  today: { calls: number; limit: number }
  /** 没有任何品牌事实卡（设置页提示「AI 回答产品问题容易编造」） */
  factsMissing: boolean
}

export interface AiTestView {
  ok: boolean
  error: string | null
  model: string | null
  durationMs: number
  text: string
}

export interface AiOutputView {
  reply: string | null
  reply_language: string | null
  intent_note: string | null
  extracted: { tk_account: string | null; amazon_profile_url: string | null; recontact_date: string | null }
  suggested_stage: string | string[] | null
  product_image_template_id: number | null
  involves_money_or_promise: boolean
  needs_human: boolean
  needs_human_reason: string | null
  confidence: number
}

export interface AiTryView {
  ok: boolean
  error: string | null
  output: AiOutputView | null
  raw: string
  blocked: string[]
  adapter: string | null
  model: string | null
  durationMs: number
}

export interface SuggestionView {
  id: string
  kind: 'intent' | 'tk' | 'amazon' | 'stage'
  label: string
  value: string
  recontactOn: string | null
  /** pending 等我勾选 / queued 等发出后应用 / applied / skipped / discarded / void / shadow */
  status: 'pending' | 'queued' | 'applied' | 'skipped' | 'discarded' | 'void' | 'shadow'
  note: string | null
}

export interface AiRunView {
  id: number
  creatorId: number
  creatorName: string | null
  /** 打开对话用 */
  creatorPhone: string | null
  trigger: AiTriggerName
  triggerLabel: string
  tier: TierName
  status: string
  outcome: string | null
  stage: string | null
  intentNote: string | null
  confidence: number | null
  blocked: string[]
  actions: string[]
  /** AI 的建议（我确认前不写入资料） */
  suggestions: SuggestionView[]
  /** AI 写的「需要你处理」原因 */
  needsHumanReason: string | null
  error: string | null
  draftText: string | null
  finalText: string | null
  editRatio: number | null
  adapter: string | null
  model: string | null
  durationMs: number | null
  createdAt: number
}

export interface AiRunDetailView extends AiRunView {
  prompt: string | null
  rawOutput: string | null
}

export interface AiAdoptionView {
  samples: number
  adopted: number
  rate: number | null
  ok: boolean
}

export interface LinkEntryView {
  label: string
  url: string
}
