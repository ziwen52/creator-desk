import type { Clock } from '../clock'
import { normalizePhone } from './phone'
import {
  ConnectionError,
  type Connection,
  type ConnectionErrorCode,
  type ConnectionStatus,
  type MediaDownload,
  type NumberCheck,
  type SendResult,
  type StatusInfo,
  type WaMessage
} from './model'

interface FakeContact {
  /** 设了 LID 就模拟「只拿到 LID」：消息的 chatId 用 LID，phone 为 null */
  lid: string | null
  /** LID 能否换算出手机号 */
  lidResolvable: boolean
  readNoReply: boolean
}

export interface FakeConnection extends Connection {
  setStatus(status: ConnectionStatus, detail?: string | null): void
  /** 模拟连接断开 */
  disconnect(): void
  /** 模拟被封禁（TOS_BLOCK） */
  ban(): void
  /** 登记一个注册了 WhatsApp 的号码；没登记的号码视为无效号码 */
  addContact(phone: string, options?: { lid?: string; lidResolvable?: boolean; readNoReply?: boolean }): void
  setLidResolvable(phone: string, resolvable: boolean): void
  /** 模拟达人回复（触发 onIncoming） */
  simulateReply(phone: string, text: string, options?: { type?: string; mediaFileName?: string }): WaMessage
  /** 模拟我在手机或网页上手动发的消息（触发 onOutgoing） */
  simulateManualSend(phone: string, text: string): WaMessage
  /** 往聊天记录里加消息但不触发事件（模拟应用没运行时发生的消息，用于补抓测试） */
  addOfflineMessage(phone: string, direction: 'in' | 'out', text: string): WaMessage
  /** 原样触发一次消息事件（按方向分到 onIncoming / onOutgoing），用于测试重复事件、群聊消息等 */
  emit(msg: WaMessage): void
  /** 准备一条媒体消息的内容（downloadMedia 返回它）；error 模拟下载失败 */
  setMedia(messageId: string, media: { bytes: Uint8Array; mimetype: string } | { error: string }): void
  /** downloadMedia 被调用的消息 ID */
  readonly mediaDownloads: string[]
  /** 下一次发送失败 */
  failNextSend(code: ConnectionErrorCode): void
  /** 消息是否已读（已读不回的号码发出后立即已读） */
  isRead(messageId: string): boolean
  /** 真实 WhatsApp 里「自己发出的消息」事件可能比 sendText 返回早；默认 before */
  outgoingEventTiming: 'before' | 'after' | 'none'
  readonly sent: WaMessage[]
}

/** 连接层模拟器：模拟达人回复、已读不回、号码无效、连接断开、被封禁。只用于测试。 */
export function createFakeConnection(clock: Clock, initial: ConnectionStatus = 'connected'): FakeConnection {
  let info: StatusInfo = { status: initial, detail: null }
  let seq = 0
  let nextFailure: ConnectionErrorCode | null = null
  const contacts = new Map<string, FakeContact>()
  const history = new Map<string, WaMessage[]>()
  const read = new Set<string>()
  const sent: WaMessage[] = []
  const incomingCbs = new Set<(m: WaMessage) => void>()
  const outgoingCbs = new Set<(m: WaMessage) => void>()
  const statusCbs = new Set<(s: StatusInfo) => void>()

  const contactOf = (phone: string): FakeContact | undefined => contacts.get(phone)

  function makeMessage(phone: string, direction: 'in' | 'out', text: string, type = 'chat', media: string | null = null): WaMessage {
    const c = contactOf(phone)
    const chatId = c?.lid ?? `${phone}@c.us`
    const msg: WaMessage = {
      id: `FAKE_${direction}_${++seq}`,
      chatId,
      phone: c?.lid ? null : phone,
      direction,
      at: clock.now(),
      type,
      text,
      mediaFileName: media
    }
    const list = history.get(phone) ?? []
    list.push(msg)
    history.set(phone, list)
    return msg
  }

  function assertCanSend(phone: string): void {
    if (info.status === 'banned') throw new ConnectionError('BANNED', '账号被封禁')
    if (info.status !== 'connected') throw new ConnectionError('NOT_CONNECTED', `未连接（${info.status}）`)
    if (!contactOf(phone)) throw new ConnectionError('NOT_REGISTERED', '号码未注册 WhatsApp')
    if (nextFailure) {
      const code = nextFailure
      nextFailure = null
      throw new ConnectionError(code, `模拟发送失败：${code}`)
    }
  }

  async function send(phoneInput: string, text: string, type: string, media: string | null): Promise<SendResult> {
    const phone = normalizePhone(phoneInput)
    assertCanSend(phone)
    const msg = makeMessage(phone, 'out', text, type, media)
    sent.push(msg)
    if (contactOf(phone)?.readNoReply) read.add(msg.id)
    if (fake.outgoingEventTiming === 'before') for (const cb of outgoingCbs) cb(msg)
    const result = { id: msg.id, at: msg.at }
    if (fake.outgoingEventTiming === 'after') setTimeout(() => outgoingCbs.forEach((cb) => cb(msg)), 0)
    return result
  }

  const subscribe = <T>(set: Set<(v: T) => void>, cb: (v: T) => void) => {
    set.add(cb)
    return () => void set.delete(cb)
  }

  const media = new Map<string, { bytes: Uint8Array; mimetype: string } | { error: string }>()
  const mediaDownloads: string[] = []
  const fake: FakeConnection = {
    outgoingEventTiming: 'before',
    sent,
    mediaDownloads,
    setMedia: (id, m) => void media.set(id, m),
    async downloadMedia(id, maxBytes): Promise<MediaDownload> {
      if (info.status !== 'connected') throw new ConnectionError('NOT_CONNECTED', `未连接（${info.status}）`)
      mediaDownloads.push(id)
      const m = media.get(id)
      if (!m) return { ok: false, reason: 'unavailable', message: '没有这条媒体' }
      if ('error' in m) return { ok: false, reason: 'failed', message: m.error }
      if (m.bytes.length > maxBytes) return { ok: false, reason: 'too_large', message: '图片太大', size: m.bytes.length }
      return { ok: true, bytes: m.bytes, mimetype: m.mimetype }
    },
    status: () => info,
    sendText: (phone, text) => send(phone, text, 'chat', null),
    sendImage: (phone, filePath, caption) => send(phone, caption ?? '', 'image', filePath.split(/[\\/]/).pop() ?? filePath),
    async getMessages(phoneInput, limit) {
      if (info.status !== 'connected') throw new ConnectionError('NOT_CONNECTED', `未连接（${info.status}）`)
      return (history.get(normalizePhone(phoneInput)) ?? []).slice(-limit)
    },
    async checkNumber(phoneInput): Promise<NumberCheck> {
      if (info.status !== 'connected') throw new ConnectionError('NOT_CONNECTED', `未连接（${info.status}）`)
      return contactOf(normalizePhone(phoneInput)) ? 'registered' : 'not_registered'
    },
    async resolvePhone(chatId) {
      for (const [phone, c] of contacts) if (c.lid === chatId) return c.lidResolvable ? phone : null
      return /^(\d+)@c\.us$/.exec(chatId)?.[1] ?? null
    },
    onIncoming: (cb) => subscribe(incomingCbs, cb),
    onOutgoing: (cb) => subscribe(outgoingCbs, cb),
    onStatus: (cb) => subscribe(statusCbs, cb),

    setStatus(status, detail = null) {
      info = { status, detail }
      for (const cb of statusCbs) cb(info)
    },
    disconnect: () => fake.setStatus('disconnected', 'OFFLINE'),
    ban: () => fake.setStatus('banned', 'TOS_BLOCK'),
    addContact(phone, options = {}) {
      contacts.set(normalizePhone(phone), {
        lid: options.lid ?? null,
        lidResolvable: options.lidResolvable ?? true,
        readNoReply: options.readNoReply ?? false
      })
    },
    setLidResolvable(phone, resolvable) {
      const c = contactOf(normalizePhone(phone))
      if (c) c.lidResolvable = resolvable
    },
    simulateReply(phone, text, options = {}) {
      const msg = makeMessage(normalizePhone(phone), 'in', text, options.type ?? 'chat', options.mediaFileName ?? null)
      for (const cb of incomingCbs) cb(msg)
      return msg
    },
    simulateManualSend(phone, text) {
      const msg = makeMessage(normalizePhone(phone), 'out', text)
      for (const cb of outgoingCbs) cb(msg)
      return msg
    },
    addOfflineMessage: (phone, direction, text) => makeMessage(normalizePhone(phone), direction, text),
    emit(msg) {
      for (const cb of msg.direction === 'in' ? incomingCbs : outgoingCbs) cb(msg)
    },
    failNextSend(code) {
      nextFailure = code
    },
    isRead: (id) => read.has(id)
  }
  return fake
}
