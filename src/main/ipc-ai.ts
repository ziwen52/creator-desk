/** 「AI」设置页、草稿、AI 记录、链接白名单的 IPC。入参一律 zod 校验；密钥只进不出。 */
import { ipcMain } from 'electron'
import { z } from 'zod'
import type { Clock } from '../core/clock'
import {
  ADAPTER_LABELS,
  adoption,
  applyDraftOnly,
  AI_STAGE_CHOICES,
  AI_TRIGGER_LABELS,
  AI_TRIGGERS,
  callsSince,
  clearCliCheckCache,
  DEFAULT_BASELINE,
  discardDraft,
  getAiSettings,
  getRun,
  listRuns,
  openDrafts,
  previewPrompt,
  saveAiSettings,
  sendDraft,
  TECH_RULES,
  TIERS,
  tryRules,
  type AiRun,
  type AiSettings,
  type AiAdoptionView,
  type AiRunDetailView,
  type AiRunView,
  type AiSettingsView,
  type AiTestView,
  type KeySlot
} from '../core/ai'
import { COOP_TYPES, getCreator } from '../core/creators'
import type { Db } from '../core/db'
import type { FlowContext } from '../core/flow'
import { startOfLocalDay } from '../core/safety'
import { getLinkWhitelist, linkWhitelistSchema, listBrands, saveLinkWhitelist } from '../core/templates'
import { IPC } from '../preload/api'
import { encryptionAvailable, hasKey, setKey } from './ai-keys'
import type { AiRunner } from './ai-runner'

const slotSchema = z.enum(['primary', 'backup'])
const idSchema = z.number().int().positive()
const triggerSchema = z.enum(AI_TRIGGERS)
const adapterSchema = z
  .object({ kind: z.enum(['anthropic', 'openai', 'ollama', 'claude_cli', 'codex_cli']), model: z.string().max(200), baseUrl: z.string().max(500).nullable(), command: z.string().max(500).nullable() })
  .strict()
// 只校验类型；数值是否合理由 core 检查
const patchSchema = z
  .object({
    enabled: z.boolean(),
    primary: adapterSchema.nullable(),
    backup: adapterSchema.nullable(),
    rules: z.object({ default: z.string().max(20_000), byCoopType: z.record(z.string().max(40), z.string().max(20_000)) }).strict(),
    baselineEnabled: z.boolean(),
    baselineText: z.string().max(5000),
    allowedStages: z.array(z.string().max(40)).max(30),
    tierGlobal: z.enum(TIERS),
    tierOverrides: z.record(z.string().max(80), z.enum(TIERS)),
    confidenceThreshold: z.number(),
    mergeWaitSec: z.number(),
    dailyCallLimit: z.number(),
    perCreatorDaily: z.number(),
    retentionDays: z.number(),
    timeoutSec: z.number()
  })
  .partial()
  .strict()
const previewSchema = z.object({ creatorId: idSchema, trigger: triggerSchema, rules: z.string().max(20_000).nullable().optional() }).strict()

export interface AiIpcDeps {
  db: Db
  clock: Clock
  ctx: FlowContext
  ai: AiRunner
  /** 托盘菜单跟着刷新 */
  onEnabledChange: () => void
}

function runView(db: Db, r: AiRun): AiRunView {
  const p = r.parsed ?? {}
  const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
  const c = getCreator(db, r.creatorId)
  return {
    id: r.id,
    creatorId: r.creatorId,
    creatorName: c?.name ?? null,
    creatorPhone: c?.phone ?? null,
    trigger: r.trigger,
    triggerLabel: AI_TRIGGER_LABELS[r.trigger],
    tier: r.tier,
    status: r.status,
    outcome: r.outcome,
    stage: r.stage,
    intentNote: str(p.intent_note),
    confidence: typeof p.confidence === 'number' ? p.confidence : null,
    blocked: r.blocked,
    actions: r.actions,
    suggestions: r.suggestions,
    needsHumanReason: str(p.needs_human_reason),
    error: r.error,
    draftText: r.draftText,
    finalText: r.finalText,
    editRatio: r.editRatio,
    adapter: r.adapter,
    model: r.model,
    durationMs: r.durationMs,
    createdAt: r.createdAt
  }
}

export function registerAiIpc(deps: AiIpcDeps): void {
  const { db, clock, ctx, ai } = deps

  const view = (): AiSettingsView => {
    const s = getAiSettings(db)
    const calls = callsSince(db, startOfLocalDay(clock.now()))
    return {
      settings: s as AiSettingsView['settings'],
      keys: { primary: hasKey('primary'), backup: hasKey('backup') },
      encryptionAvailable: encryptionAvailable(),
      backupUntil: ai.router.backupUntil,
      stageChoices: [...AI_STAGE_CHOICES],
      coopTypes: [...COOP_TYPES],
      defaultBaseline: DEFAULT_BASELINE,
      techRules: TECH_RULES,
      adapterLabels: { anthropic: ADAPTER_LABELS.anthropic, openai: ADAPTER_LABELS.openai, ollama: ADAPTER_LABELS.ollama, claude_cli: ADAPTER_LABELS.claude_cli, codex_cli: ADAPTER_LABELS.codex_cli },
      today: { calls, limit: s.dailyCallLimit },
      factsMissing: !listBrands(db).some((b) => !!b.facts?.trim())
    }
  }

  const save = (patch: Partial<AiSettings>): AiSettingsView => {
    const before = getAiSettings(db)
    const { changes } = saveAiSettings(db, clock, patch)
    for (const c of changes) console.info(`[ai] ${c.label}：${c.from} → ${c.to}`)
    if (patch.primary !== undefined || patch.backup !== undefined) {
      ai.router.reset()
      clearCliCheckCache()
    }
    if (before.enabled !== getAiSettings(db).enabled) deps.onEnabledChange()
    ctx.onChange?.()
    return view()
  }

  ipcMain.handle(IPC.aiGet, view)
  ipcMain.handle(IPC.aiSave, (_e, input: unknown) => save(patchSchema.parse(input) as Partial<AiSettings>))
  ipcMain.handle(IPC.aiSetEnabled, (_e, on: unknown) => save({ enabled: z.boolean().parse(on) }))
  ipcMain.handle(IPC.aiSetKey, (_e, slot: unknown, key: unknown) => {
    const k = z.string().trim().max(500).nullable().parse(key)
    setKey(slotSchema.parse(slot) as KeySlot, k || null)
    ai.router.reset()
    return view()
  })
  ipcMain.handle(IPC.aiTest, async (_e, slot: unknown, config: unknown): Promise<AiTestView> => {
    const s = slotSchema.parse(slot) as KeySlot
    const cfg = config === undefined ? undefined : adapterSchema.nullable().parse(config)
    clearCliCheckCache()
    const a = ai.adapterFor(s, cfg)
    if (!a) return { ok: false, error: '还没有设置这个模型（或缺少 API Key / 地址）', model: null, durationMs: 0, text: '' }
    const r = await a.call({ system: '这是连接测试。只输出 JSON：{"ok":true}', user: '测试连接', timeoutMs: 90_000 })
    return { ok: r.ok, error: r.error, model: r.model, durationMs: r.durationMs, text: r.text.slice(0, 300) }
  })
  ipcMain.handle(IPC.aiPreview, (_e, input: unknown) => ({ full: previewPrompt(db, previewSchema.parse(input)).full }))
  ipcMain.handle(IPC.aiTry, (_e, input: unknown) => tryRules(db, ai.router, previewSchema.parse(input)))
  ipcMain.handle(IPC.aiDrafts, (_e, creatorId: unknown) => openDrafts(db, creatorId == null ? undefined : idSchema.parse(creatorId)).map((r) => runView(db, r)))
  ipcMain.handle(IPC.aiRuns, (_e, creatorId: unknown) => {
    const id = creatorId == null ? undefined : idSchema.parse(creatorId)
    return listRuns(db, { creatorId: id, limit: id === undefined ? 200 : 30 }).map((r) => runView(db, r))
  })
  ipcMain.handle(IPC.aiRun, (_e, id: unknown): AiRunDetailView | null => {
    const r = getRun(db, idSchema.parse(id))
    return r ? { ...runView(db, r), prompt: r.prompt, rawOutput: r.rawOutput } : null
  })
  const selectedSchema = z.array(z.string().max(80)).max(30)
  ipcMain.handle(IPC.aiDraftSend, (_e, id: unknown, text: unknown, selected: unknown) =>
    sendDraft(ctx, idSchema.parse(id), z.string().max(5000).parse(text), selected === undefined ? null : selectedSchema.parse(selected))
  )
  ipcMain.handle(IPC.aiDraftApply, (_e, id: unknown, selected: unknown) => applyDraftOnly(ctx, idSchema.parse(id), selectedSchema.parse(selected)))
  ipcMain.handle(IPC.aiDraftDiscard, (_e, id: unknown) => discardDraft(ctx, idSchema.parse(id)))
  ipcMain.handle(IPC.aiAdoption, (_e, trigger: unknown, stage: unknown): AiAdoptionView =>
    adoption(ctx, triggerSchema.nullable().parse(trigger), z.string().max(40).nullable().parse(stage))
  )
  ipcMain.handle(IPC.linksGet, () => getLinkWhitelist(db))
  ipcMain.handle(IPC.linksSave, (_e, list: unknown) => {
    saveLinkWhitelist(db, clock, linkWhitelistSchema.parse(list))
    return getLinkWhitelist(db)
  })
}
