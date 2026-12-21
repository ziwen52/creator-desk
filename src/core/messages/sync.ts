import type { Clock } from '../clock'
import { listCreators } from '../creators'
import type { Db } from '../db'
import {
  applyEdit,
  chatsWithoutPhone,
  markPhoneLookupFailed,
  phonesWithMessages,
  recordMessage,
  setPhoneForChat,
  type CapturedBy
} from './store'
import { isPersonalChat, isSystemMessageType, type InboundMessage, type MessageFeed } from './port'
import { createMediaFetcher, type MediaFetcher } from './media'
import { MEDIA_TYPES, type StoredMessage } from './model'

/** 补抓间隔与每个号码拉取的条数。 */
export const CATCH_UP_INTERVAL_MS = 30 * 60_000
export const CATCH_UP_LIMIT = 50

import type { CatchUpResult } from './model'

export type { CatchUpResult }

export interface MessageSync {
  /** 订阅实时消息与连接状态（连上时自动补抓一次）。 */
  start(): void
  stop(): void
  /** 对数据库里的达人和有消息记录的号码拉取最近 50 条补入库；并发调用会复用同一次。 */
  catchUp(): Promise<CatchUpResult>
  /** 给只有 LID 的消息补算手机号。 */
  resolvePendingPhones(): Promise<{ resolved: number; unresolved: number }>
}

export interface MessageSyncOptions {
  db: Db
  clock: Clock
  /** 真实连接或 FakeConnection（结构兼容） */
  connection: MessageFeed
  /** 有新消息入库或手机号补算后调用（界面刷新用） */
  onChange?: () => void
  /**
   * 一条新消息入库后调用（实时和补抓都会；重复的不调用）。只有 LID 的消息 phone 为 null，换算成功后另外调用 onPhoneResolved。
   * 流程引擎从这里拿「有新消息」的信号。
   */
  onStored?: (msg: InboundMessage, capturedBy: CapturedBy) => void
  /**
   * 一条已入库的消息被编辑了（实时编辑事件，或补抓时发现内容变了）；msg 是更新后的记录。
   * 0.7.0：对方编辑消息当作一次新动作（AI 作废旧草稿、重新生成）。
   */
  onEdited?: (msg: StoredMessage, capturedBy: CapturedBy) => void
  /** 一个 LID 对话换算出了手机号（这个对话的消息已经补上手机号） */
  onPhoneResolved?: (chatId: string, phone: string) => void
  onError?: (context: string, error: unknown) => void
  /** 下载对方发来的图片：存到 dir（数据目录 media/）；下载完调用 onReady（交给 ai 识别）。不传就不下载 */
  media?: { dir: string; onReady?: (msg: StoredMessage) => void }
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export function createMessageSync(opts: MessageSyncOptions): MessageSync {
  const { db, clock, connection } = opts
  const changed = (): void => opts.onChange?.()
  const fail = (context: string, error: unknown): void => opts.onError?.(context, error)
  const unsubscribers: (() => void)[] = []
  let running: Promise<CatchUpResult> | null = null
  const media: MediaFetcher | null = opts.media
    ? createMediaFetcher({ db, clock, feed: connection, dir: opts.media.dir, onReady: opts.media.onReady, onChange: changed, onError: fail })
    : null

  function store(msg: InboundMessage, capturedBy: CapturedBy): boolean {
    if (!isPersonalChat(msg.chatId) || isSystemMessageType(msg.type)) return false
    const source = msg.direction === 'in' ? 'incoming' : 'manual'
    const inserted = recordMessage(db, clock, msg, { source, capturedBy }) === 'inserted'
    if (inserted && media && msg.direction === 'in' && MEDIA_TYPES.includes(msg.type)) void media.fetch(msg.id)
    // 补抓到的、库里已有的消息被编辑过：同步编辑后的内容
    if (!inserted && msg.edited) edited(msg, capturedBy)
    return inserted
  }

  /** 编辑：库里有这条消息且内容变了才更新、才通知 */
  function edited(msg: InboundMessage, capturedBy: CapturedBy): void {
    try {
      const updated = applyEdit(db, clock, msg.id, msg.text)
      if (!updated) return
      changed()
      opts.onEdited?.(updated, capturedBy)
    } catch (error) {
      fail('处理编辑消息', error)
    }
  }

  function stored(msg: InboundMessage, capturedBy: CapturedBy): void {
    try {
      opts.onStored?.(msg, capturedBy)
    } catch (error) {
      fail('处理新消息', error)
    }
  }

  async function resolveChat(chatId: string): Promise<string | null> {
    let phone: string | null = null
    try {
      phone = await connection.resolvePhone(chatId)
    } catch (error) {
      fail(`换算手机号 ${chatId}`, error)
    }
    if (phone) {
      setPhoneForChat(db, chatId, phone)
      try {
        opts.onPhoneResolved?.(chatId, phone)
      } catch (error) {
        fail('合并号码待解析的记录', error)
      }
      return phone
    }
    markPhoneLookupFailed(db, clock, chatId)
    return null
  }

  /** 实时消息：先入库（就算没有手机号也不丢），再尝试换算 LID。 */
  function onLive(msg: InboundMessage): void {
    try {
      if (!store(msg, 'live')) return
      changed()
      if (msg.phone !== null) stored(msg, 'live')
      else
        // 先试着换算手机号；换算不出来就以 LID 交给流程引擎（主动联系的会先建「号码待解析」的记录）
        void resolveChat(msg.chatId).then((phone) => {
          if (phone) changed()
          stored({ ...msg, phone }, 'live')
        })
    } catch (error) {
      fail('保存实时消息', error)
    }
  }

  async function resolvePendingPhones(): Promise<{ resolved: number; unresolved: number }> {
    let resolved = 0
    let unresolved = 0
    for (const chatId of chatsWithoutPhone(db)) {
      if ((await resolveChat(chatId)) !== null) resolved++
      else unresolved++
    }
    if (resolved > 0) changed()
    return { resolved, unresolved }
  }

  async function runCatchUp(): Promise<CatchUpResult> {
    const result: CatchUpResult = { skipped: false, phones: 0, inserted: 0, errors: [], phonesResolved: 0, phonesUnresolved: 0 }
    if (connection.status().status !== 'connected') return { ...result, skipped: true }
    // 号码待解析的达人（phone 是 LID 对话标识）不能按号码拉取，跳过
    const phones = new Set([...listCreators(db).map((c) => c.phone).filter((p) => !p.includes('@')), ...phonesWithMessages(db)])
    result.phones = phones.size
    for (const phone of phones) {
      try {
        for (const msg of await connection.getMessages(phone, CATCH_UP_LIMIT)) {
          // 按号码拉取的消息，即使对话用的是 LID，也知道手机号
          const full = { ...msg, phone: msg.phone ?? phone }
          if (store(full, 'catchup')) {
            result.inserted++
            stored(full, 'catchup')
          }
        }
      } catch (error) {
        result.errors.push({ phone, message: errorText(error) })
      }
    }
    const pending = await resolvePendingPhones()
    result.phonesResolved = pending.resolved
    result.phonesUnresolved = pending.unresolved
    if (result.inserted > 0) changed()
    return result
  }

  const api: MessageSync = {
    start() {
      if (unsubscribers.length > 0) return
      unsubscribers.push(
        connection.onIncoming(onLive),
        connection.onOutgoing(onLive),
        ...(connection.onEdited ? [connection.onEdited((m) => edited(m, 'live'))] : []),
        connection.onStatus((info) => {
          if (info.status === 'connected') {
            void api
              .catchUp()
              .catch((error: unknown) => fail('补抓', error))
              .then(() => media?.resumePending())
              .catch((error: unknown) => fail('补下载图片', error))
          }
        })
      )
    },
    stop() {
      while (unsubscribers.length > 0) unsubscribers.pop()!()
    },
    catchUp() {
      running ??= runCatchUp().finally(() => {
        running = null
      })
      return running
    },
    resolvePendingPhones
  }
  return api
}
