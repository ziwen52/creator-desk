import type { Clock } from '../clock'
import { creatorNames } from '../creators'
import type { Db } from '../db'
import type { InboundMessage, SentResult } from './port'

import { CATCHUP_MEDIA_MS, MEDIA_TYPES, type CapturedBy, type Conversation, type MediaStatus, type MessageSource, type RecordOutcome, type StoredMessage, type VisionStatus } from './model'

export type { CapturedBy, Conversation, MessageSource, RecordOutcome, StoredMessage }

interface MessageRow {
  id: number
  wa_id: string
  chat_id: string
  phone: string | null
  direction: 'in' | 'out'
  sent_at: number
  type: string
  body: string
  media_file_name: string | null
  source: MessageSource
  template_id: number | null
  outbox_task_id: number | null
  captured_by: CapturedBy
  media_file: string | null
  media_status: MediaStatus | null
  media_error: string | null
  media_size: number | null
  vision_status: VisionStatus | null
  vision_desc: string | null
  vision_text: string | null
  vision_kind: string | null
  vision_at: number | null
  edited_at: number | null
}

const toMessage = (r: MessageRow): StoredMessage => ({
  id: r.id,
  waId: r.wa_id,
  chatId: r.chat_id,
  phone: r.phone,
  direction: r.direction,
  sentAt: r.sent_at,
  type: r.type,
  body: r.body,
  mediaFileName: r.media_file_name,
  source: r.source,
  templateId: r.template_id,
  outboxTaskId: r.outbox_task_id,
  capturedBy: r.captured_by,
  editedAt: r.edited_at,
  media: r.media_status ? { status: r.media_status, file: r.media_file, error: r.media_error, size: r.media_size } : null,
  vision: r.vision_status
    ? { status: r.vision_status, description: r.vision_desc, text: r.vision_text, kind: r.vision_kind, at: r.vision_at }
    : null
})

/** 对方发来的图片：补抓的旧消息超过 7 天不下载；其他新图片等下载、等识别 */
function initialMedia(msg: InboundMessage, capturedBy: CapturedBy, now: number): { media: MediaStatus | null; error: string | null; vision: VisionStatus | null } {
  if (msg.direction !== 'in' || !MEDIA_TYPES.includes(msg.type)) return { media: null, error: null, vision: null }
  if (capturedBy === 'catchup' && now - msg.at > CATCHUP_MEDIA_MS) return { media: 'skipped', error: '补抓的旧消息超过 7 天，不下载', vision: 'none' }
  return { media: 'pending', error: null, vision: 'pending' }
}

export interface RecordOptions {
  source: MessageSource
  capturedBy: CapturedBy
  templateId?: number | null
  outboxTaskId?: number | null
}

/**
 * 写入一条消息，用 WhatsApp 消息 ID 去重。
 * 已存在时：若这次是「本应用发送」而库里记成了「手动」（事件比发送结果先到），改成 app 并补上话术 / 任务编号；
 * 若库里没有手机号而这次有，补上手机号。
 */
export function recordMessage(db: Db, clock: Clock, msg: InboundMessage, opts: RecordOptions): RecordOutcome {
  return db.transaction((): RecordOutcome => {
    const existing = db.prepare('SELECT id, source, phone FROM messages WHERE wa_id = ?').get(msg.id) as
      | { id: number; source: MessageSource; phone: string | null }
      | undefined
    if (!existing) {
      const m = initialMedia(msg, opts.capturedBy, clock.now())
      db.prepare(
        `INSERT INTO messages (wa_id, chat_id, phone, direction, sent_at, type, body, media_file_name,
           source, template_id, outbox_task_id, captured_by, created_at, media_status, media_error, vision_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        msg.id, msg.chatId, msg.phone, msg.direction, msg.at, msg.type, msg.text, msg.mediaFileName,
        opts.source, opts.templateId ?? null, opts.outboxTaskId ?? null, opts.capturedBy, clock.now(),
        m.media, m.error, m.vision
      )
      return 'inserted'
    }
    let outcome: RecordOutcome = 'duplicate'
    if (opts.source === 'app' && existing.source === 'manual') {
      db.prepare('UPDATE messages SET source = ?, template_id = ?, outbox_task_id = ? WHERE id = ?').run(
        'app', opts.templateId ?? null, opts.outboxTaskId ?? null, existing.id
      )
      outcome = 'upgraded'
    }
    if (existing.phone === null && msg.phone !== null) {
      db.prepare('UPDATE messages SET phone = ? WHERE id = ?').run(msg.phone, existing.id)
    }
    return outcome
  })()
}

/**
 * 一条消息被编辑了：内容改成编辑后的，记下编辑时间。内容没变（重复的编辑事件、补抓到的同一内容）返回 null。
 * 库里还没有这条消息返回 null（交给正常入库）。
 */
export function applyEdit(db: Db, clock: Clock, waId: string, text: string): StoredMessage | null {
  const row = db.prepare('SELECT id, body FROM messages WHERE wa_id = ?').get(waId) as { id: number; body: string } | undefined
  if (!row || row.body === text) return null
  db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(text, clock.now(), row.id)
  return getMessageByWaId(db, waId)
}

export interface SentMessageInput {
  result: SentResult
  phone: string
  text: string
  type?: string
  mediaFileName?: string | null
  templateId?: number | null
  outboxTaskId?: number | null
}

/** 一条记成「手动」的消息其实是本应用发件箱发送（或发送失败）留下的：改记为「本应用发送」。返回是否改了。 */
export function claimForApp(db: Db, waId: string, outboxTaskId: number): boolean {
  return db.prepare(`UPDATE messages SET source = 'app', outbox_task_id = ? WHERE wa_id = ? AND source = 'manual'`).run(outboxTaskId, waId).changes > 0
}

/** 发件箱发送成功后调用：记为「本应用发送」。 */
export function recordSent(db: Db, clock: Clock, input: SentMessageInput): RecordOutcome {
  const msg: InboundMessage = {
    id: input.result.id,
    chatId: `${input.phone}@c.us`,
    phone: input.phone,
    direction: 'out',
    at: input.result.at,
    type: input.type ?? 'chat',
    text: input.text,
    mediaFileName: input.mediaFileName ?? null
  }
  return recordMessage(db, clock, msg, {
    source: 'app',
    capturedBy: 'send',
    templateId: input.templateId ?? null,
    outboxTaskId: input.outboxTaskId ?? null
  })
}

export function listConversations(db: Db): Conversation[] {
  const rows = db
    .prepare(
      `SELECT COALESCE(phone, chat_id) AS key, MAX(phone) AS phone, COUNT(*) AS count, MAX(sent_at) AS last_at
       FROM messages GROUP BY COALESCE(phone, chat_id) ORDER BY last_at DESC`
    )
    .all() as { key: string; phone: string | null; count: number; last_at: number }[]
  const names = creatorNames(db)
  const last = db.prepare(
    `SELECT chat_id, body, direction FROM messages WHERE COALESCE(phone, chat_id) = ? ORDER BY sent_at DESC, id DESC LIMIT 1`
  )
  return rows.map((r) => {
    const l = last.get(r.key) as { chat_id: string; body: string; direction: 'in' | 'out' }
    return {
      key: r.key,
      phone: r.phone,
      chatId: l.chat_id,
      name: r.phone ? (names.get(r.phone) ?? null) : null,
      lastAt: r.last_at,
      lastBody: l.body,
      lastDirection: l.direction,
      count: r.count
    }
  })
}

/** 某个对话的消息（从旧到新）；key 是手机号，或没换算出号码的 chat_id。 */
export function listMessages(db: Db, key: string, limit = 500): StoredMessage[] {
  const rows = db
    .prepare(
      `SELECT * FROM (SELECT * FROM messages WHERE COALESCE(phone, chat_id) = ? ORDER BY sent_at DESC, id DESC LIMIT ?)
       ORDER BY sent_at, id`
    )
    .all(key, limit) as MessageRow[]
  return rows.map(toMessage)
}

export function getMessageByWaId(db: Db, waId: string): StoredMessage | null {
  const row = db.prepare('SELECT * FROM messages WHERE wa_id = ?').get(waId) as MessageRow | undefined
  return row ? toMessage(row) : null
}

/** 有消息记录的手机号（补抓对象之一）。 */
export function phonesWithMessages(db: Db): string[] {
  const rows = db.prepare('SELECT DISTINCT phone FROM messages WHERE phone IS NOT NULL').all() as { phone: string }[]
  return rows.map((r) => r.phone)
}

/** 还没换算出手机号的对话。 */
export function chatsWithoutPhone(db: Db): string[] {
  const rows = db.prepare('SELECT DISTINCT chat_id FROM messages WHERE phone IS NULL').all() as { chat_id: string }[]
  return rows.map((r) => r.chat_id)
}

export function setPhoneForChat(db: Db, chatId: string, phone: string): number {
  return db.prepare('UPDATE messages SET phone = ? WHERE chat_id = ? AND phone IS NULL').run(phone, chatId).changes
}

export function markPhoneLookupFailed(db: Db, clock: Clock, chatId: string): void {
  db.prepare(
    'UPDATE messages SET phone_lookup_attempts = phone_lookup_attempts + 1, phone_lookup_at = ? WHERE chat_id = ? AND phone IS NULL'
  ).run(clock.now(), chatId)
}

export function phoneLookupAttempts(db: Db, chatId: string): number {
  const row = db.prepare('SELECT MAX(phone_lookup_attempts) AS n FROM messages WHERE chat_id = ?').get(chatId) as {
    n: number | null
  }
  return row.n ?? 0
}

/** 号码改了（补国家区号）：旧号码下的消息归到新号码 */
export function movePhone(db: Db, from: string, to: string): number {
  return db.prepare('UPDATE messages SET phone = ? WHERE phone = ?').run(to, from).changes
}

/** 这个号码最近一条对方发来的消息的时间；没有返回 null。 */
export function lastIncomingAt(db: Db, phone: string): number | null {
  const row = db.prepare(`SELECT MAX(sent_at) AS at FROM messages WHERE phone = ? AND direction = 'in'`).get(phone) as { at: number | null }
  return row.at
}

/** 这个号码最近一条我发出的消息的时间（应用发送和手动都算）；没有返回 null。 */
export function lastOutgoingAt(db: Db, phone: string): number | null {
  const row = db.prepare(`SELECT MAX(sent_at) AS at FROM messages WHERE phone = ? AND direction = 'out'`).get(phone) as { at: number | null }
  return row.at
}
