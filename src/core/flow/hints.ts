/**
 * 「来了什么类型的消息」的一键提示（0.7.0）：对方发来视频、或者消息里有链接时，助手栏显示一键按钮，
 * 这位达人进待办。软件不判断内容（不看链接是哪个网站、视频拍了什么），只看消息类型和有没有链接，由我决定怎么用。
 * - 视频 → 「设为验证视频？」：验证视频还是「未收到」就变成「待审核」；
 * - 链接 → 「填为亚马逊主页 / TK 账号？」：链接预填好，我可以改；
 * - 忽略（或用过）之后同一条消息不再提示（通知编号带消息编号，不会重复加）。
 */
import type { Creator } from '../creators'
import type { IncomingMessage } from './inbound'
import { alert, changed, mustGetCreator, who, type FlowContext } from './context'
import { itemState, fieldFilled, markArrived } from './checklist'
import { firstLink, VIDEO_TYPES } from './media-kind'
import { getMessageByWaId } from '../messages'
import { FlowError } from './stages'
import { getAlert, openAlertsOfKind, resolveAlert, type FlowAlert } from './store'
import { patchWithLog } from './transitions'

export { firstLink, VIDEO_TYPES }

export type HintUse = 'video' | 'amazonUrl' | 'tkAccount'

/** 只对对方最近这么久以内发来的消息提示；补抓到的更早的消息不提示（0.7.2） */
export const HINT_RECENT_MS = 6 * 3_600_000

/** 对方发来的一条消息：是视频或者带链接就加一条一键提示。返回加了几条。 */
export function noticeMediaHints(ctx: FlowContext, c: Creator, msg: IncomingMessage): number {
  let n = 0
  if (msg.direction !== 'in' || ctx.clock.now() - msg.at > HINT_RECENT_MS) return 0
  if (VIDEO_TYPES.includes(msg.type) && itemState(c, 'video').status !== '通过') {
    const a = alert(ctx, { key: `hint:video:${msg.id}`, creatorId: c.id, kind: 'hint', title: `${who(c)}：收到视频 → 设为验证视频？`, body: '' })
    if (a) n++
  }
  const link = firstLink(msg.text)
  if (link && !(c.amazonUrl?.trim() && c.tkAccount?.trim())) {
    const a = alert(ctx, { key: `hint:link:${msg.id}`, creatorId: c.id, kind: 'hint', title: `${who(c)}：收到链接 → 填为亚马逊主页 / TK 账号？`, body: link })
    if (a) n++
  }
  if (n > 0) changed(ctx)
  return n
}

export const hintKind = (a: FlowAlert): 'video' | 'link' | null => (a.key.startsWith('hint:video:') ? 'video' : a.key.startsWith('hint:link:') ? 'link' : null)

/**
 * 这条提示是不是针对对方当时刚发来的消息。以前的版本会给补抓到的旧消息也加提示，这些不再显示。
 * 找不到原消息的（记录已删）按有效处理。
 */
export function isFreshHint(ctx: FlowContext, a: FlowAlert): boolean {
  const m = getMessageByWaId(ctx.db, a.key.replace(/^hint:(video|link):/, ''))
  return !m || (m.direction === 'in' && a.createdAt - m.sentAt <= HINT_RECENT_MS)
}

/** 这位达人还没处理的一键提示（最新的在前） */
export const listHints = (ctx: FlowContext, creatorId: number): FlowAlert[] => openAlertsOfKind(ctx.db, 'hint', creatorId).filter((a) => isFreshHint(ctx, a))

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
