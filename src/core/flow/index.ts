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
export { DEFAULT_FLOW_SETTINGS, flowSettingsProblems, getFlowSettings, saveFlowSettings, type EntrySend, type FlowSettings } from './settings'
export { INTENTS, isIntent, type Intent } from './intents'
export { findAmazonProfile, findTkAccount, findTkVideo, isVideoMessage } from './signals'
export {
  beforeExplain,
  END_STAGES,
  FlowError,
  GATE_STAGES,
  isGate,
  isTkVideo,
  MANUAL_STAGES,
  TAKEOVER_FOREVER,
  WAITING_STAGES
} from './stages'
export { listIgnored, listLog, listOpenAlerts, type AlertKind, type DraftPayload, type FlowAlert, type FlowLogEntry, type IgnoredPhone } from './store'
export {
  advance,
  advanceTarget,
  approvePolicy,
  complete,
  confirmForm,
  markFeedback,
  markFormFilled,
  markReceived,
  orderPlaced,
  refuseExplicitly,
  rejectUnqualified,
  reviewVideo,
  setStageManually
} from './gates'
export {
  confirmDraft,
  dismissAlert,
  endTakeover,
  forgetCreators,
  ignoreCreator,
  markScammer,
  sendProductImages,
  setIntent,
  undoLog,
  unignorePhone,
  unmarkScammer,
  type IntentInput
} from './actions'
export { enroll, explain, missingItems, pendingReplies, pendingReviews, previewEnroll, type EnrollPreviewRow, type PendingReply, type PendingReview, type WhyView } from './why'
