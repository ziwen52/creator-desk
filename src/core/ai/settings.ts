/**
 * AI 设置：存在 settings 表的 ai.settings（通过 db 的 getSetting / setSetting）。每次用时重新读取，保存后立即生效。
 * API Key 不在这里：由主进程用 safeStorage 加密保存。
 */
import { z } from 'zod'
import type { Clock } from '../clock'
import { STAGES } from '../creators'
import { diffSettings, getSetting, logSettingChanges, setSetting, SettingsInvalidError, type Db, type SettingChange } from '../db'
import { ADAPTER_KINDS, TIERS, type AdapterConfig, type AiTrigger, type Tier } from './types'

/** 产品讲解、待下单由我人工处理，任何设置都不能让 AI 处理 */
export const NEVER_AI_STAGES: readonly string[] = ['产品讲解', '待下单']
/** 明确拒绝、不符合要求、已完成、未联系：不再产生自动消息 */
const NOT_ACTIVE: readonly string[] = ['未联系', '明确拒绝', '不符合要求', '已完成']
/** 可以勾选的阶段（默认全部勾选） */
export const AI_STAGE_CHOICES: readonly string[] = STAGES.filter((s) => !NEVER_AI_STAGES.includes(s) && !NOT_ACTIVE.includes(s))

/** 内容底线的默认文字（设置里可以查看、关闭或删除） */
export const DEFAULT_BASELINE = [
  '不要求、不暗示对方在任何平台留评价、打星或修改评价（请对方在验证视频里展示评论页不算）。',
  '不提退款、返现、报销或任何付款。',
  '不编造事实卡以外的产品信息、数字和链接。',
  '拿不准就把 needs_human 设为 true。'
].join('\n')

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
    mergeWaitSec: z.number().int().min(0).max(3600),
    dailyCallLimit: z.number().int().min(1).max(100_000),
    perCreatorDaily: z.number().int().min(1).max(100),
    retentionDays: z.number().int().min(1).max(3650),
    timeoutSec: z.number().int().min(5).max(900)
  })
  .strict()
export type AiSettings = z.infer<typeof aiSettingsSchema>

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
  mergeWaitSec: 60,
  dailyCallLimit: 300,
  perCreatorDaily: 6,
  retentionDays: 90,
  timeoutSec: 120
}

const KEY = 'ai.settings'

/** 以前版本有、现在删掉的字段：读取旧设置时先去掉，不能因为多了旧字段整体回退成默认 */
const REMOVED_FIELDS = ['optionalChecks', 'maxLength', 'blockWords'] as const

/** 已回复、有意向合并成了沟通中（迁移 009）：旧设置里的阶段名照着改 */
const RENAMED_STAGES: Record<string, string> = { 已回复: '沟通中', 有意向: '沟通中' }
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

export function getAiSettings(db: Db): AiSettings {
  const raw = getSetting(db, KEY)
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
  if (bad.length > 0) p.push(`「${bad.join('、')}」由我人工处理，不能交给 AI`)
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

const LABELS: Partial<Record<keyof AiSettings, string>> = {
  enabled: 'AI 总开关',
  primary: '主用适配器',
  backup: '备用适配器',
  rules: '回复规则',
  baselineEnabled: '内容底线',
  baselineText: '内容底线文字',
  allowedStages: 'AI 可处理的阶段',
  tierGlobal: '全局档位',
  tierOverrides: '按触发类型和阶段的档位',
  confidenceThreshold: '置信度阈值',
  mergeWaitSec: '合并等待时间',
  dailyCallLimit: '每天最多调用',
  perCreatorDaily: '每位达人每天最多 AI 消息',
  retentionDays: '记录保留天数',
  timeoutSec: '调用超时'
}

function format(field: keyof AiSettings, v: unknown): string {
  if (typeof v === 'boolean') return v ? '开' : '关'
  if (field === 'rules' || field === 'baselineText') return `${JSON.stringify(v).length} 字`
  if (field === 'primary' || field === 'backup') {
    const a = v as AdapterConfig | null
    return a ? `${a.kind}${a.model ? ` / ${a.model}` : ''}` : '无'
  }
  if (Array.isArray(v)) return v.join('、')
  if (v && typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/** 保存（部分字段）。不合理时抛 SettingsInvalidError；每项修改写进设置修改记录（回复规则只记字数）。 */
export function saveAiSettings(db: Db, clock: Clock, patch: Partial<AiSettings>): { settings: AiSettings; changes: SettingChange[] } {
  const current = getAiSettings(db)
  const merged = aiSettingsSchema.parse({ ...current, ...patch })
  const problems = aiSettingsProblems(merged)
  if (problems.length > 0) throw new SettingsInvalidError(problems)
  setSetting(db, clock, KEY, merged)
  const changes = diffSettings('AI', current, merged, LABELS, format)
  logSettingChanges(db, clock, changes)
  return { settings: merged, changes }
}

/** 档位：触发 + 阶段 > 触发 + 全部 > 全部 + 阶段 > 全局 */
export function tierFor(s: AiSettings, trigger: AiTrigger, stage: string): Tier {
  const o = s.tierOverrides
  return o[`${trigger}|${stage}`] ?? o[`${trigger}|*`] ?? o[`*|${stage}`] ?? s.tierGlobal
}

/** 合并调用时取更保守的档位（影子 < 草稿 < 自动，取小的） */
export const stricterTier = (a: Tier, b: Tier): Tier => (TIERS.indexOf(a) <= TIERS.indexOf(b) ? a : b)

/** 这个阶段 AI 能不能处理（已建联只做跟进） */
export function stageAllowed(s: AiSettings, stage: string, trigger: AiTrigger): boolean {
  if (NEVER_AI_STAGES.includes(stage)) return false
  if (!s.allowedStages.includes(stage)) return false
  if (stage === '已建联') return trigger === 'followup'
  return true
}

/** 这位达人的回复规则（合作类型单独写了的用单独的） */
export function rulesFor(s: AiSettings, coopType: string | null): string {
  const own = coopType ? s.rules.byCoopType[coopType]?.trim() : ''
  return own || s.rules.default
}

