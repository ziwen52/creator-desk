/** AI 回复的通信类型。类型都在 core/ai/model.ts 定义，这里只是别名（界面沿用旧名字）。 */
import type {
  AiAdoptionView,
  AiOutput,
  AiRunDetailView,
  AiRunView,
  AiSettingsData,
  AiSettingsView,
  AiTestView,
  AiTrigger,
  KeySlot,
  Suggestion,
  Tier,
  TryResult,
  UiAdapterConfig,
  UiAdapterKind
} from '../core/ai/model'
import type { LinkEntry } from '../core/templates/model'

export type AiTriggerName = AiTrigger
export type TierName = Tier
export type AdapterKindName = UiAdapterKind
export type AdapterConfigView = UiAdapterConfig
export type AiOutputView = AiOutput
export type AiTryView = TryResult
export type SuggestionView = Suggestion
export type LinkEntryView = LinkEntry
export type { AiAdoptionView, AiRunDetailView, AiRunView, AiSettingsData, AiSettingsView, AiTestView, KeySlot }
