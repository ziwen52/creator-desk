/** flow 对外的数据结构（只依赖 zod 和别的 model.ts，界面也用 import type 引用）。 */
import { z } from 'zod'
import { STAGES } from '../stages'

// ---------- 流程规则 ----------

export const TRIGGERS = ['no_reply', 'stay', 'recontact_due', 'review_due'] as const
export type Trigger = (typeof TRIGGERS)[number]
export const TRIGGER_LABELS: Record<Trigger, string> = {
  no_reply: '对方没回复',
  stay: '阶段停留',
  recontact_due: '到了再联系日期',
  review_due: '清单项待审核'
}
export const ACTIONS = ['send', 'remind_me'] as const
export type RuleAction = (typeof ACTIONS)[number]
export const ACTION_LABELS: Record<RuleAction, string> = { send: '让 AI 给达人写消息', remind_me: '只提醒我' }

/** 流程规则里我能填的部分（保存时校验）；规则本身 = 这些 + 编号 */
export const ruleInputSchema = z
  .object({
    /** 为空 = 全部合作类型 */
    coopType: z.string().trim().max(40).nullable(),
    stage: z.enum(STAGES),
    trigger: z.enum(TRIGGERS),
    waitMinutes: z.number().int().min(0).max(60 * 24 * 365),
    round: z.number().int().min(1).max(20),
    action: z.enum(ACTIONS),
    enabled: z.boolean()
  })
  .strict()
export type RuleInput = z.infer<typeof ruleInputSchema>
/** 存着的规则：阶段按原样读出（可能是旧数据里的阶段名） */
export const flowRuleSchema = ruleInputSchema.extend({ id: z.number().int(), stage: z.string() })
export type FlowRule = z.infer<typeof flowRuleSchema>

// ---------- 合作清单 ----------

export const CHECK_ITEMS = ['amazon', 'tk', 'policy', 'video', 'form'] as const
export type CheckItem = (typeof CHECK_ITEMS)[number]
/** 需要达人提供、由我审核的四项（合作政策是我定的） */
export const RECEIVED_ITEMS = ['amazon', 'tk', 'video', 'form'] as const
export type ReceivedItem = (typeof RECEIVED_ITEMS)[number]

export const ITEM_LABELS: Record<CheckItem, string> = { amazon: '亚马逊主页', tk: 'TK 账号', policy: '合作政策', video: '验证视频', form: '报名填表' }

export interface ItemState {
  item: CheckItem
  label: string
  status: string
  note: string | null
  at: number | null
}

// ---------- 变化记录、通知、忽略名单 ----------

export type LogKind = 'stage' | 'intent' | 'review' | 'checklist' | 'takeover' | 'scammer' | 'enroll' | 'undo' | 'merge'

export interface FlowLogEntry {
  id: number
  creatorId: number
  at: number
  kind: LogKind
  from: string | null
  to: string | null
  reason: string
  auto: boolean
  /** 能否一键撤销（自动推进、还没撤销过） */
  undoable: boolean
  undoneAt: number | null
}

/** check_form / draft / video_published 只剩旧数据（M3.1 起不再产生） */
export type AlertKind = 'review' | 'ready' | 'check_form' | 'other_product' | 'video_published' | 'no_template' | 'stay' | 'draft' | 'new_inbound' | 'ai' | 'todo' | 'attention' | 'hint'

export interface DraftPayload {
  taskKey: string
  templateId: number
  body: string
  images: string[]
  label: string
}

export interface FlowAlert {
  id: number
  key: string
  creatorId: number | null
  kind: AlertKind
  title: string
  body: string
  draft: DraftPayload | null
  createdAt: number
  doneAt: number | null
  /** 「需要你处理」：已经再提醒了几次、上次提醒的时间 */
  reminders: number
  notifiedAt: number | null
}

export interface IgnoredPhone {
  phone: string
  note: string | null
  createdAt: number
}

// ---------- 「为什么」、待处理、纳入 ----------

export interface WhyView {
  creatorId: number
  stage: string
  stayMs: number
  /** 合作清单五项：状态、备注（打回 / 跳过的原因）、更新时间 */
  checklist: ItemState[]
  intent: { note: string | null; source: string | null; updatedAt: number | null; recontactOn: string | null }
  next: { label: string; at: number; queued: boolean; rule: string } | null
  /** 不会自动发送的原因 */
  blockers: string[]
  note: string | null
  takeoverUntil: number | null
  /** 暂停 AI（只能我点恢复） */
  aiPaused: boolean
  recent: FlowLogEntry[]
}

export interface PendingReply {
  creatorId: number
  phone: string
  name: string | null
  stage: string
  lastAt: number
  lastBody: string
  scammer: boolean
  /** 同一位达人的通知（新达人主动联系等）并进这一条 */
  notices: FlowAlertWithPhone[]
}

/** 「稍后提醒」：1 小时 / 今天晚些 / 明天 */
export const SNOOZE_CHOICES = ['1h', 'later', 'tomorrow'] as const
export type SnoozeChoice = (typeof SNOOZE_CHOICES)[number]

/** 「等你审核」的一项：某达人 · 某清单项待审核（一位达人可以同时有好几项） */
export interface PendingReview {
  creatorId: number
  phone: string
  name: string | null
  item: ItemState['item']
  label: string
  status: string
  waitingMs: number
}

export interface EnrollPreviewRow {
  creatorId: number
  phone: string
  name: string | null
  stage: string
  next: string | null
  at: number | null
  note: string | null
}

/** 「检查号码格式」：疑似缺了国家区号的号码 */
export interface PhoneIssue {
  creatorId: number
  name: string | null
  /** 现在存的号码（10 位） */
  phone: string
  /** 补上默认国家区号后的号码 */
  fixed: string
  /** 补好的号码已经有记录：修正时合并进这条 */
  mergeWith: number | null
  /** 因「号码未注册」失败的开场白条数 */
  failedOpeners: number
  /** 这 10 位当国际号码也有效（比如有的国家号码就是 10 位），只因为发送时未注册才列出来：默认不勾选 */
  ambiguous: boolean
}

export interface PhoneFixResult {
  fixed: number
  merged: number
  /** 修正后的达人（合并的是合并进去的那条） */
  creatorIds: number[]
  /** 这些达人因「号码未注册」失败的开场白（可以批量重新排队） */
  failedOpeners: number
  /** 以前提示未注册、号码改过之后要自动重新检查一次的达人 */
  recheck: number[]
}

/** 「重新检查」号码有没有注册 WhatsApp 的结果（各几位） */
export interface RecheckResult {
  /** 已注册（标了未注册的已经改回来） */
  registered: number
  /** 仍未注册 */
  unregistered: number
  /** 未注册、但可能缺了 +1：进了「需要你处理」 */
  needCheck: number
  /** 没查成（断开、出错、达人已删除） */
  failed: number
}

/** 「需要你处理」和普通通知带上号码（打开对话用） */
export type FlowAlertWithPhone = FlowAlert & { phone: string | null }

export interface PendingView {
  /** 「需要你处理」：每位达人最多一条，永远排在最上面 */
  attention: FlowAlertWithPhone[]
  replies: PendingReply[]
  reviews: PendingReview[]
  /** 一键提示、提醒类和普通通知（不含「需要你处理」） */
  alerts: FlowAlertWithPhone[]
  /** 超过 3 天自动收起的通知 */
  collapsed: FlowAlertWithPhone[]
  /** 设了「稍后提醒」、还没到点的达人（不出现在待办和「下一个」里） */
  snoozed: { creatorId: number; phone: string; until: number }[]
}

// ---------- 流程设置 ----------

/** 流程设置的字段和类型（只校验类型；数值是否合理由 flow/settings.ts 检查，给出中文提示） */
export const flowSettingsSchema = z.object({
  /** 自动给主动联系的号码建档 */
  autoCreateInbound: z.boolean(),
  /** 人工参与时长（小时）：我手动发消息后，AI 只写草稿的时长，到期回到全局档位 */
  takeoverHours: z.number(),
  /** 人工参与直到我点「恢复自动」 */
  takeoverForever: z.boolean(),
  /** 「需要你处理」的桌面通知带提示音 */
  attentionSound: z.boolean(),
  /** 「需要你处理」没处理时隔多久再提醒（分钟） */
  attentionRemindMinutes: z.number(),
  /** 「需要你处理」最多再提醒几次（0 = 不再提醒） */
  attentionMaxReminders: z.number(),
  /** 暂不感兴趣时默认多少天后再联系 */
  recontactDays: z.number(),
  /** 我自己的号码（这些号码发来的消息不建档） */
  ownPhones: z.array(z.string().max(100)).max(100)
})
export type FlowSettings = z.infer<typeof flowSettingsSchema>

export interface FlowSettingsView {
  settings: FlowSettings
  rules: FlowRule[]
  ignored: IgnoredPhone[]
  meta: {
    stages: string[]
    coopTypes: string[]
    triggers: { value: Trigger; label: string }[]
    actions: { value: RuleAction; label: string }[]
  }
}

// ---------- 流程操作 ----------

const positiveId = z.number().int().positive()
const text = (max: number) => z.string().max(max)
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable()
const item = z.enum(RECEIVED_ITEMS)

/** 关口和其他流程操作（一个通道，按 kind 区分） */
export const flowActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('itemArrived'), id: positiveId, item }),
  z.object({ kind: z.literal('itemApprove'), id: positiveId, item }),
  z.object({ kind: z.literal('itemReject'), id: positiveId, item, reason: text(2000) }),
  z.object({ kind: z.literal('itemSkip'), id: positiveId, item, reason: text(2000) }),
  z.object({ kind: z.literal('setPolicy'), id: positiveId, policy: text(5000) }),
  z.object({ kind: z.literal('enterExplain'), id: positiveId, confirmed: z.boolean() }),
  z.object({ kind: z.literal('rejectUnqualified'), id: positiveId, note: text(2000) }),
  z.object({ kind: z.literal('advance'), id: positiveId }),
  z.object({ kind: z.literal('orderPlaced'), id: positiveId, orderNo: text(100), eta: date }),
  z.object({ kind: z.literal('markFeedback'), id: positiveId, note: text(2000) }),
  z.object({ kind: z.literal('complete'), id: positiveId }),
  z.object({ kind: z.literal('markReceived'), id: positiveId }),
  z.object({ kind: z.literal('markVideoPublished'), id: positiveId, url: text(500) }),
  z.object({ kind: z.literal('refuse'), id: positiveId, note: text(1000) }),
  z.object({ kind: z.literal('setStage'), id: positiveId, stage: text(40), reason: text(500), recontactOn: date.optional() }),
  z.object({ kind: z.literal('setIntentNote'), id: positiveId, note: text(1000).nullable() }),
  z.object({ kind: z.literal('markScammer'), id: positiveId, reason: text(1000) }),
  z.object({ kind: z.literal('unmarkScammer'), id: positiveId }),
  z.object({ kind: z.literal('ignore'), id: positiveId, note: text(200).nullable() }),
  z.object({ kind: z.literal('endTakeover'), id: positiveId }),
  z.object({ kind: z.literal('pauseAi'), id: positiveId }),
  z.object({ kind: z.literal('undo'), logId: positiveId }),
  z.object({ kind: z.literal('productImages'), id: positiveId, templateId: positiveId }),
  z.object({ kind: z.literal('sendTemplate'), id: positiveId, templateId: positiveId }),
  z.object({ kind: z.literal('dismissAlert'), alertId: positiveId }),
  z.object({ kind: z.literal('noReply'), id: positiveId }),
  z.object({ kind: z.literal('snooze'), id: positiveId, choice: z.enum(SNOOZE_CHOICES) }),
  z.object({ kind: z.literal('ackNotices') }),
  /** 一键提示：收到视频 → 设为验证视频；收到链接 → 填为亚马逊主页 / TK 账号（value 是我确认后的文字） */
  z.object({ kind: z.literal('useHint'), alertId: positiveId, use: z.enum(['video', 'amazonUrl', 'tkAccount']), value: text(500).nullable().optional() })
])
export type FlowAction = z.infer<typeof flowActionSchema>

// ---------- 界面提交的入参 ----------

/** 「流程设置」保存时提交的部分修改：只校验类型，数值是否合理由 core 检查 */
export const flowSettingsPatchSchema = flowSettingsSchema.partial().strict()

/** 一批达人编号（纳入流程） */
export const enrollIdsSchema = z.array(z.number().int().positive()).min(1).max(10_000)
