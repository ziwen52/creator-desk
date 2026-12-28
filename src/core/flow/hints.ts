/**
 * 「来了什么类型的消息」的一键提示（0.7.0）：对方发来视频、或者消息里有链接时，助手栏显示一键按钮，
 * 这位达人进待办。软件不判断内容（不看链接是哪个网站、视频拍了什么），只看消息类型和有没有链接，由我决定怎么用。
 * - 视频 → 「设为验证视频？」：验证视频还是「未收到」就变成「待审核」；
 * - 链接 → 「填为亚马逊主页 / TK 账号？」：链接预填好，我可以改；
 * - 忽略（或用过）之后同一条消息不再提示（通知编号带消息编号，不会重复加）；
 * - 对应的清单项或字段在别处处理了就自动作废，同一类只留最新一条（0.7.4，判断都在 stale.ts）。
 */
import type { Creator } from '../creators'
import type { IncomingMessage } from './inbound'
import { alert, changed, mustGetCreator, who, type FlowContext } from './context'
import { itemState, fieldFilled, markArrived } from './checklist'
import { firstLink, VIDEO_TYPES } from './media-kind'
import { FlowError } from './stages'
import { dropOlderSuggestions, HINT_RECENT_MS, hintKind, hintUseful, liveAlerts } from './stale'
import { getAlert, openAlertsOfKind, resolveAlert, type FlowAlert, type NewAlert } from './store'
import { patchWithLog } from './transitions'

export { firstLink, HINT_RECENT_MS, hintKind, VIDEO_TYPES }

export type HintUse = 'video' | 'amazonUrl' | 'tkAccount'

/** 对方发来的一条消息：是视频或者带链接就加一条一键提示。返回加了几条。 */
export function noticeMediaHints(ctx: FlowContext, c: Creator, msg: IncomingMessage): number {
  let n = 0
  const add = (a: Pick<NewAlert, 'key' | 'title' | 'body'>): void => {
    const created = alert(ctx, { ...a, creatorId: c.id, kind: 'hint' })
    if (!created) return
    dropOlderSuggestions(ctx, created)
    n++
  }
  if (msg.direction !== 'in' || ctx.clock.now() - msg.at > HINT_RECENT_MS) return 0
  if (VIDEO_TYPES.includes(msg.type) && hintUseful(c, 'video')) add({ key: `hint:video:${msg.id}`, title: `${who(c)}：收到视频 → 设为验证视频？`, body: '' })
  const link = firstLink(msg.text)
  if (link && hintUseful(c, 'link')) add({ key: `hint:link:${msg.id}`, title: `${who(c)}：收到链接 → 填为亚马逊主页 / TK 账号？`, body: link })
  if (n > 0) changed(ctx)
  return n
}

/** 这位达人还没处理的一键提示（最新的在前） */
export const listHints = (ctx: FlowContext, creatorId: number): FlowAlert[] => liveAlerts(ctx, openAlertsOfKind(ctx.db, 'hint', creatorId))

/** 用一条提示：视频设为验证视频；链接填进亚马逊主页 / TK 账号（value 是我确认后的文字）。用完不再提示。 */
export function useHint(ctx: FlowContext, alertId: number, use: HintUse, value?: string | null): Creator {
  const a = getAlert(ctx.db, alertId)
  if (!a || a.kind !== 'hint' || a.creatorId === null) throw new FlowError('这条提示不存在')
  if (a.doneAt !== null) throw new FlowError('这条提示已经处理过了')
  let c = mustGetCreator(ctx, a.creatorId)
  if (use === 'video') {
    if (itemState(c, 'video').status === '未收到') c = markArrived(ctx, c.id, 'video')
  } else {
    const text = (value ?? a.body).trim()
    if (!text) throw new FlowError('链接不能为空')
    const label = use === 'amazonUrl' ? '亚马逊主页' : 'TK 账号'
    const patch = use === 'amazonUrl' ? { amazonUrl: text, amazonUrlAi: false } : { tkAccount: text, tkAccountAi: false }
    c = patchWithLog(ctx, c, patch, { kind: 'checklist', from: `${label}：${c[use] ?? '空'}`, to: `${label}：${text}`, reason: '收到链接，我一键填入', auto: false, undoable: true })
    c = fieldFilled(ctx, c.id, use === 'amazonUrl' ? 'amazon' : 'tk', '手动') ?? c
  }
  resolveAlert(ctx.db, ctx.clock, a.id)
  changed(ctx)
  return c
}
