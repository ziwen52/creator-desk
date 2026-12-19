/**
 * 对方发来的图片：下载到数据目录 media/，结果记在这条消息上（media_* 列）；识别结果也记在这里（vision_* 列，由 ai 写入）。
 * 下载一张一张排队进行；下载失败只记原因，不影响消息入库。连接断开时留在「等下载」，连上后再试。
 * media/ 里的图片跟 AI 记录保留天数一致，到期清理（pruneMedia）。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Clock } from '../clock'
import type { Db } from '../db'
import { MAX_MEDIA_BYTES, mediaNameSchema, type MediaStatus, type StoredMessage, type VisionStatus } from './model'
import type { MessageFeed } from './port'
import { getMessageByWaId } from './store'

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }
const MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bin: 'application/octet-stream' }

export function setMediaResult(db: Db, id: number, r: { status: MediaStatus; file?: string | null; error?: string | null; size?: number | null }): void {
  db.prepare('UPDATE messages SET media_status = ?, media_file = ?, media_error = ?, media_size = ? WHERE id = ?').run(
    r.status,
    r.file ?? null,
    r.error ?? null,
    r.size ?? null,
    id
  )
}

export interface VisionResult {
  status: VisionStatus
  description?: string | null
  text?: string | null
  kind?: string | null
}

/** 记下识别结果（文字由 ai 先遮盖号码邮箱） */
export function setVisionResult(db: Db, clock: Clock, id: number, r: VisionResult): void {
  db.prepare('UPDATE messages SET vision_status = ?, vision_desc = ?, vision_text = ?, vision_kind = ?, vision_at = ? WHERE id = ?').run(
    r.status,
    r.description ?? null,
    r.text ?? null,
    r.kind ?? null,
    clock.now(),
    id
  )
}

/** 这些消息里还在等下载或等识别的图片（回复前等看图用）：wa_id 和入库时间 */
export function imagesAwaitingVision(db: Db, waIds: readonly string[]): { waId: string; createdAt: number }[] {
  if (waIds.length === 0) return []
  const rows = db
    .prepare(`SELECT wa_id, created_at FROM messages WHERE vision_status = 'pending' AND wa_id IN (${waIds.map(() => '?').join(',')})`)
    .all(...waIds) as { wa_id: string; created_at: number }[]
  return rows.map((r) => ({ waId: r.wa_id, createdAt: r.created_at }))
}

/** 等下载的图片（连上后补下载）：只看最近 7 天入库的 */
export function pendingDownloads(db: Db, since: number): string[] {
  const rows = db.prepare(`SELECT wa_id FROM messages WHERE media_status = 'pending' AND created_at >= ? ORDER BY id`).all(since) as { wa_id: string }[]
  return rows.map((r) => r.wa_id)
}

export function mediaPath(dir: string, name: string): string {
  return join(dir, mediaNameSchema.parse(name))
}

export function readMedia(dir: string, name: string): { bytes: Uint8Array; mimetype: string } {
  const file = mediaNameSchema.parse(name)
  const ext = file.split('.').pop() ?? 'bin'
  return { bytes: readFileSync(join(dir, file)), mimetype: MIME[ext] ?? MIME.bin! }
}

/** 图片 → data URI（对话页显示用） */
export function mediaDataUri(dir: string, name: string): string {
  const { bytes, mimetype } = readMedia(dir, name)
  return `data:${mimetype};base64,${Buffer.from(bytes).toString('base64')}`
}

/** 删除 before 之前入库的图片文件，消息上标「到期已清理」（识别出的描述保留） */
export function pruneMedia(db: Db, dir: string, before: number): number {
  const rows = db.prepare(`SELECT id, media_file FROM messages WHERE media_status = 'ok' AND created_at < ?`).all(before) as { id: number; media_file: string | null }[]
  for (const r of rows) {
    if (r.media_file && mediaNameSchema.safeParse(r.media_file).success) rmSync(join(dir, r.media_file), { force: true })
    db.prepare(`UPDATE messages SET media_status = 'expired', media_file = NULL WHERE id = ?`).run(r.id)
  }
  return rows.length
}

export interface MediaFetcher {
  /** 排队下载这条消息的图片；返回这一张处理完的 Promise */
  fetch(waId: string): Promise<void>
  /** 连上后补下载等下载的图片 */
  resumePending(): Promise<void>
}

export interface MediaFetcherOptions {
  db: Db
  clock: Clock
  feed: Pick<MessageFeed, 'downloadMedia'>
  dir: string
  /** 一张图片下载完成（交给 ai 识别） */
  onReady?: (msg: StoredMessage) => void
  /** 下载状态变了（界面刷新用） */
  onChange?: () => void
  onError?: (context: string, error: unknown) => void
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export function createMediaFetcher(o: MediaFetcherOptions): MediaFetcher {
  const { db, clock } = o
  let chain: Promise<void> = Promise.resolve()
  const queued = new Set<string>()

  async function download(waId: string): Promise<void> {
    const msg = getMessageByWaId(db, waId)
    if (!msg || msg.media?.status !== 'pending') return
    const stop = (status: MediaStatus, error: string, size?: number): void => {
      setMediaResult(db, msg.id, { status, error, size: size ?? null })
      setVisionResult(db, clock, msg.id, { status: 'none' })
      o.onChange?.()
    }
    if (!o.feed.downloadMedia) return stop('failed', '连接层不能下载图片')
    let r
    try {
      r = await o.feed.downloadMedia(waId, MAX_MEDIA_BYTES)
    } catch (e) {
      // 连接不可用：留在「等下载」，连上后再试
      o.onError?.('下载图片', e)
      return
    }
    if (!r.ok) {
      if (r.reason === 'too_large') return stop('skipped', '图片超过 10MB，不下载', r.size)
      return stop('failed', r.message.slice(0, 200))
    }
    if (r.bytes.length > MAX_MEDIA_BYTES) return stop('skipped', '图片超过 10MB，不下载', r.bytes.length)
    const ext = EXT[r.mimetype] ?? 'bin'
    const name = `${msg.id}-${createHash('sha256').update(r.bytes).digest('hex').slice(0, 8)}.${ext}`
    try {
      if (!existsSync(o.dir)) mkdirSync(o.dir, { recursive: true })
      writeFileSync(join(o.dir, name), r.bytes)
    } catch (e) {
      return stop('failed', `保存失败：${errText(e)}`.slice(0, 200))
    }
    setMediaResult(db, msg.id, { status: 'ok', file: name, size: r.bytes.length })
    o.onChange?.()
    const updated = getMessageByWaId(db, waId)
    if (updated) {
      try {
        o.onReady?.(updated)
      } catch (e) {
        o.onError?.('图片下载完成后的处理', e)
      }
    }
  }

  const api: MediaFetcher = {
    fetch(waId) {
      if (queued.has(waId)) return chain
      queued.add(waId)
      chain = chain.then(
        () => download(waId).catch((e: unknown) => o.onError?.('下载图片', e)),
        () => undefined
      ).finally(() => queued.delete(waId))
      return chain
    },
    async resumePending() {
      for (const waId of pendingDownloads(db, clock.now() - 7 * 86_400_000)) await api.fetch(waId)
    }
  }
  return api
}
