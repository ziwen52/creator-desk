/**
 * M3 的通信契约类型：流程引擎（阶段、合作清单、意向、规则、通知、待处理、为什么）。
 * 只放类型（与 core/flow 的结构一致，由主进程的类型检查保证），不 import core 和 electron。
 */
export type IntentName = '有兴趣' | '犹豫' | '想要其他产品' | '暂不感兴趣' | '明确拒绝' | '无法判断'
export type TriggerName = 'no_reply' | 'stay' | 'recontact_due' | 'review_due'
export type RuleActionName = 'send' | 'remind_me'
/** 合作清单项：亚马逊主页 + TK 账号 / 合作政策 / 验证视频 / 报名填表 */
export type CheckItemName = 'profile' | 'policy' | 'video' | 'form'
export type ReceivedItemName = Exclude<CheckItemName, 'policy'>

export interface ChecklistItemView {
  item: CheckItemName
  label: string
  /** 未收到 / 待审核 / 通过 / 跳过；填表：未填 / 待核对 / 通过 / 跳过；政策：未定 / 已定 */
  status: string
  /** 打回 / 跳过的原因（政策：政策内容） */
  note: string | null
  at: number | null
}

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
  checklist: ChecklistItemView[]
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
  kind: 'review' | 'ready' | 'check_form' | 'other_product' | 'video_published' | 'no_template' | 'stay' | 'draft' | 'new_inbound' | 'ai'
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

/** 「等你审核」的一项：某达人 · 某清单项待审核 */
export interface PendingReviewView {
  creatorId: number
  phone: string
  name: string | null
  item: CheckItemName
  label: string
  status: string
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
  | { kind: 'itemArrived'; id: number; item: ReceivedItemName }
  | { kind: 'itemApprove'; id: number; item: ReceivedItemName }
  | { kind: 'itemReject'; id: number; item: ReceivedItemName; reason: string }
  | { kind: 'itemSkip'; id: number; item: ReceivedItemName; reason: string }
  | { kind: 'setPolicy'; id: number; policy: string }
  | { kind: 'enterExplain'; id: number; confirmed: boolean }
  | { kind: 'rejectUnqualified'; id: number; note: string }
  | { kind: 'advance'; id: number }
  | { kind: 'orderPlaced'; id: number; orderNo: string; eta: string | null }
  | { kind: 'markFeedback'; id: number; note: string }
  | { kind: 'complete'; id: number }
  | { kind: 'markReceived'; id: number }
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
  | { kind: 'sendTemplate'; id: number; templateId: number }
  | { kind: 'dismissAlert'; alertId: number }
