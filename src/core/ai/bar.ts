/**
 * 助手栏的 AI 状态（0.7.0）：
 * - latestInAt：对方最新一个动作（发消息或编辑）的时间。草稿 / 影子内容早于它生成的，界面标「已过时」；
 * - pending：在等的调用（合并等待中 / 正在生成 / 我点了让 AI 写或重新生成）；
 * 状态变化由 AI 服务推给界面（0.7.2），所以文字里不写倒计时；
 * - reason：没有草稿时的一行原因（影子档 / 人工参与 / 阶段不归 AI / 等待合并 / 调用失败……）。
 * 只读，不改任何数据。
 */
import { getCreator } from '../creators'
import type { FlowContext } from '../flow'
import { listMessages, type StoredMessage } from '../messages'
import type { AiBarState } from './model'
import { deliveryOf } from './delivery'
import { isEngaged, skipReason } from './runner'
import { getAiSettings, tierFor } from './settings'
import { listRuns } from './store'

/** 对方在我最后一次发消息之后发来的消息（还没回复的） */
export function unansweredIncoming(list: StoredMessage[]): StoredMessage[] {
  const lastOut = list.reduce((at, m) => (m.direction === 'out' ? Math.max(at, m.sentAt) : at), 0)
  return list.filter((m) => m.direction === 'in' && (m.sentAt > lastOut || (m.editedAt ?? 0) > lastOut))
}

export function barState(ctx: FlowContext, creatorId: number, pending: { dueAt: number; running: boolean } | null): AiBarState {
  const { db, clock } = ctx
  const now = clock.now()
  const c = getCreator(db, creatorId)
  if (!c) return { latestInAt: null, pending: null, reason: null }
  const msgs = listMessages(db, c.phone, 50)
  const incoming = msgs.filter((m) => m.direction === 'in')
  const latestInAt = incoming.reduce<number | null>((at, m) => Math.max(at ?? 0, m.sentAt, m.editedAt ?? 0), null)
  const lastOut = msgs.reduce((at, m) => (m.direction === 'out' ? Math.max(at, m.sentAt) : at), 0)
  const state = (reason: string | null): AiBarState => ({ latestInAt, pending, reason })

  const s = getAiSettings(db)
  if (!s.enabled) return state('AI 总开关关着，不生成草稿')
  const skip = skipReason(s, c, 'reply', now)
  if (skip) return state(`不生成草稿：${skip}`)
  if (pending?.running) return state('正在生成…')
  if (pending && pending.dueAt > now) return state(`等待合并：对方停下 ${s.mergeWaitSec} 秒后生成`)
  if (pending) return state('等图片识别完再生成…')
  if (latestInAt === null) return state('对方还没发过消息')
  const [run] = listRuns(db, { creatorId: c.id, limit: 1 })
  const sent = run && run.createdAt >= latestInAt ? deliveryOf(db, run) : null
  if (sent && (sent.state === 'partial' || sent.state === 'none')) return state(`上一条 AI 回复${sent.text}`)
  if (lastOut >= latestInAt) {
    return state(isEngaged(c, now) ? '人工参与中：你已经回复了；对方再发消息时 AI 只写草稿' : '最后一条是你发的，等对方回复')
  }
  if (run && run.createdAt >= latestInAt) {
    if (run.outcome === 'failed' || (run.status === 'done' && run.error && !run.draftText)) return state(`调用失败：${run.error ?? '未知原因'}`)
    if (run.status === 'skipped') return state(`没有调用：${run.error ?? '未知原因'}`)
    if (run.tier === 'shadow') return state('影子档：AI 只记录它会怎么写，不出草稿')
    if (sent) return state(sent.state === 'sent' ? 'AI 已经回复了最新消息' : `AI 的回复${sent.text}`)
    if (run.outcome === 'discarded') return state('你丢弃了针对最新消息的草稿')
    if (run.outcome === 'void') return state(`草稿已作废：${run.error ?? ''}`)
    if (!run.draftText) return state('AI 认为不需要回复')
  }
  if (tierFor(s, 'reply', c.stage) === 'shadow') return state('影子档：AI 只记录它会怎么写，不出草稿')
  return state('AI 还没处理最新消息，可以点「生成回复」')
}
