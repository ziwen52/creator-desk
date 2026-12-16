/** 点桌面通知时要打开的对话：对话页可能还没挂载，先记下来，挂载后取走。 */
let pending: string | null = null
const subs = new Set<(phone: string) => void>()

window.api.onOpenConversation((phone) => {
  pending = phone
  subs.forEach((s) => s(phone))
})

/** 取走待打开的号码，并订阅之后的请求；返回取消订阅 */
export function onOpenRequest(cb: (phone: string) => void): () => void {
  const take = (phone: string): void => {
    pending = null
    cb(phone)
  }
  if (pending) take(pending)
  subs.add(take)
  return () => void subs.delete(take)
}
