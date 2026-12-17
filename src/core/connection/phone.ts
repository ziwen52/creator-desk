import { ConnectionError } from './model'

/** 把用户输入的号码整理成纯数字（去掉 +、空格、短横线、括号）；长度不合法时抛 INVALID_PHONE。 */
export function normalizePhone(input: string): string {
  const digits = input.replace(/[\s+\-()]/g, '')
  if (!/^\d{7,15}$/.test(digits)) throw new ConnectionError('INVALID_PHONE', `号码格式不正确：${input}`)
  return digits
}

/** 只处理单聊：手机号对话（@c.us）和隐藏号码的 LID 对话（@lid）。 */
export function isPersonalChat(chatId: string): boolean {
  return /^[^@]+@(c\.us|lid)$/.test(chatId)
}

/** 对话标识直接能看出的手机号；LID 对话返回 null（需要连接层换算）。 */
export function phoneFromChatId(chatId: string): string | null {
  const match = /^(\d+)@c\.us$/.exec(chatId)
  return match ? match[1]! : null
}
