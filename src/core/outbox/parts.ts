/**
 * 一条任务拆成几部分，每部分单独发、单独记状态（0.7.0）：先发文字（有的话），再一张一张发图片（不带说明）。
 * 每部分拿到 WhatsApp 消息 ID（且 WhatsApp 确认已发出）才算发出；任务的每部分都发出才算「已发」。
 * 某张图片失败时只把这一部分标成失败，重新发送只补发没发出的部分，不重发文字。
 */
import type { WaMessage } from '../connection'
import type { PartState } from './model'

export type { PartState }

export type Part = { type: 'text'; text: string } | { type: 'image'; name: string }

/** 新任务的各部分（都还没发） */
export function initialParts(task: { body: string; images: string[] }): PartState[] {
  const parts: PartState[] = []
  if (task.body.trim()) parts.push({ type: 'text', text: task.body, name: null, status: 'pending', waId: null, reason: null })
  for (const name of task.images) parts.push({ type: 'image', text: '', name, status: 'pending', waId: null, reason: null })
  return parts
}

/** 以前的任务没有分部分记录：按现在的拆法补出来，前 partsSent 部分算已发 */
export function legacyParts(task: { body: string; images: string[]; partsSent: number }): PartState[] {
  return initialParts(task).map((p, i) => (i < task.partsSent ? { ...p, status: 'sent' } : p))
}

/** 「文字」「图片 2」 */
export function partLabel(parts: PartState[], i: number): string {
  const p = parts[i]!
  if (p.type === 'text') return '文字'
  return `图片 ${parts.slice(0, i + 1).filter((x) => x.type === 'image').length}`
}

export const partsSentCount = (parts: PartState[]): number => parts.filter((p) => p.status === 'sent').length

/** 有的部分发出了、有的没有 */
export const isPartial = (parts: PartState[]): boolean => parts.some((p) => p.status === 'sent') && parts.some((p) => p.status !== 'sent')

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim()

/** WhatsApp 没有确认发出（ack < 1：还在本地排队、上传失败、发送失败）的消息不算发出 */
const confirmed = (msg: WaMessage): boolean => (msg.ack ?? 1) >= 1

function matches(part: PartState, msg: WaMessage): boolean {
  if (!confirmed(msg)) return false
  if (part.type === 'text') return msg.type === 'chat' && norm(msg.text) === norm(part.text)
  return msg.type === 'image'
}

/**
 * 核对聊天记录：没发出的部分按顺序在自己发出的、WhatsApp 确认过的消息里能对上几部分。
 * 返回每个对上的部分的下标和消息（遇到对不上的就停，后面的不再算）。
 */
export function matchUnsent(parts: PartState[], outgoing: WaMessage[]): { index: number; msg: WaMessage }[] {
  const found: { index: number; msg: WaMessage }[] = []
  let j = 0
  for (let i = 0; i < parts.length; i++) {
    if (parts[i]!.status === 'sent') continue
    while (j < outgoing.length && !matches(parts[i]!, outgoing[j]!)) j++
    if (j >= outgoing.length) break
    found.push({ index: i, msg: outgoing[j]! })
    j++
  }
  return found
}
