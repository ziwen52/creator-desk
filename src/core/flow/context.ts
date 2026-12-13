/** 流程引擎各函数共用的依赖，以及挑话术、加通知这类小工具。 */
import type { Clock } from '../clock'
import { getCreator, type Creator } from '../creators'
import type { Db } from '../db'
import { getOutboxSettings, templatesSentTo } from '../outbox'
import { getBrandByName, listTemplates, pickTemplate, renderText, variablesFor, type Purpose, type Template } from '../templates'
import { addAlert, type FlowAlert, type NewAlert } from './store'
import { FlowError } from './stages'

export interface FlowNotice {
  title: string
  body: string
}

export interface FlowContext {
  db: Db
  clock: Clock
  random: () => number
  /** 新通知（桌面通知用；通知里不放号码和消息内容） */
  notify?: (n: FlowNotice) => void
  /** 达人、发件箱或通知有变化（界面刷新用） */
  onChange?: () => void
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

/** 给这位达人挑一条某用途的话术，排除已经发给过 TA 的 */
export function availableTemplate(ctx: FlowContext, c: Creator, purpose: Purpose, round?: number, random?: () => number): Template | null {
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
