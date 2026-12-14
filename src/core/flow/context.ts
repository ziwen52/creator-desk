/** 流程引擎各函数共用的依赖，以及挑话术、加通知这类小工具。 */
import type { Clock } from '../clock'
import { getCreator, type Creator } from '../creators'
import type { Db } from '../db'
import { getOutboxSettings, templatesSentTo } from '../outbox'
import { getBrandByName, listTemplates, pickTemplate, renderText, variablesFor, type Template, type TemplateUse } from '../templates'
import { addAlert, type FlowAlert, type NewAlert } from './store'
import { FlowError } from './stages'

export interface FlowNotice {
  title: string
  body: string
}

/** 到时间的跟进 / 停留提醒 / 再次联系（交给 AI 写） */
export interface ScheduledStep {
  /** 发件箱任务编号（沿用 M3 的编号，保证不重复） */
  key: string
  kind: 'followup' | 'recontact'
  round: number
  label: string
  /** 合作准备中：还缺哪几项（profile / video / form） */
  missing: string[] | null
}

/** 我点了按钮、需要告诉达人下一步做什么 */
export interface StageNotice {
  key: string
  /** 发生了什么，如「我通过了亚马逊主页」 */
  event: string
  /** 补充说明，如打回原因 */
  detail: string
}

/**
 * AI 接入点：由 ai 模块实现、主进程装配（flow 不引用 ai）。没有装配 = AI 关闭，全部按 M3 的方式处理。
 * scheduled / stageNotice 返回 true 表示 AI 接手（草稿或自动档），flow 不再按范例发送；false（关闭、影子档、不在 AI 可处理的阶段）照 M3。
 */
export interface AiHooks {
  scheduled(c: Creator, step: ScheduledStep): boolean
  stageNotice(c: Creator, notice: StageNotice): boolean
  /** 某个任务编号 AI 处理到哪了：pending 等 AI / 等我处理草稿；closed 这一轮作废（跳过）；null 不归 AI 管 */
  stepState(key: string): { state: 'pending' } | { state: 'closed'; at: number } | null
}

export interface FlowContext {
  db: Db
  clock: Clock
  random: () => number
  /** 新通知（桌面通知用；通知里不放号码和消息内容） */
  notify?: (n: FlowNotice) => void
  /** 达人、发件箱或通知有变化（界面刷新用） */
  onChange?: () => void
  /** AI 接入点（可选） */
  ai?: AiHooks
}

export const changed = (ctx: FlowContext): void => ctx.onChange?.()

/** 加一条给我的通知；编号重复时什么也不做 */
export function alert(ctx: FlowContext, a: NewAlert): FlowAlert | null {
  const created = addAlert(ctx.db, ctx.clock, a)
  if (created) ctx.notify?.({ title: created.title, body: created.body })
  return created
}

export function mustGetCreator(ctx: FlowContext, id: number): Creator {
  const c = getCreator(ctx.db, id)
  if (!c) throw new FlowError('达人不存在')
  return c
}

/** 达人在通知里的称呼（不用号码） */
export const who = (c: Creator): string => c.name?.trim() || `达人 #${c.id}`

/** 给这位达人挑一条某用途的素材（AI 关闭时的兜底范例），排除已经发给过 TA 的 */
export function availableTemplate(ctx: FlowContext, c: Creator, purpose: TemplateUse, round?: number, random?: () => number): Template | null {
  return pickTemplate(listTemplates(ctx.db), purpose, c, {
    round: purpose === 'followup' ? round : undefined,
    exclude: templatesSentTo(ctx.db, c.id),
    random: random ?? (() => 0)
  })
}

/** 替换话术变量 */
export function renderFor(ctx: FlowContext, c: Creator, t: Template): string {
  const brand = c.brand ? getBrandByName(ctx.db, c.brand) : null
  return renderText(t.body, variablesFor(c, brand), getOutboxSettings(ctx.db).defaultName)
}
