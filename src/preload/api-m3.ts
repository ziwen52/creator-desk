/**
 * 流程引擎的通信类型。类型都在 core/flow/model.ts 定义，这里只是别名（界面沿用旧名字）。
 */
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
