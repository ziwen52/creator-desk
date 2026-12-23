/** AI 设置、密钥、测试、预览、草稿与调用记录。入参已按契约校验；密钥只进不出。 */
import type { Clock } from '../../core/clock'
import {
  ADAPTER_LABELS,
  adoption,
  applyDraftOnly,
  barState,
  decideShadowSuggestion,
  deliveryOf,
  AI_STAGE_CHOICES,
  RUN_TRIGGER_LABELS,
  callsSince,
  visionCallsSince,
  clearCliCheckCache,
  DEFAULT_BASELINE,
  discardDraft,
  getAiSettings,
  getQuickInstructions,
  saveQuickInstructions,
  getRun,
  listRuns,
  openDrafts,
  previewPrompt,
  saveAiSettings,
  sendDraft,
  TECH_RULES,
  tryRules,
  type AiRun,
  type AiSettings,
  type AiAdoptionView,
  type AiRunDetailView,
  type AiRunView,
  type AiSettingsView,
  type AiTestView,
} from '../../core/ai'
import { COOP_TYPES, getCreator } from '../../core/creators'
import type { Db } from '../../core/db'
import type { FlowContext } from '../../core/flow'
import { startOfLocalDay } from '../../core/clock'
import { listBrands } from '../../core/templates'
import { contract } from '../../contract'
import { encryptionAvailable, hasKey, setKey } from '../ai-keys'
import type { AiRunner } from '../ai-runner'
import { handle } from './handle'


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
    triggerLabel: RUN_TRIGGER_LABELS[r.trigger],
    tier: r.tier,
    status: r.status,
    outcome: r.outcome,
    delivery: deliveryOf(db, r),
    stage: r.stage,
    intentNote: str(p.intent_note),
    confidence: typeof p.confidence === 'number' ? p.confidence : null,
    blocked: r.blocked,
    actions: r.actions,
    suggestions: r.suggestions,
    needsHumanReason: str(p.needs_human_reason),
    error: r.error,
    instruction: str(r.info?.instruction),
    productImageId: typeof r.info?.productImage === 'number' ? r.info.productImage : null,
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

  const view = async (): Promise<AiSettingsView> => {
    const s = getAiSettings(db)
    const today = startOfLocalDay(clock.now())
    const calls = callsSince(db, today)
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
      factsMissing: !listBrands(db).some((b) => !!b.facts?.trim()),
      vision: { available: await ai.service.visionAvailable().catch(() => false), today: visionCallsSince(db, today), limit: s.visionDailyLimit }
    }
  }

  const save = (patch: Partial<AiSettings>): Promise<AiSettingsView> => {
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

  handle(contract.ai.get, view)
  handle(contract.ai.save, (patch) => save(patch as Partial<AiSettings>))
  handle(contract.ai.setEnabled, (enabled) => save({ enabled }))
  handle(contract.ai.setKey, (slot, k) => {
    setKey(slot, k || null)
    ai.router.reset()
    return view()
  })
  handle(contract.ai.test, async (s, config?): Promise<AiTestView> => {
    const cfg = config
    clearCliCheckCache()
    const a = ai.adapterFor(s, cfg)
    if (!a) return { ok: false, error: '还没有设置这个模型（或缺少 API Key / 地址）', model: null, durationMs: 0, text: '' }
    const r = await a.call({ system: '这是连接测试。只输出 JSON：{"ok":true}', user: '测试连接', timeoutMs: 90_000 })
    return { ok: r.ok, error: r.error, model: r.model, durationMs: r.durationMs, text: r.text.slice(0, 300) }
  })
  handle(contract.ai.preview, (input) => ({ full: previewPrompt(db, input).full }))
  handle(contract.ai.tryRules, (input) => tryRules(db, ai.router, input))
  handle(contract.ai.drafts, (creatorId?) => openDrafts(db, creatorId ?? undefined).map((r) => runView(db, r)))
  handle(contract.ai.runs, (creatorId?) => {
    const id = creatorId ?? undefined
    return listRuns(db, { creatorId: id, limit: id === undefined ? 200 : 30 }).map((r) => runView(db, r))
  })
  handle(contract.ai.run, (id): AiRunDetailView | null => {
    const r = getRun(db, id)
    return r ? { ...runView(db, r), prompt: r.prompt, rawOutput: r.rawOutput } : null
  })
  handle(contract.ai.sendDraft, (id, text, selected?) => sendDraft(ctx, id, text, selected === undefined ? null : selected))
  handle(contract.ai.applyDraft, (id, selected) => applyDraftOnly(ctx, id, selected))
  handle(contract.ai.discardDraft, (id) => discardDraft(ctx, id))
  handle(contract.ai.barState, (id) => barState(ctx, id, ai.service.pending(id)))
  handle(contract.ai.refresh, (id) => {
    ai.service.refresh(id)
    return true
  })
  handle(contract.ai.decideShadow, (id, sid, apply) => decideShadowSuggestion(ctx, id, sid, apply))
  handle(contract.ai.instruct, (input) => ai.service.instruct(input))
  handle(contract.ai.regenerate, (id) => ai.service.regenerate(id))
  handle(contract.ai.quickInstructions, () => getQuickInstructions(db))
  handle(contract.ai.saveQuickInstructions, (list) => saveQuickInstructions(db, clock, list))
  handle(contract.ai.adoption, (trigger, stage): AiAdoptionView => adoption(ctx, trigger, stage))
}
