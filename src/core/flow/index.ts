/**
 * flow：合作流程引擎。flow_log、flow_rules、flow_alerts、flow_ignored 表归本模块所有。
 * 软件只对「来了消息、时间到了、我点了按钮」做反应；理解消息内容交给 AI（M4，经 AiHooks 接入）；关口必须由我点通过。
 */
export { createFlowEngine, evaluateCreator, FLOW_TICK_MS, handleSent, subscribeFlow, TAKEOVER_CHECK_DELAY_MS, tick, type FlowEngine, type FlowEngineOptions, type TickSummary } from './engine'
export type { AiHooks, FlowContext, FlowNotice, ScheduledStep, StageNotice } from './context'
export { notifyStage } from './notice'
export { ATTENTION_MAX_REMINDERS, ATTENTION_REMIND_MS, clearAttention, listAttention, needsAttention, remindAttention } from './attention'
export { acknowledgeAllNotices, isNotice, isReminder, noReplyNeeded, NOTICE_COLLAPSE_MS, pendingView, remindSnoozed, snoozeCreator, snoozeTime } from './todo'
export { firstLink, HINT_RECENT_MS, hintKind, listHints, noticeMediaHints, useHint, type HintUse } from './hints'
export { itemArrived, itemHandled, settleSuggestions } from './stale'
export { AI_SUGGESTIONS, aiSuggestionProblem, applyAiSuggestion, fillAiFields, aiTransitionsFor, evidenceFrom, isActiveForAi, NO_EVIDENCE, notifyMe, type AiEvidence, type AiStageResult, type ExtractedFields } from './ai-actions'
export { checkTakeover, creatorKey, handleIncoming, shouldAutoCreate, type IncomingMessage } from './inbound'
export { resolvePendingPhone } from './resolve'
export { planFor, todoKey, visitStart, type NextStep, type Plan } from './plan'
export {
  ACTION_LABELS,
  ACTIONS,
  DEFAULT_RULES,
  deleteRule,
  ensureDefaultRules,
  listRules,
  resetRules,
  ruleInputSchema,
  saveRule,
  TRIGGER_LABELS,
  TRIGGERS,
  type FlowRule,
  type RuleAction,
  type RuleInput,
  type Trigger
} from './rules'
export { DEFAULT_FLOW_SETTINGS, FLOW_SETTINGS, flowSettingsProblems, getFlowSettings, saveFlowSettings, type FlowSettings } from './settings'
export {
  beforeExplain,
  END_STAGES,
  FlowError,
  isEndStage,
  isManualStage,
  coopBranch,
  MANUAL_STAGES,
  PREP_STAGE,
  stamp,
  TAKEOVER_FOREVER
} from './stages'
export {
  approveItem,
  CHECK_ITEMS,
  checklistOf,
  enterExplain,
  ITEM_LABELS,
  markArrived,
  itemState,
  fieldFilled,
  isDone,
  isAwaitingReview,
  missingFromCreator,
  RECEIVED_ITEMS,
  rejectItem,
  setPolicy,
  skipItem,
  unfinishedItems,
  type CheckItem,
  type ItemState,
  type ReceivedItem
} from './checklist'
export { listIgnored, listLog, listOpenAlerts, type AlertKind, type DraftPayload, type FlowAlert, type FlowLogEntry, type IgnoredPhone } from './store'
export {
  advance,
  advanceTarget,
  complete,
  markFeedback,
  markVideoPublished,
  markReceived,
  orderPlaced,
  refuseExplicitly,
  rejectUnqualified,
  setStageManually
} from './gates'
export {
  dismissAlert,
  endTakeover,
  pauseAi,
  forgetCreators,
  ignoreCreator,
  markScammer,
  sendAiImages,
  sendProductImages,
  sendTemplate,
  setIntentNote,
  undoLog,
  unignorePhone,
  unmarkScammer
} from './actions'
export {
  flowActionSchema,
  flowRuleSchema,
  type FlowAction,
  type FlowAlertWithPhone,
  type FlowSettingsView,
  type PendingView,
  type SnoozeChoice,
  SNOOZE_CHOICES,
  type PhoneFixResult,
  type RecheckResult,
  type PhoneIssue
} from './model'
export { enroll, explain, pendingReplies, pendingReviews, previewEnroll, type EnrollPreviewRow, type PendingReply, type PendingReview, type WhyView } from './why'
export { enqueueOpeners } from './openers'
export { handleNotRegistered, handleOpenNotRegistered, isPhoneCheck, migrateNotRegistered, needsNotRegisteredMigration, recheckRegistration, type NotRegisteredOutcome, type RecheckOptions } from './registration'
export { fixPhones, phoneIssues, requeueNotRegistered } from './phone-fix'
