/**
 * 界面里跳转：切页、在 WhatsApp 页左边打开某位达人的对话、在「待办」页打开某位达人的详情。
 * 待办页可能还没挂载，要看的达人先记下来，挂载后取走。
 */
import type { PageId } from './pages'

type Listener = (page: PageId) => void
const pageListeners = new Set<Listener>()
let pendingDetail: string | null = null
const detailListeners = new Set<(phone: string) => void>()

export function onGoTo(cb: Listener): () => void {
  pageListeners.add(cb)
  return () => void pageListeners.delete(cb)
}

export function goTo(page: PageId): void {
  pageListeners.forEach((cb) => cb(page))
}

/** 切到 WhatsApp 页，在左边打开这个号码的对话（只打开，不发送、不填字） */
export function openInWhatsApp(phone: string): Promise<void> {
  goTo('whatsapp')
  return window.api.whatsapp.openChat(phone)
}

/** 切到「待办」页，右边显示这位达人的完整信息 */
export function showDetail(phone: string): void {
  pendingDetail = phone
  goTo('conversations')
  detailListeners.forEach((cb) => cb(phone))
}

/** 待办页挂载时取走要看的达人，并订阅之后的请求 */
export function onShowDetail(cb: (phone: string) => void): () => void {
  const take = (phone: string): void => {
    pendingDetail = null
    cb(phone)
  }
  if (pendingDetail) take(pendingDetail)
  detailListeners.add(take)
  return () => void detailListeners.delete(take)
}

// 点桌面通知：切到 WhatsApp 页打开对话
window.api.onOpenConversation((phone) => void openInWhatsApp(phone).catch(() => undefined))
