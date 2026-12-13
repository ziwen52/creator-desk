/**
 * flow：合作流程引擎。flow_log、flow_rules、flow_alerts、flow_ignored 表归本模块所有。
 * 只处理明确的信号（链接、视频、退订说法、时间到了）；关口必须由我点通过；话术全部来自话术库。
 */
export { createFlowEngine, evaluateCreator, FLOW_TICK_MS, handleSent, TAKEOVER_CHECK_DELAY_MS, tick, type FlowEngine, type FlowEngineOptions, type TickSummary } from './engine'
export type { FlowContext, FlowNotice } from './context'
export { checkTakeover, creatorKey, handleIncoming, shouldAutoCreate, type IncomingMessage } from './inbound'
export { resolvePendingPhone } from './resolve'
export { planFor, visitStart, type NextStep, type Plan } from './plan'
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
export { DEFAULT_FLOW_SETTINGS, flowSettingsProblems, getFlowSettings, saveFlowSettings, type FlowSettings } from './settings'
export { INTENTS, isIntent, type Intent } from './intents'
export {
  beforeExplain,
  END_STAGES,
  FlowError,
  isTkVideo,
  MANUAL_STAGES,
  PREP_STAGE,
  TAKEOVER_FOREVER
} from './stages'
export {
  approveItem,
  CHECK_ITEMS,
  checklistOf,
  enterExplain,
  ITEM_LABELS,
  markArrived,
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
  forgetCreators,
  ignoreCreator,
  markScammer,
  sendProductImages,
  sendTemplate,
  setIntent,
  undoLog,
  unignorePhone,
  unmarkScammer,
  type IntentInput
} from './actions'
export { enroll, explain, pendingReplies, pendingReviews, previewEnroll, type EnrollPreviewRow, type PendingReply, type PendingReview, type WhyView } from './why'
