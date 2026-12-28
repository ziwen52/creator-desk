/**
 * ai：在 WhatsApp 和大模型之间做中转。模型只负责写「要发的话 + 意向判断」，程序做检查后按档位处理
 * （影子只记录 / 草稿给我 / 自动进发件箱）。模型不能发送、不能碰数据库；发送只走发件箱。
 * ai_runs、ai_triggers 表归本模块所有。
 */
export {
  ANTHROPIC_DEFAULT_MODEL,
  API_CONCURRENCY,
  BACKUP_RETRY_MS,
  clearCliCheckCache,
  CLAUDE_SPEC,
  CLI_CONCURRENCY,
  CODEX_SPEC,
  createAdapter,
  createFakeAdapter,
  createRouter,
  createSemaphore,
  resolveCommand,
  runCli,
  type AdapterEnv,
  type AdapterRouter,
  type FakeAdapter,
  type FakeStep,
  type RoutedResult
} from './adapters'
export { buildPrompt, CHAT_LIMIT, imageLine, MAX_EXAMPLES, TECH_RULES, type BuiltPrompt, type PromptTrigger } from './context'
export { maskPrivate } from './mask'
export { barState, unansweredIncoming } from './bar'
export { adoption, ADOPTION_MIN, ADOPTION_SAMPLES, applyDraftOnly, decideShadowSuggestion, discardDraft, DraftError, expireDrafts, FOLLOWUP_DRAFT_TTL_MS, sendDraft, voidDrafts, type Adoption } from './drafts'
export { deliveryOf, runTaskKey } from './delivery'
export { intercept, REPEAT_SIMILARITY, type InterceptInput } from './intercept'
export type { Suggestion, SuggestionKind, SuggestionStatus } from './model'
export { suggestionsFrom } from './suggestions'
export { instruct, instructBlock, InstructError, regenerate } from './instruct'
export { previewPrompt, tryRules, type PreviewInput, type TryResult } from './preview'
export { executeJob, isEngaged, skipReason, type Current, type JobInput, type RunEnd } from './runner'
export { aiOutputSchema, OUTPUT_FORMAT_DOC, parseAiOutput, type AiOutput } from './schema'
export { CATCHUP_REPLY_WINDOW_MS, createAiService, type AiService, type AiServiceOptions } from './service'
export { subscribeAi } from './subscribe'
export {
  AI_STAGE_CHOICES,
  AI_SETTINGS,
  aiSettingsProblems,
  aiSettingsSchema,
  DEFAULT_AI_SETTINGS,
  DEFAULT_BASELINE,
  getAiSettings,
  getQuickInstructions,
  DEFAULT_QUICK_INSTRUCTIONS,
  QUICK_INSTRUCTIONS_SETTING,
  saveQuickInstructions,
  NEVER_AI_STAGES,
  saveAiSettings,
  stageAllowed,
  tierFor,
  type AiSettings
} from './settings'
export { settleAiSuggestions } from './stale'
export { callsSince, visionCallsSince, deleteRunsFor, getRun, listRuns, openDrafts, type AiRun, type RunOutcome, type RunStatus } from './store'
export { editRatio, SMALL_EDIT, similarity, validAmazonUrl, validTkAccount } from './text'
export {
  ADAPTER_KINDS,
  ADAPTER_LABELS,
  AI_TRIGGER_LABELS,
  RUN_TRIGGER_LABELS,
  VISION_ADAPTERS,
  AI_TRIGGERS,
  ERROR_LABELS,
  isCliKind,
  TIER_LABELS,
  TIERS,
  type AdapterConfig,
  type AdapterErrorKind,
  type AdapterKind,
  type AdapterRequest,
  type AdapterResult,
  type AiTrigger,
  type InstructInput,
  type InstructResult,
  instructInputSchema,
  quickInstructionsSchema,
  type RunTrigger,
  type VisionAdapterChoice,
  type ModelAdapter,
  type VisionRequest,
  type Tier,
  UI_ADAPTER_KINDS,
  TODO_KINDS,
  type TodoItem,
  type TodoKind,
  type TodoPerson,
  type TodoView,
  type AiAdoptionView,
  type AiRunDetailView,
  type AiRunView,
  type AiBarState,
  type AiSettingsData,
  type AiSettingsView,
  type AiTestView,
  type KeySlot,
  type UiAdapterConfig,
  type UiAdapterKind
} from './model'
export { noReply, todoView } from './todo'
export { createVisionService, fitSize, parseVision, VISION_KINDS, VISION_MAX_SIDE, VISION_SYSTEM, VISION_WAIT_MS, type ImageTools, type VisionService } from './vision'
export { VISION_ADAPTER_LABELS } from './settings'
