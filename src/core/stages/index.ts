/**
 * stages：阶段配置表（基础层，不依赖任何模块，界面也直接用）。所有合作阶段和它们的属性只在这里定义。
 * 其他地方只问「这个阶段是不是人工阶段 / 结束 / 能不能发产品图……」（`stageIs`），用 `STAGE.xxx` 引用阶段，不写阶段名。
 *
 * - 阶段名同时是数据库里存的值、界面上显示的文字和发给 AI 的词，所以改名要配一个迁移（改数据）。
 * - 这个文件不 import 任何东西：界面也直接用它（`tests/core/boundaries.test.ts` 检查）。
 * - 源代码里除了本文件和迁移，不许出现阶段名字面量（`tests/core/stage-literals.test.ts` 检查）。
 *
 * 顺序见 docs/architecture.md「流程引擎」。合作准备中是「一个阶段 + 一张清单」，清单项的通过 / 打回 / 跳过和进入产品讲解都由我操作。
 * 「已收货」之后按合作类型分叉；暂不感兴趣 / 明确拒绝 / 不符合要求 / 未注册 WhatsApp 是结束状态。
 */

/** 代码里引用阶段一律用这里的常量 */
export const STAGE = {
  uncontacted: '未联系',
  connected: '已建联',
  talking: '沟通中',
  prep: '合作准备中',
  explain: '产品讲解',
  toOrder: '待下单',
  shipped: '已寄样',
  received: '已收货',
  videoPosted: '视频已发布',
  feedback: '已收到反馈',
  done: '已完成',
  notNow: '暂不感兴趣',
  refused: '明确拒绝',
  unqualified: '不符合要求',
  /** 号码没有注册 WhatsApp：批量建联不选，重新检查后可以改回（0.7.4） */
  notRegistered: '未注册 WhatsApp'
} as const

export type StageKey = keyof typeof STAGE
export type Stage = (typeof STAGE)[StageKey]

/** 阶段的属性。没写的属性都是 false。 */
export interface StageProps {
  /** 合作准备中：一个阶段 + 一张清单 */
  checklist?: boolean
  /** 人工阶段：程序不生成任何给达人的自动任务，只在停留太久时提醒我 */
  manual?: boolean
  /** 结束状态（暂不感兴趣不算：到了再联系日期还会再联系） */
  end?: boolean
  /** 发件箱一律不发（黑名单只放骗子，明确拒绝、不符合要求靠阶段拦住）；AI 也不自动发 */
  neverSend?: boolean
  /** 安全阀统计里算作「拒绝」 */
  refusal?: boolean
  /** 「发产品图」可用（产品讲解之前的阶段） */
  canSendImages?: boolean
  /** AI 设置里可以勾选（默认全部勾选） */
  aiChoice?: boolean
  /** AI 只在对方来消息时写草稿：永远不自动发、不带建议、不推进阶段，也不做跟进和阶段通知（0.7.2） */
  aiDraftOnly?: boolean
  /** AI 只做跟进（不回复、不发阶段通知） */
  aiFollowupOnly?: boolean
  /** 推进中：AI 可以建议转为暂不感兴趣 / 明确拒绝 */
  aiActive?: boolean
}

/** 按顺序排列：顺序就是这张表的顺序 */
const CONFIG: Record<Stage, StageProps> = {
  [STAGE.uncontacted]: { canSendImages: true },
  [STAGE.connected]: { canSendImages: true, aiChoice: true, aiFollowupOnly: true, aiActive: true },
  [STAGE.talking]: { canSendImages: true, aiChoice: true, aiActive: true },
  [STAGE.prep]: { checklist: true, canSendImages: true, aiChoice: true, aiActive: true },
  [STAGE.explain]: { manual: true, aiChoice: true, aiDraftOnly: true },
  [STAGE.toOrder]: { manual: true, aiChoice: true, aiDraftOnly: true },
  [STAGE.shipped]: { aiChoice: true, aiActive: true },
  [STAGE.received]: { aiChoice: true, aiActive: true },
  [STAGE.videoPosted]: { aiChoice: true, aiActive: true },
  [STAGE.feedback]: { aiChoice: true, aiActive: true },
  [STAGE.done]: { end: true, aiChoice: true, aiDraftOnly: true },
  [STAGE.notNow]: { refusal: true, aiChoice: true },
  [STAGE.refused]: { end: true, neverSend: true, refusal: true },
  [STAGE.unqualified]: { end: true, neverSend: true },
  [STAGE.notRegistered]: { end: true, neverSend: true }
}

/** 全部阶段，按顺序 */
export const STAGES = Object.keys(CONFIG) as readonly Stage[] as readonly [Stage, ...Stage[]]
export const FIRST_STAGE: Stage = STAGE.uncontacted
/** 合作准备中 */
export const PREP_STAGE: Stage = STAGE.prep

export const isStage = (s: string): s is Stage => Object.prototype.hasOwnProperty.call(CONFIG, s)

/** 这个阶段有没有某个属性；不是阶段的字符串一律 false */
export function stageIs(stage: string, prop: keyof StageProps): boolean {
  return isStage(stage) && CONFIG[stage][prop] === true
}

/** 有某个属性的全部阶段，按顺序 */
export const stagesWhere = (prop: keyof StageProps): readonly Stage[] => STAGES.filter((s) => CONFIG[s][prop] === true)

/** 我手动的「下一步」：沟通中 → 合作准备中；产品讲解 → 待下单（合作准备中 → 产品讲解走清单的「进入产品讲解」） */
export const GATE_ADVANCE: Readonly<Partial<Record<Stage, Stage>>> = {
  [STAGE.talking]: STAGE.prep,
  [STAGE.explain]: STAGE.toOrder
}

/**
 * AI 可以建议的阶段变化（除此之外，推进中的阶段都可以建议转为暂不感兴趣 / 明确拒绝，见 `AI_EXIT_STAGES`）。
 * 沟通中 → 合作准备中不在这里：只有清单项真的被应用时才进入（0.7.2，见 flow/ai-actions.ts）。
 * `coop`：只对这种合作类型成立（tk = TK 视频，private = 私下反馈）。
 */
export const AI_TRANSITIONS: Readonly<Partial<Record<Stage, readonly { to: Stage; coop?: 'tk' | 'private'; hint: string }[]>>> = {
  [STAGE.notNow]: [{ to: STAGE.talking, hint: '对方回心转意' }],
  [STAGE.shipped]: [{ to: STAGE.received, hint: '对方用任何说法表示收到了货' }],
  [STAGE.received]: [
    { to: STAGE.videoPosted, coop: 'tk', hint: '对方说视频发了' },
    { to: STAGE.feedback, coop: 'private', hint: '对方给了使用反馈' }
  ]
}

/** 推进中的阶段（`aiActive`）AI 都可以建议转到这两个 */
export const AI_EXIT_STAGES: readonly Stage[] = [STAGE.notNow, STAGE.refused]

/** 已经改掉的旧阶段名 → 现在的阶段（迁移 009：已回复、有意向合并成沟通中）。读旧设置、旧素材时用。 */
export const LEGACY_STAGE_NAMES: Readonly<Record<string, Stage>> = { 已回复: STAGE.talking, 有意向: STAGE.talking }
