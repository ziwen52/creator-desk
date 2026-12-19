/**
 * 助手栏的数据：当前打开的对话（主进程推过来的）、对应的达人、待处理队列。
 * 只读本地数据库和现有 IPC，不从 WhatsApp 页面里抓文字。
 */
import { useCallback, useEffect, useState } from 'react'
import type { ActiveChatView, AiRunView, CreatorView, PendingView } from '../../../../preload/api'
import { buildQueue, type QueueItem } from '../../assistant/queue'

export interface AssistantData {
  chat: ActiveChatView | null
  /** 当前对话对应的达人；null = 没打开对话 / 群聊 / 未建档 */
  creator: CreatorView | null
  pending: PendingView | null
  /** 所有待处理的 AI 草稿（队列用） */
  drafts: AiRunView[]
  queue: QueueItem[]
  /** 这位达人「需要你处理」的原因 */
  attention: string | null
  reload: () => void
}

async function findCreator(chat: ActiveChatView): Promise<CreatorView | null> {
  if (chat.kind !== 'personal') return null
  // 号码待解析的达人用 LID 对话标识当号码建档
  for (const key of [chat.phone, chat.chatId]) {
    if (!key) continue
    const rows = await window.api.creators.list({ search: key })
    const hit = rows.find((r) => r.phone === key)
    if (hit) return hit
  }
  return null
}

export function useAssistant(): AssistantData {
  const [chat, setChat] = useState<ActiveChatView | null>(null)
  const [creator, setCreator] = useState<CreatorView | null>(null)
  const [pending, setPending] = useState<PendingView | null>(null)
  const [drafts, setDrafts] = useState<AiRunView[]>([])

  useEffect(() => {
    void window.api.whatsapp.activeChat().then(setChat)
    return window.api.whatsapp.onActiveChat(setChat)
  }, [])

  const reload = useCallback(() => {
    void window.api.flow.pending().then(setPending)
    void window.api.ai.drafts(null).then(setDrafts)
    if (chat) void findCreator(chat).then(setCreator)
    else setCreator(null)
  }, [chat])

  useEffect(() => {
    reload()
    const offs = [window.api.flow.onChanged(reload), window.api.creators.onChanged(reload), window.api.messages.onChanged(reload), window.api.outbox.onChanged(reload)]
    return () => offs.forEach((off) => off())
  }, [reload])

  const queue = pending ? buildQueue({ attention: pending.attention, drafts, replies: pending.replies }) : []
  const attention = creator ? (pending?.attention.find((a) => a.phone === creator.phone)?.body ?? null) : null
  return { chat, creator, pending, drafts, queue, attention, reload }
}
