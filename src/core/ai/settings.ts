/**
 * AI 设置：存在 settings 表的 ai.settings，登记在设置注册表里（AI_SETTINGS）。每次用时重新读取，保存后立即生效。
 * API Key 不在这里：由主进程用 safeStorage 加密保存。
 */
import type { Clock } from '../clock'
import { LEGACY_STAGE_NAMES, STAGES, stageIs, stagesWhere } from '../stages'
import { defineSetting, defineSettings, readSettings, readValue, saveSettings, writeValue, type Db, type SettingChange } from '../db'
import { type AdapterConfig, type AiSettings, aiSettingsSchema, quickInstructionsSchema, type AiTrigger, type Tier, TIERS, type VisionAdapterChoice } from './model'

const TIER_NAMES: Record<Tier, string> = { shadow: '影子', draft: '草稿', auto: '自动' }

export const VISION_ADAPTER_LABELS: Record<VisionAdapterChoice, string> = { auto: '自动（主用支持就用主用，否则用备用）', primary: '主用', backup: '备用' }

/** 明确拒绝、不符合要求：任何设置都不能让 AI 处理 */
export const NEVER_AI_STAGES: readonly string[] = stagesWhere('neverSend')
/** 可以勾选的阶段（默认全部勾选）；产品讲解、待下单、已完成勾了也只写草稿；明确拒绝、不符合要求、未联系不在其中 */
export const AI_STAGE_CHOICES: readonly string[] = stagesWhere('aiChoice')

/** 内容底线的默认文字（设置里可以查看、关闭或删除） */
export const DEFAULT_BASELINE = [
  '不要求、不暗示对方在任何平台留评价、打星或修改评价（请对方在验证视频里展示评论页不算）。',
  '不提退款、返现、报销或任何付款。',
  '不编造事实卡以外的产品信息、数字和链接。',
  '拿不准就把 needs_human 设为 true。'
].join('\n')

export { aiSettingsSchema, type AiSettings }

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: false,
  primary: null,
  backup: null,
  rules: { default: '', byCoopType: {} },
  baselineEnabled: true,
  baselineText: DEFAULT_BASELINE,
  allowedStages: [...AI_STAGE_CHOICES],
  tierGlobal: 'shadow',
  // 阶段通知默认草稿：我刚点完按钮，人就在电脑前
  tierOverrides: { 'stage_notice|*': 'draft' },
  confidenceThreshold: 0.7,
  mergeWaitSec: 10,
  dailyCallLimit: 300,
  retentionDays: 90,
  timeoutSec: 120,
  visionEnabled: true,
  visionAdapter: 'auto',
  visionDailyLimit: 200
}

const KEY = 'ai.settings'

/**
 * 以前版本有、现在删掉的字段：读取旧设置时先去掉，不能因为多了旧字段整体回退成默认。
 * perCreatorDaily（每位达人每天最多 AI 消息）v0.7.1 并进安全阀的「每个达人每天最多自动消息数」（迁移 016 取两者较小的）。
 */
const REMOVED_FIELDS = ['optionalChecks', 'maxLength', 'blockWords', 'perCreatorDaily'] as const

/** 已回复、有意向合并成了沟通中（迁移 009）：旧设置里的阶段名照着改 */
const RENAMED_STAGES: Readonly<Record<string, string>> = LEGACY_STAGE_NAMES
function migrateStages(stored: Record<string, unknown>): void {
  if (Array.isArray(stored.allowedStages)) {
    stored.allowedStages = [...new Set(stored.allowedStages.map((x) => (typeof x === 'string' ? (RENAMED_STAGES[x] ?? x) : x)))]
  }
  const o = stored.tierOverrides
  if (o && typeof o === 'object' && !Array.isArray(o)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      const [trigger, stage = ''] = k.split('|')
      out[`${trigger}|${RENAMED_STAGES[stage] ?? stage}`] = v
    }
    stored.tierOverrides = out
  }
}

function readAiSettings(raw: unknown): AiSettings {
  const stored = raw && typeof raw === 'object' ? { ...(raw as Record<string, unknown>) } : {}
  for (const f of REMOVED_FIELDS) delete stored[f]
  migrateStages(stored)
  // 只保留现在还认识的字段；单个字段不合法时用默认值，不影响其他字段
  const known = Object.keys(DEFAULT_AI_SETTINGS) as (keyof AiSettings)[]
  const merged: Record<string, unknown> = { ...DEFAULT_AI_SETTINGS }
  for (const k of known) {
    if (!(k in stored)) continue
    const one = aiSettingsSchema.shape[k].safeParse(stored[k])
    if (one.success) merged[k] = one.data
  }
  const parsed = aiSettingsSchema.safeParse(merged)
  if (!parsed.success) return DEFAULT_AI_SETTINGS
  const s = parsed.data
  return { ...s, allowedStages: s.allowedStages.filter((x) => AI_STAGE_CHOICES.includes(x)) }
}

export function aiSettingsProblems(s: AiSettings): string[] {
  const p: string[] = []
  const bad = s.allowedStages.filter((x) => NEVER_AI_STAGES.includes(x))
  if (bad.length > 0) p.push(`「${bad.join('、')}」不再发消息，不能交给 AI`)
  const unknown = s.allowedStages.filter((x) => !AI_STAGE_CHOICES.includes(x) && !NEVER_AI_STAGES.includes(x))
  if (unknown.length > 0) p.push(`这些阶段不能勾选：${unknown.join('、')}`)
  for (const slot of ['primary', 'backup'] as const) {
    const a = s[slot]
    if (a && a.kind === 'fake') p.push('「测试用」适配器只能在自动化测试里用')
    if (a && (a.kind === 'anthropic' || a.kind === 'openai' || a.kind === 'ollama') && !a.model) p.push(`${slot === 'primary' ? '主用' : '备用'}适配器要填模型名`)
    if (a && a.kind === 'openai' && !a.baseUrl) p.push('OpenAI 兼容 API 要填 API 地址')
  }
  for (const k of Object.keys(s.tierOverrides)) {
    const stage = k.split('|')[1]!
    if (stage !== '*' && !(STAGES as readonly string[]).includes(stage)) p.push(`档位设置里有不认识的阶段：${stage}`)
  }
  return p
}

const adapterText = (v: unknown): string => {
  const a = v as AdapterConfig | null
  return a ? `${a.kind}${a.model ? ` / ${a.model}` : ''}` : '无'
}
const charCount = (v: unknown): string => `${JSON.stringify(v).length} 字`

/** AI 设置在注册表里的登记（回复规则、内容底线在修改记录里只记字数） */
export const AI_SETTINGS = defineSettings<AiSettings>({
  keys: [KEY],
  scope: 'AI',
  page: 'ai',
  defaults: DEFAULT_AI_SETTINGS,
  // 界面：顶部（总开关、全局档位）→ 回复规则和内容底线 → 模型和看图；其余放进「高级」
  fields: {
    enabled: { label: 'AI 总开关', section: 'top', description: '关掉后 AI 不写也不发，跟进和阶段通知只提醒你；托盘菜单里也能开关' },
    tierGlobal: { label: '全局档位', section: 'top', input: 'custom', widget: 'tierGlobal', format: (v) => TIER_NAMES[v as Tier] ?? String(v), description: '影子 = 只记录 AI 会怎么写；草稿 = 我审核后发；自动 = 没被拦下的直接进发件箱' },
    rules: { label: '回复规则', section: 'rules', input: 'custom', widget: 'rules', format: charCount },
    baselineEnabled: { label: '内容底线', section: 'rules', input: 'custom', widget: 'baseline' },
    baselineText: { label: '内容底线文字', section: 'rules', input: 'custom', widget: 'baseline', format: charCount },
    primary: { label: '主用适配器', section: 'model', input: 'custom', widget: 'adapters', format: adapterText },
    backup: { label: '备用适配器', section: 'model', input: 'custom', widget: 'adapters', format: adapterText },
    visionEnabled: { label: '识别图片', section: 'vision', description: '对方发来的图片识别一次，存下文字描述给 AI 参考' },
    visionAdapter: {
      label: '看图用哪个适配器',
      section: 'vision',
      input: 'choice',
      choices: Object.entries(VISION_ADAPTER_LABELS).map(([value, label]) => ({ value, label })),
      description: 'CLI 适配器不能看图；Ollama 只有视觉模型能看图',
      format: (v) => VISION_ADAPTER_LABELS[v as VisionAdapterChoice] ?? String(v)
    },
    visionDailyLimit: { label: '每天最多看图', section: 'vision', unit: '次', min: 1, max: 10_000, description: '超过后当天的图片只记「暂时看不到内容」' },
    allowedStages: { label: 'AI 可处理的阶段', advanced: true, input: 'custom', widget: 'stages', description: '产品讲解、待下单、已完成勾了也只写草稿：不自动发、不改资料、不推进阶段；明确拒绝 / 不符合要求不调用 AI' },
    tierOverrides: { label: '按触发类型和阶段的档位', advanced: true, input: 'custom', widget: 'tierOverrides', description: '优先级：触发 + 阶段 > 触发 > 阶段 > 全局' },
    confidenceThreshold: { label: '置信度阈值', advanced: true, input: 'percent', min: 0, max: 100, step: 5, description: 'AI 的把握低于这个值时，自动档也变成草稿等你看', format: (v) => (typeof v === 'number' ? `${Math.round(v * 100)}%` : String(v)) },
    mergeWaitSec: { label: '合并等待时间', unit: '秒', min: 0, max: 120, advanced: true, description: '对方最后一条消息后等多久再调用（连发几条只调用一次）' },
    dailyCallLimit: { label: '每天最多调用', unit: '次', min: 1, max: 100_000, advanced: true, description: '所有达人一起算，到上限后当天不再调用' },
    timeoutSec: { label: '调用超时', unit: '秒', min: 5, max: 900, advanced: true, description: '单次调用超过这么久算失败（主用超时会切到备用）' },
    retentionDays: { label: '记录保留天数', unit: '天', min: 1, max: 3650, description: 'AI 调用记录保留这么久；对方发来的图片也保留这么久，到期删除图片文件（识别出的文字描述保留）', advanced: true }
  },
  read: (get) => readAiSettings(get(KEY)),
  // 先按 schema 检查类型（不合法时抛 zod 的错），再检查是否合理
  normalize: (merged) => aiSettingsSchema.parse(merged),
  problems: (s) => aiSettingsProblems(s)
})

export function getAiSettings(db: Db): AiSettings {
  return readSettings(db, AI_SETTINGS)
}

/** 保存（部分字段）。不合理时抛 SettingsInvalidError；每项修改写进设置修改记录（回复规则只记字数）。 */
export function saveAiSettings(db: Db, clock: Clock, patch: Partial<AiSettings>): { settings: AiSettings; changes: SettingChange[] } {
  const { config, changes } = saveSettings(db, clock, AI_SETTINGS, patch)
  return { settings: config, changes }
}

/** 档位：触发 + 阶段 > 触发 + 全部 > 全部 + 阶段 > 全局 */
export function tierFor(s: AiSettings, trigger: AiTrigger, stage: string): Tier {
  const o = s.tierOverrides
  return o[`${trigger}|${stage}`] ?? o[`${trigger}|*`] ?? o[`*|${stage}`] ?? s.tierGlobal
}

/** 合并调用时取更保守的档位（影子 < 草稿 < 自动，取小的） */
export const stricterTier = (a: Tier, b: Tier): Tier => (TIERS.indexOf(a) <= TIERS.indexOf(b) ? a : b)

/** 这个阶段 AI 能不能处理（已建联只做跟进；产品讲解、待下单、已完成只在对方来消息时写草稿） */
export function stageAllowed(s: AiSettings, stage: string, trigger: AiTrigger): boolean {
  if (NEVER_AI_STAGES.includes(stage)) return false
  if (!s.allowedStages.includes(stage)) return false
  if (stageIs(stage, 'aiFollowupOnly')) return trigger === 'followup'
  if (stageIs(stage, 'aiDraftOnly')) return trigger === 'reply'
  return true
}

/** 这位达人的回复规则（合作类型单独写了的用单独的） */
export function rulesFor(s: AiSettings, coopType: string | null): string {
  const own = coopType ? s.rules.byCoopType[coopType]?.trim() : ''
  return own || s.rules.default
}


/** 「让 AI 写」的常用指令：先内置 4 条示例，设置里可编辑删除 */
export const DEFAULT_QUICK_INSTRUCTIONS: readonly string[] = [
  '问问对方视频大概什么时候能发',
  '提醒对方填一下报名表',
  '感谢对方，告诉对方我们会尽快处理',
  '礼貌地跟进一下，问问还有没有兴趣合作'
]

export const QUICK_INSTRUCTIONS_SETTING = defineSetting<string[]>({
  key: 'ai.quickInstructions',
  page: 'ai',
  section: 'quick',
  input: 'lines',
  label: '常用指令',
  description: 'WhatsApp 页助手栏「让 AI 写」里一键选用。一行一条，最多 30 条、每条 200 字以内；删掉一行就是删除',
  schema: quickInstructionsSchema,
  defaultValue: [...DEFAULT_QUICK_INSTRUCTIONS]
})

export function getQuickInstructions(db: Db): string[] {
  return readValue(db, QUICK_INSTRUCTIONS_SETTING)
}

export function saveQuickInstructions(db: Db, clock: Clock, list: string[]): string[] {
  const clean = [...new Set(list.map((x) => x.trim()).filter(Boolean))]
  return writeValue(db, clock, QUICK_INSTRUCTIONS_SETTING, clean)
}
