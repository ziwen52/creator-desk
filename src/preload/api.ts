/**
 * 界面拿到的 window.api 的类型，以及界面沿用的旧类型名。
 * window.api 由 IPC 契约（src/contract）推出；数据结构都在 core 的 model.ts 定义，这里只有别名，不手写类型。
 */
import type { ApiOf, Contract } from '../contract'
import type { ConnectionStatus, ConnectionStatusView } from '../core/connection/model'
import type { CatchUpResult, Conversation, MessageSource, StoredMessage } from '../core/messages/model'
import type { Creator, CreatorFilter, CreatorPatch, CreatorsMeta, ImportField, ImportPreview, ImportSource, ImportTable, PreviewRow } from '../core/creators/model'
import type { Brand, BrandFields, ImportedTemplate, Purpose, Template, TemplateFields, TemplatesMeta } from '../core/templates/model'
import type { OpenerResult, OutboxSettings, OutboxStatusView, OutboxTask, SendMode, SendSettingsPatch, SendSettingsView, TaskStatus } from '../core/outbox/model'
import type { SafetyConfig } from '../core/safety/model'
import type {
  CheckItem,
  EnrollPreviewRow,
  FlowAction,
  FlowAlertWithPhone,
  FlowLogEntry,
  FlowRule,
  FlowSettings,
  FlowSettingsView,
  ItemState,
  PendingReply,
  PendingReview,
  PendingView,
  ReceivedItem,
  RuleAction,
  Trigger,
  WhyView
} from '../core/flow/model'
import type {
  AiAdoptionView,
  AiBarState,
  AiOutput,
  AiRunDetailView,
  AiRunView,
  AiSettingsData,
  AiSettingsView,
  AiTestView,
  AiTrigger,
  KeySlot,
  Suggestion,
  TodoItem,
  TodoKind,
  TodoPerson,
  TodoView,
  Tier,
  TryResult,
  UiAdapterConfig,
  UiAdapterKind
} from '../core/ai/model'
import type { LinkEntry } from '../core/templates/model'
import type { SettingFieldView, SettingsCatalogView, SettingsPagePatch } from '../core/db/model'

export type CreatorDeskApi = ApiOf<Contract>
export type { ActiveChatView, AppInfo, ConnectionSelfCheck, EventStat, SettingWidget, UpdateStateView, ViewBounds } from '../contract'
export type { SettingFieldView, SettingsCatalogView, SettingsPagePatch }

export type ConnectionStatusName = ConnectionStatus
export type { ConnectionStatusView }
export type MessageSourceName = MessageSource
export type ConversationView = Conversation
export type MessageView = StoredMessage
export type CatchUpView = CatchUpResult

/** 达人相关的类型都在 core/creators/model.ts 定义，这里只是别名（界面沿用旧名字） */
export type CreatorView = Creator
/** 黑名单 / 骗子不在这里改（只能「标记为骗子」） */
export type CreatorPatchView = Omit<CreatorPatch, 'blacklisted' | 'scammer' | 'blacklistReason'>
export type CreatorFilterView = CreatorFilter
export type ImportFieldName = ImportField
export type { CreatorsMeta, ImportSource, ImportTable }
export type ImportPreviewRow = PreviewRow
export type ImportPreviewView = ImportPreview

export type SendModeName = SendMode
export type OpenerResultView = OpenerResult

/** 素材库、品牌的类型都在 core/templates/model.ts 定义，这里只是别名 */
export type PurposeName = Purpose
export type BrandView = Brand
export type BrandInputView = BrandFields
export type TemplateView = Template
export type TemplateInputView = TemplateFields
export type ImportedTemplateView = ImportedTemplate
export type { TemplatesMeta }

/** 发件箱、安全阀的类型在 core/outbox/model.ts、core/safety/model.ts 定义，这里只是别名 */
export type TaskStatusName = TaskStatus
export type OutboxTaskView = OutboxTask
export type SafetyConfigView = SafetyConfig
export type OutboxSettingsView = OutboxSettings
export type { OutboxStatusView, SendSettingsPatch, SendSettingsView }

export type TriggerName = Trigger
export type RuleActionName = RuleAction
export type CheckItemName = CheckItem
export type ReceivedItemName = ReceivedItem
export type ChecklistItemView = ItemState
export type FlowLogView = FlowLogEntry
export type WhyViewData = WhyView
export type FlowAlertView = FlowAlertWithPhone
export type PendingReplyView = PendingReply
export type PendingReviewView = PendingReview
export type FlowRuleView = FlowRule
/** 界面编辑中的规则（阶段先按字符串，保存时校验） */
export type FlowRuleInputView = Omit<FlowRule, 'id'>
export type FlowSettingsData = FlowSettings
export type EnrollPreviewView = EnrollPreviewRow
export type { FlowAction, FlowSettingsView, PendingView }

export type AiTriggerName = AiTrigger
export type TierName = Tier
export type AdapterKindName = UiAdapterKind
export type AdapterConfigView = UiAdapterConfig
export type AiOutputView = AiOutput
export type AiTryView = TryResult
export type SuggestionView = Suggestion
export type AiBarStateView = AiBarState
export type LinkEntryView = LinkEntry
export type { TodoItem, TodoKind, TodoPerson, TodoView }
export type { AiAdoptionView, AiRunDetailView, AiRunView, AiSettingsData, AiSettingsView, AiTestView, KeySlot }
