/**
 * M3 的通信契约类型：流程引擎（阶段、关口、意向、规则、通知、待处理、为什么）。
 * 只放类型（与 core/flow 的结构一致，由主进程的类型检查保证），不 import core 和 electron。
 */
export type IntentName = '有兴趣' | '犹豫' | '想要其他产品' | '暂不感兴趣' | '明确拒绝' | '无法判断'
export type TriggerName = 'no_reply' | 'stay' | 'recontact_due'
export type RuleActionName = 'send' | 'remind_me'
export type EntrySendName = 'draft' | 'outbox' | 'off'

export interface FlowLogView {
  id: number
  creatorId: number
  at: number
  kind: 'stage' | 'intent' | 'review' | 'checklist' | 'takeover' | 'scammer' | 'enroll' | 'undo' | 'merge'
  from: string | null
  to: string | null
  reason: string
  auto: boolean
  undoable: boolean
  undoneAt: number | null
}

export interface WhyViewData {
  creatorId: number
  stage: string
  stayMs: number
  missing: string[]
  intent: { value: string | null; source: string | null; reason: string | null; updatedAt: number | null; products: string | null; recontactOn: string | null }
  next: { label: string; at: number; queued: boolean; rule: string } | null
  blockers: string[]
  note: string | null
  takeoverUntil: number | null
  recent: FlowLogView[]
}

export interface FlowAlertView {
  id: number
  key: string
  creatorId: number | null
  kind: 'review' | 'check_form' | 'other_product' | 'video_published' | 'no_template' | 'stay' | 'draft' | 'new_inbound'
  title: string
  body: string
  draft: { taskKey: string; templateId: number; body: string; images: string[]; label: string } | null
  createdAt: number
  doneAt: number | null
}

export interface PendingReplyView {
  creatorId: number
  phone: string
  name: string | null
  stage: string
  lastAt: number
  lastBody: string
  scammer: boolean
}

export interface PendingReviewView {
  creatorId: number
  phone: string
  name: string | null
  stage: string
  waitingMs: number
}

export interface PendingView {
  replies: PendingReplyView[]
  reviews: PendingReviewView[]
  alerts: FlowAlertView[]
}

export interface FlowRuleView {
  id: number
  coopType: string | null
  stage: string
  trigger: TriggerName
  waitMinutes: number
  round: number
  action: RuleActionName
  purpose: string | null
  enabled: boolean
}
export type FlowRuleInputView = Omit<FlowRuleView, 'id'>

export interface FlowSettingsData {
  autoCreateInbound: boolean
  entrySend: EntrySendName
  takeoverHours: number
  takeoverForever: boolean
  recontactDays: number
  intentDescriptions: Record<IntentName, string>
  ownPhones: string[]
}

export interface FlowSettingsView {
  settings: FlowSettingsData
  rules: FlowRuleView[]
  ignored: { phone: string; note: string | null; createdAt: number }[]
  meta: {
    stages: string[]
    coopTypes: string[]
    intents: IntentName[]
    purposes: { value: string; label: string }[]
    triggers: { value: TriggerName; label: string }[]
    actions: { value: RuleActionName; label: string }[]
  }
}

export interface EnrollPreviewView {
  creatorId: number
  phone: string
  name: string | null
  stage: string
  next: string | null
  at: number | null
  note: string | null
}

export interface IntentInputView {
  intent: IntentName
  products?: string | null
  recontactOn?: string | null
  reason?: string | null
}

/** 关口和其他流程操作（一个通道，按 kind 区分；入参在主进程用 zod 校验） */
export type FlowAction =
  | { kind: 'approvePolicy'; id: number; policy: string }
  | { kind: 'rejectUnqualified'; id: number; note: string }
  | { kind: 'reviewVideo'; id: number; pass: boolean; note: string }
  | { kind: 'markFormFilled'; id: number }
  | { kind: 'confirmForm'; id: number; pass: boolean; note: string }
  | { kind: 'advance'; id: number }
  | { kind: 'orderPlaced'; id: number; orderNo: string; eta: string | null }
  | { kind: 'markFeedback'; id: number; note: string }
  | { kind: 'complete'; id: number }
  | { kind: 'markReceived'; id: number }
  | { kind: 'markInfoReceived'; id: number }
  | { kind: 'markVideoReceived'; id: number }
  | { kind: 'markVideoPublished'; id: number; url: string }
  | { kind: 'refuse'; id: number; note: string }
  | { kind: 'setStage'; id: number; stage: string; reason: string }
  | { kind: 'setIntent'; id: number; input: IntentInputView }
  | { kind: 'markScammer'; id: number; reason: string }
  | { kind: 'unmarkScammer'; id: number }
  | { kind: 'ignore'; id: number; note: string | null }
  | { kind: 'endTakeover'; id: number }
  | { kind: 'undo'; logId: number }
  | { kind: 'productImages'; id: number; templateId: number }
  | { kind: 'confirmDraft'; alertId: number; body: string }
  | { kind: 'dismissAlert'; alertId: number }
