/**
 * M2 的通信契约类型：达人、话术与品牌、发件箱、安全阀。
 * 只放类型（与 core 的结构一致，由主进程的类型检查保证），不 import core 和 electron。
 */
export interface CreatorView {
  id: number
  phone: string
  name: string | null
  tkAccount: string | null
  followers: number | null
  country: string | null
  brand: string | null
  coopType: string | null
  stage: string
  stageUpdatedAt: number | null
  styleColor: string | null
  wishlistUrl: string | null
  orderNo: string | null
  eta: string | null
  videoUrl: string | null
  takeoverUntil: number | null
  note: string | null
  blacklisted: boolean
  fromHistory: boolean
  source: string | null
  amazonUrl: string | null
  policy: string | null
  /** 合作政策里「可以告诉达人」的部分（AI 只看得到这部分） */
  policyShare: string | null
  /** TK 账号 / 亚马逊主页是 AI 提取的，待我确认 */
  tkAccountAi: boolean
  amazonUrlAi: boolean
  /** 合作清单：亚马逊主页 + TK 账号（未收到 / 待审核 / 通过 / 跳过） */
  profileStatus: string
  profileNote: string | null
  profileAt: number | null
  policyAt: number | null
  /** 合作清单：验证视频（未收到 / 待审核 / 通过 / 跳过） */
  videoStatus: string
  videoNote: string | null
  videoAt: number | null
  /** 合作清单：报名填表（未填 / 待核对 / 通过 / 跳过） */
  formStatus: string
  formNote: string | null
  formAt: number | null
  intent: string | null
  intentProducts: string | null
  recontactOn: string | null
  intentSource: string | null
  intentReason: string | null
  intentUpdatedAt: number | null
  scammer: boolean
  blacklistReason: string | null
  enrolledAt: number | null
  /** 号码待解析：只拿到 LID，phone 暂时是 LID 对话标识 */
  phonePending: boolean
  createdAt: number
  updatedAt: number | null
}

/** 黑名单 / 骗子不在这里改（只能「标记为骗子」） */
export type CreatorPatchView = Partial<
  Omit<CreatorView, 'id' | 'phone' | 'phonePending' | 'stageUpdatedAt' | 'createdAt' | 'updatedAt' | 'blacklisted' | 'scammer' | 'blacklistReason'>
>

export interface CreatorFilterView {
  search?: string
  stages?: string[]
  brands?: string[]
  noBrand?: boolean
  blacklisted?: boolean
  fromHistory?: boolean
  scammer?: boolean
  /** 来源：outreach 主动建联 / inbound 主动联系 / history 历史数据 */
  origin?: 'outreach' | 'inbound' | 'history'
  /** 合作清单：资料 / 视频 / 填表等我审核、任一项等我审核、还有缺项、都处理完了 */
  checklist?: 'profile_review' | 'video_review' | 'form_review' | 'any_review' | 'missing' | 'ready'
}

export type ImportFieldName =
  | 'ignore'
  | 'phone'
  | 'name'
  | 'tkAccount'
  | 'followers'
  | 'country'
  | 'brand'
  | 'coopType'
  | 'stage'
  | 'note'
  | 'historyStatus'
  | 'historyIntent'
  | 'historyStage'

export type ImportSource = { kind: 'paste'; text: string } | { kind: 'file'; name: string; bytes: Uint8Array }

export interface ImportTable {
  table: string[][]
  mapping: ImportFieldName[]
}

export interface ImportPreviewRow {
  line: number
  rawPhone: string
  phone: string
  status: 'new' | 'invalid' | 'duplicate' | 'exists'
  reason: string
  fields: CreatorPatchView
  stage: string | null
  unknown: string | null
}

export interface ImportPreviewView {
  history: boolean
  rows: ImportPreviewRow[]
  counts: { new: number; invalid: number; duplicate: number; exists: number; needsStage: number }
  addressColumns: string[]
}

export interface CreatorsMeta {
  stages: string[]
  coopTypes: string[]
  brands: string[]
  importFields: { value: ImportFieldName; label: string }[]
  defaultCountryCode: string
}

export type SendModeName = 'auto' | 'manual'

export interface OpenerResultView {
  added: number
  existing: number
  skipped: { creatorId: number; phone: string | null; reason: string }[]
}

/** 素材库用途：开场白 / 产品图片 / 范例（范例带用途标签） */
export type PurposeName = 'opener' | 'product_images' | 'example'
export type ExampleTagName = 'reply' | 'followup' | 'nudge' | 'ask_info' | 'ask_video' | 'form_link' | 'stage_notice' | 'recontact'

export interface BrandView {
  id: number
  name: string
  tkAccount: string | null
  hashtags: string | null
  disclosure: string | null
  videoRequirements: string | null
  facts: string | null
  links: string | null
  images: string[]
  /** 广告披露提醒（黄色，只提醒不阻止保存） */
  warnings: string[]
  createdAt: number
  updatedAt: number
}
export type BrandInputView = Omit<BrandView, 'id' | 'createdAt' | 'updatedAt' | 'warnings'>

export interface TemplateView {
  id: number
  code: string
  name: string
  purpose: PurposeName
  tag: ExampleTagName | null
  round: number | null
  stages: string[]
  brands: string[]
  body: string
  images: string[]
  enabled: boolean
  createdAt: number
  updatedAt: number
}
export type TemplateInputView = Omit<TemplateView, 'id' | 'code' | 'createdAt' | 'updatedAt'>

export interface ImportedTemplateView {
  category: string
  name: string
  purpose: PurposeName
  tag: ExampleTagName | null
  round: number | null
  stages: string[]
  brands: string[]
  body: string
  note: string
  images: string[]
  enabled: boolean
  warnings: string[]
}

export interface TemplatesMeta {
  variables: string[]
  defaultName: string
}

export type TaskStatusName = 'pending' | 'sending' | 'sent' | 'failed' | 'cancelled'

export interface OutboxTaskView {
  id: number
  key: string
  kind: 'open' | 'follow' | 'other'
  creatorId: number | null
  phone: string
  scheduledAt: number
  body: string
  images: string[]
  templateId: number | null
  source: string
  mode: SendModeName
  status: TaskStatusName
  attempts: number
  partsSent: number
  reason: string | null
  nextTryAt: number | null
  sendingAt: number | null
  sentAt: number | null
  createdAt: number
  updatedAt: number
  /** 附加信息（如还缺哪几项） */
  meta: Record<string, unknown> | null
}

export interface SafetyConfigView {
  minIntervalSec: number
  maxIntervalSec: number
  dailyLimit: number
  windowStart: string
  windowEnd: string
  /** 全天可发送：打开后不按时间段拦截，开始 / 结束时间保留 */
  windowAllDay: boolean
  warmupEnabled: boolean
  warmupStartedAt: number | null
  perCreatorDailyAuto: number
  healthSampleSize: number
  healthMinSamples: number
  maxFailureRate: number
  maxRefusalRate: number
}

export interface OutboxSettingsView {
  defaultMode: SendModeName
  expireHours: number
  defaultName: string
}

/** 「设置」页的「发送节奏与安全」 */
export interface SendSettingsView {
  isDev: boolean
  /** 随机间隔最小值的下限（正式 30 秒，开发 5 秒） */
  intervalFloor: number
  /** 正式模式的下限（开发模式下用于标注「仅开发模式」） */
  productionFloor: number
  safety: SafetyConfigView
  outbox: OutboxSettingsView
  status: {
    usedToday: number
    /** 今天实际生效的上限 */
    limit: number
    /** 设置的每日上限 */
    base: number
    /** 预热：day 从 1 起，可能超过 totalDays（预热已结束） */
    warmup: { day: number; totalDays: number; limitToday: number } | null
    inWindow: boolean
    nextSend: { at: number | null; reason: string }
    state: 'normal' | 'throttled' | 'stopped'
    stopReason: string | null
    throttleReason: string | null
    health: { samples: number; failureRate: number; refusalRate: number; abnormal: boolean }
  }
  recentChanges: { id: number; at: number; label: string; from: string; to: string }[]
}

export interface SendSettingsPatch {
  safety?: Partial<Omit<SafetyConfigView, 'warmupStartedAt'>> & { warmupStartedAt?: number | null }
  outbox?: Partial<OutboxSettingsView>
}

export interface OutboxStatusView {
  counts: Record<TaskStatusName, number>
  awaitingManual: number | null
  /** 最近一次 tick 的结果说明（如「随机间隔，10:32 后再发」） */
  lastTick: { outcome: string; reason: string | null; at: number } | null
}
