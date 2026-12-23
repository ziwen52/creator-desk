/**
 * 触发编号和它对应的对方消息：`msg:<消息 ID>`（新消息）、`edit:<消息 ID>:<时间>`（编辑）、`gen:<时间>`（我点了「生成回复」，没有对应消息）。
 * 用来判断两件事（0.7.2）：这次触发的新消息里有没有链接 / 视频；一份草稿或任务是针对我手动发送之前还是之后的消息。
 */
import type { Db } from '../db'
import { evidenceFrom, type AiEvidence } from '../flow'
import { getMessageByWaId, type StoredMessage } from '../messages'
import type { AiRun } from './store'

export const replyRef = (m: Pick<StoredMessage, 'waId' | 'editedAt'>): string => (m.editedAt ? `edit:${m.waId}:${m.editedAt}` : `msg:${m.waId}`)

export const isMessageRef = (ref: string): boolean => ref.startsWith('msg:') || ref.startsWith('edit:')

function messageOf(db: Db, ref: string): StoredMessage | null {
  if (ref.startsWith('msg:')) return getMessageByWaId(db, ref.slice(4))
  if (ref.startsWith('edit:')) return getMessageByWaId(db, ref.slice(5, ref.lastIndexOf(':')))
  return null
}

/** 这些触发对应的对方消息里有没有链接、有没有视频（跟进、阶段通知、我的指令没有对应消息：都没有） */
export function evidenceOf(db: Db, refs: readonly string[]): AiEvidence {
  const list = refs.map((r) => messageOf(db, r)).filter((m) => m !== null)
  return evidenceFrom(list.map((m) => ({ direction: m.direction, type: m.type, text: m.body })))
}

/** 我手动发出的那条消息：时间和入库顺序（WhatsApp 的时间只精确到秒，同一秒内按入库先后） */
export interface ManualSend {
  at: number
  id: number
}

/** 这个触发是不是发生在我手动发送之后 */
export function refAfter(db: Db, ref: string, sent: ManualSend): boolean {
  if (ref.startsWith('gen:')) return Number(ref.slice(4)) > sent.at
  const m = messageOf(db, ref)
  if (!m) return false
  const at = ref.startsWith('edit:') ? Number(ref.slice(ref.lastIndexOf(':') + 1)) : m.sentAt
  return at > sent.at || (at === sent.at && m.id > sent.id)
}

/** 这次调用是不是针对我手动发送之后的动作（没有对应消息的跟进、通知、指令按调用时间算） */
export function runAfter(db: Db, r: AiRun, sent: ManualSend): boolean {
  const refs = r.refs.filter((x) => isMessageRef(x) || x.startsWith('gen:'))
  return refs.length ? refs.some((x) => refAfter(db, x, sent)) : r.createdAt > sent.at
}
