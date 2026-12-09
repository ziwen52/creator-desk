/**
 * 一条任务拆成几次发送：没有图片 → 一条文字；有图片 → 第一张图片带文字说明，其余图片不带说明。
 * parts_sent 记录已发出的部分数，崩溃或断线后从下一部分继续。
 */
import type { WaMessage } from '../connection'
import type { OutboxTask } from './store'

export type Part = { type: 'text'; text: string } | { type: 'image'; name: string; caption: string }

export function partsOf(task: Pick<OutboxTask, 'body' | 'images'>): Part[] {
  if (task.images.length === 0) return [{ type: 'text', text: task.body }]
  return task.images.map((name, i) => ({ type: 'image', name, caption: i === 0 ? task.body : '' }))
}

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim()

function matches(part: Part, msg: WaMessage): boolean {
  if (part.type === 'text') return msg.type === 'chat' && norm(msg.text) === norm(part.text)
  return msg.type === 'image' && (!part.caption.trim() || norm(msg.text) === norm(part.caption))
}

/** 聊天记录里自己发出的消息中，按顺序能对上几部分；返回对上的消息（每部分一条）。 */
export function matchSentParts(parts: Part[], outgoing: WaMessage[]): WaMessage[] {
  const found: WaMessage[] = []
  let j = 0
  for (const part of parts) {
    while (j < outgoing.length && !matches(part, outgoing[j]!)) j++
    if (j >= outgoing.length) break
    found.push(outgoing[j]!)
    j++
  }
  return found
}
