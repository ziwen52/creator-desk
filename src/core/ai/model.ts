/** ai 模块共用的类型和常量，以及对外的数据结构（只依赖 zod 和阶段配置表，界面也用 import type 引用）。 */
import { z } from 'zod'
import type { FlowAlertWithPhone, ReceivedItem } from '../flow/model'
import { STAGES } from '../stages'

/** 四种触发：回复 / 跟进（含停留提醒）/ 阶段通知 / 再次联系 */
export const AI_TRIGGERS = ['reply', 'followup', 'stage_notice', 'recontact'] as const
export type AiTrigger = (typeof AI_TRIGGERS)[number]
export const AI_TRIGGER_LABELS: Record<AiTrigger, string> = { reply: '回复', followup: '跟进', stage_notice: '阶段通知', recontact: '再次联系' }
/** ai_runs 里的触发类型：四种回复触发 + 我的临时指令 + 看图（指令、看图不参与档位和采纳统计） */
export type RunTrigger = AiTrigger | 'instruction' | 'vision'
export const RUN_TRIGGER_LABELS: Record<RunTrigger, string> = { ...AI_TRIGGER_LABELS, instruction: '指令', vision: '看图' }
/** 看图用哪个适配器：auto = 主用支持就用主用，否则用备用 */
export const VISION_ADAPTERS = ['auto', 'primary', 'backup'] as const
export type VisionAdapterChoice = (typeof VISION_ADAPTERS)[number]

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

/** 看图请求：一张已缩好的 JPEG（长边不超过 1568 像素） */
export interface VisionRequest extends AdapterRequest {
  image: { base64: string; mimetype: 'image/jpeg' }
}

export interface ModelAdapter {
  kind: AdapterKind
  call(req: AdapterRequest): Promise<AdapterResult>
  /** 支持看图吗（Ollama 要问模型）；没有这个方法 = 不支持 */
  supportsVision?(): Promise<boolean>
  /** 看图（每张图只调用一次） */
  see?(req: VisionRequest): Promise<AdapterResult>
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

// ---------- AI 设置 ----------

const adapterSchema = z
  .object({
    kind: z.enum(ADAPTER_KINDS),
    model: z.string().trim().max(200),
    baseUrl: z.string().trim().max(500).nullable(),
    command: z.string().trim().max(500).nullable()
  })
  .strict()

const tierKey = z.string().regex(/^(\*|reply|followup|stage_notice|recontact)\|.{1,40}$/)

export const aiSettingsSchema = z
  .object({
    enabled: z.boolean(),
    primary: adapterSchema.nullable(),
    backup: adapterSchema.nullable(),
    /** 回复规则：默认一份，可以按合作类型分开写（为空的类型用默认） */
    rules: z.object({ default: z.string().max(20_000), byCoopType: z.record(z.string().max(40), z.string().max(20_000)) }).strict(),
    baselineEnabled: z.boolean(),
    baselineText: z.string().max(5000),
    allowedStages: z.array(z.string().max(40)).max(STAGES.length),
    tierGlobal: z.enum(TIERS),
    /** 按触发类型和阶段单独设置：键为「触发|阶段」，* 表示全部 */
    tierOverrides: z.record(tierKey, z.enum(TIERS)),
    confidenceThreshold: z.number().min(0).max(1),
    mergeWaitSec: z.number().int().min(0, '合并等待时间不能小于 0 秒').max(120, '合并等待时间最多 120 秒'),
    dailyCallLimit: z.number().int().min(1).max(100_000),
    retentionDays: z.number().int().min(1).max(3650),
    timeoutSec: z.number().int().min(5).max(900),
    /** 识别对方发来的图片 */
    visionEnabled: z.boolean(),
    visionAdapter: z.enum(VISION_ADAPTERS),
    visionDailyLimit: z.number().int().min(1).max(10_000)
  })
  .strict()
export type AiSettings = z.infer<typeof aiSettingsSchema>

/** 界面上能选的适配器（测试用的 fake 不出现在界面上） */
export const UI_ADAPTER_KINDS = ['anthropic', 'openai', 'ollama', 'claude_cli', 'codex_cli'] as const
export type UiAdapterKind = (typeof UI_ADAPTER_KINDS)[number]
export type UiAdapterConfig = Omit<AdapterConfig, 'kind'> & { kind: UiAdapterKind }
/** 界面看到的 AI 设置（适配器不会是 fake） */
export type AiSettingsData = Omit<AiSettings, 'primary' | 'backup'> & { primary: UiAdapterConfig | null; backup: UiAdapterConfig | null }

/** 两个密钥槽：主用 / 备用 */
export type KeySlot = 'primary' | 'backup'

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
  adapterLabels: Record<UiAdapterKind, string>
  today: { calls: number; limit: number }
  /** 没有任何品牌事实卡（设置页提示「AI 回答产品问题容易编造」） */
  factsMissing: boolean
  /** 看图：当前设置下有没有能看图的适配器；今天已看图次数和上限 */
  vision: { available: boolean; today: number; limit: number }
}

// ---------- AI 的输出 ----------

const nullableText = (max: number) => z.string().trim().max(max).nullable()

export const aiOutputSchema = z.object({
  reply: z.string().max(5000).nullable(),
  reply_language: z.string().max(40).nullable().default(null),
  /** 意向备注：一句话（只记录，不触发任何动作） */
  intent_note: nullableText(500).default(null),
  extracted: z
    .object({
      tk_account: nullableText(200).default(null),
      amazon_profile_url: nullableText(1000).default(null),
      recontact_date: nullableText(20).default(null)
    })
    .default({ tk_account: null, amazon_profile_url: null, recontact_date: null }),
  /** 一个，或几个（同时到了几项清单） */
  suggested_stage: z.union([z.string().max(40), z.array(z.string().max(40)).max(5)]).nullable().default(null),
  product_image_template_id: z.union([z.number().int(), z.string().regex(/^\d+$/).transform(Number)]).nullable().default(null),
  involves_money_or_promise: z.boolean(),
  needs_human: z.boolean(),
  needs_human_reason: z.string().max(1000).nullable().default(null),
  confidence: z.number().min(0).max(1)
})
export type AiOutput = z.infer<typeof aiOutputSchema>

/** 「试一试」的结果 */
export interface TryResult {
  ok: boolean
  error: string | null
  output: AiOutput | null
  raw: string
  blocked: string[]
  adapter: string | null
  model: string | null
  durationMs: number
}

/** 连接测试的结果 */
export interface AiTestView {
  ok: boolean
  error: string | null
  model: string | null
  durationMs: number
  text: string
}

// ---------- 建议 ----------

export type SuggestionKind = 'intent' | 'tk' | 'amazon' | 'stage'

/**
 * pending 等我勾选 / queued 我点了发送、等文字发出后应用 / applied 已应用 / skipped 应用前重新检查不允许，跳过 /
 * discarded 我没勾选或丢弃了 / void 草稿作废（对方又来新消息、我手动回复等）/ shadow 影子档只记录
 */
export type SuggestionStatus = 'pending' | 'queued' | 'applied' | 'skipped' | 'discarded' | 'void' | 'shadow'

export interface Suggestion {
  /** 在这次调用里唯一，如 intent、tk、stage:已收货 */
  id: string
  kind: SuggestionKind
  /** 给我看的说明，如「阶段：已寄样 → 已收货」 */
  label: string
  /** 意向备注文字 / 账号 / 链接 / 建议的阶段 */
  value: string
  /** 暂不感兴趣：再联系日期 */
  recontactOn: string | null
  status: SuggestionStatus
  /** 应用的结果或跳过的原因 */
  note: string | null
}

// ---------- 调用记录 ----------

/** 界面看到的一次 AI 调用 */
/** 一次回复发到哪一步：每部分都拿到 WhatsApp 确认才是 sent；partial 部分发送；none 一部分都没发出；waiting 还在排队 */
export interface DeliveryView {
  state: 'sent' | 'partial' | 'none' | 'waiting'
  /** 给人看的说明，写明哪部分没发出、为什么 */
  text: string
  parts: { label: string; state: 'sent' | 'waiting' | 'failed' | 'cancelled' | 'skipped'; reason: string | null }[]
}

export interface AiRunView {
  id: number
  creatorId: number
  creatorName: string | null
  /** 打开对话用 */
  creatorPhone: string | null
  trigger: RunTrigger
  triggerLabel: string
  tier: Tier
  status: string
  outcome: string | null
  /** 要发的内容实际发到哪一步（没有要发的内容时为 null） */
  delivery: DeliveryView | null
  stage: string | null
  intentNote: string | null
  confidence: number | null
  blocked: string[]
  actions: string[]
  /** AI 的建议（我确认前不写入资料） */
  suggestions: Suggestion[]
  /** AI 写的「需要你处理」原因 */
  needsHumanReason: string | null
  error: string | null
  /** 「让 AI 写」时我写的指令 */
  instruction: string | null
  /** 草稿要一起发的产品图片素材编号 */
  productImageId: number | null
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

/** 助手栏的 AI 状态：对方最新动作的时间（判断草稿是否过时）、在等的调用、没有草稿的原因 */
export interface AiBarState {
  latestInAt: number | null
  pending: { dueAt: number; running: boolean } | null
  reason: string | null
}

/** 推给助手栏的状态变化 */
export interface AiStateEvent {
  creatorId: number
  bar: AiBarState
}

/** 切自动档前看的采纳率 */
export interface AiAdoptionView {
  samples: number
  adopted: number
  rate: number | null
  ok: boolean
}

// ---------- 待办（一人一行） ----------

/** 待办里的一件事，按重要程度排：需要你处理 > AI 草稿 > 等你审核 > 达人有新回复 > 提醒 */
export const TODO_KINDS = ['attention', 'draft', 'review', 'reply', 'reminder'] as const
export type TodoKind = (typeof TODO_KINDS)[number]

export interface TodoItem {
  key: string
  kind: TodoKind
  /** 一句话 */
  text: string
  /** 补充说明（详情里显示） */
  detail?: string
  /** 从什么时候开始等 */
  since: number
  /** 点「知道了」用的通知编号 */
  alertId?: number
  draftId?: number
  /** 等我审核的清单项 */
  item?: ReceivedItem
  /** 一键提示（收到视频 / 链接） */
  hint?: FlowAlertWithPhone
  /** 请选合作类型 */
  coopType?: true
  /** 可能缺了 +1：带「检查号码格式」按钮 */
  phoneCheck?: true
}

/** 待办的一行：一位达人和他所有待处理的事（最重要的在前） */
export interface TodoPerson {
  creatorId: number
  phone: string
  name: string | null
  stage: string
  scammer: boolean
  items: TodoItem[]
  /** 设了「稍后提醒」：到什么时候 */
  snoozeUntil: number | null
}

export interface TodoView {
  /** 主列表：按最重要的事分组，同组里等得久的在前 */
  people: TodoPerson[]
  /** 稍后提醒中的（不在主列表里），先到点的在前 */
  snoozed: TodoPerson[]
  /** 通知（不含已经在列表里的达人的） */
  notices: FlowAlertWithPhone[]
  /** 超过 3 天自动收起的通知 */
  oldNotices: FlowAlertWithPhone[]
}

// ---------- 界面提交的入参 ----------

export const keySlotSchema = z.enum(['primary', 'backup'])
/** 界面提交的适配器配置 */
export const uiAdapterSchema = z
  .object({ kind: z.enum(UI_ADAPTER_KINDS), model: z.string().max(200), baseUrl: z.string().max(500).nullable(), command: z.string().max(500).nullable() })
  .strict()
/** 「AI 设置」保存时提交的部分修改：只校验类型，数值是否合理由 core 检查（给出中文提示） */
export const aiSettingsPatchSchema = z
  .object({
    enabled: z.boolean(),
    primary: uiAdapterSchema.nullable(),
    backup: uiAdapterSchema.nullable(),
    rules: z.object({ default: z.string().max(20_000), byCoopType: z.record(z.string().max(40), z.string().max(20_000)) }).strict(),
    baselineEnabled: z.boolean(),
    baselineText: z.string().max(5000),
    allowedStages: z.array(z.string().max(40)).max(30),
    tierGlobal: z.enum(TIERS),
    tierOverrides: z.record(z.string().max(80), z.enum(TIERS)),
    confidenceThreshold: z.number(),
    mergeWaitSec: z.number(),
    dailyCallLimit: z.number(),
    retentionDays: z.number(),
    timeoutSec: z.number(),
    visionEnabled: z.boolean(),
    visionAdapter: z.enum(VISION_ADAPTERS),
    visionDailyLimit: z.number()
  })
  .partial()
  .strict()

/** 「让 AI 写」：我的一句临时指令。sendNow = 生成后直接发送（只对这一次有效）；confirmedEnd = 明确拒绝的达人，我已确认要发 */
export const instructInputSchema = z
  .object({
    creatorId: z.number().int().positive(),
    instruction: z.string().trim().min(1).max(1000),
    sendNow: z.boolean(),
    confirmedEnd: z.boolean().optional()
  })
  .strict()
export type InstructInput = z.infer<typeof instructInputSchema>

/** 「让 AI 写」的结果：draft = 放进草稿（含命中拦截没直接发的原因）；queued = 已进发件箱；needConfirm = 要我先确认（明确拒绝的达人） */
export type InstructResult = { kind: 'draft'; runId: number; reasons: string[] } | { kind: 'queued'; runId: number } | { kind: 'needConfirm'; message: string }

/** 常用指令（设置里可编辑删除）；去掉重复的 */
export const quickInstructionsSchema = z
  .array(z.string().trim().min(1).max(200))
  .max(30)
  .transform((l) => [...new Set(l)])

/** 预览提示词 / 试一试的入参 */
export const aiPreviewInputSchema = z.object({ creatorId: z.number().int().positive(), trigger: z.enum(AI_TRIGGERS), rules: z.string().max(20_000).nullable().optional() }).strict()
