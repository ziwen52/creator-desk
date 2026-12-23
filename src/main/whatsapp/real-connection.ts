/**
 * 真实连接：用 WhatsApp 视图里的页面桥实现 core 的 Connection 接口。
 * 状态由 deriveStatus 从「页面状态 + 启动自检 + wa-js 连接模式」推导。
 */
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, extname } from 'node:path'
import { z } from 'zod'
import type { Clock } from '../../core/clock'
import {
  ConnectionError,
  deriveStatus,
  normalizePhone,
  type Connection,
  type MediaDownload,
  type RawConnectionSnapshot,
  type StatusInfo,
  type WaMessage
} from '../../core/connection'
import { sniffImage } from '../../core/templates'
import { BridgeError, type BridgeClient } from './bridge-client'
import { viewState, type ViewHooks } from './view'
import { judgeSend } from './send-result'

const messageSchema = z.object({
  id: z.string().min(1),
  chatId: z.string().min(1),
  phone: z.string().regex(/^\d+$/).nullable(),
  direction: z.enum(['in', 'out']),
  at: z.number(),
  type: z.string(),
  text: z.string(),
  mediaFileName: z.string().nullable(),
  ack: z.number().nullable().optional(),
  edited: z.boolean().optional()
})
const streamSchema = z.object({
  mode: z.string().nullable(),
  info: z.string().nullable(),
  authenticated: z.boolean().nullable()
})
const eventStatSchema = z.object({ count: z.number(), lastAt: z.number().nullable(), fromMe: z.number().optional(), system: z.number().optional() })
export const bridgeStatusSchema = z.object({
  ready: z.boolean(),
  version: z.string().nullable(),
  missing: z.array(z.string()),
  authenticated: z.boolean().nullable(),
  streamMode: z.string().nullable(),
  streamInfo: z.string().nullable(),
  subscribed: z.boolean(),
  events: z.record(z.string(), eventStatSchema),
  chatFunctions: z.array(z.string()),
  contactFunctions: z.array(z.string()),
  /** WPP.chat.downloadMedia 在不在（不在就不下载图片） */
  mediaDownload: z.boolean().optional(),
  /** chat.msg_edited 订阅成功（收得到编辑消息） */
  editEvents: z.boolean().optional(),
  title: z.string()
})
export type BridgeStatus = z.infer<typeof bridgeStatusSchema>
const mediaResultSchema = z.union([
  z.object({ base64: z.string(), mimetype: z.string() }),
  z.object({ error: z.enum(['too_large', 'unavailable', 'failed']), message: z.string().optional(), size: z.number().optional() })
])

const sendResultSchema = z.union([
  z.object({ error: z.literal('NOT_REGISTERED') }),
  z.object({ id: z.string(), ack: z.number(), result: z.string().nullable().optional(), mediaStage: z.string().nullable().optional(), trace: z.array(z.string()).optional() })
])


const SEND_TIMEOUT_MS = 180_000
const MAX_IMAGE_BYTES = 16 * 1024 * 1024
const IMAGE_TYPES: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' }

export interface RealConnection extends Connection {
  readonly hooks: ViewHooks
  /** 重新向页面桥读取一次状态（自检用） */
  refresh(): Promise<BridgeStatus | null>
  lastBridgeStatus(): BridgeStatus | null
}

export function createRealConnection(clock: Clock, log: (msg: string, err?: unknown) => void): RealConnection {
  const raw: Omit<RawConnectionSnapshot, 'page' | 'pageError'> = {
    wppReady: false,
    missing: null,
    authenticated: null,
    streamMode: null,
    streamInfo: null
  }
  let current: StatusInfo = { status: 'disconnected', detail: 'WhatsApp 视图未创建' }
  let lastStatus: BridgeStatus | null = null
  const incoming = new Set<(m: WaMessage) => void>()
  const outgoing = new Set<(m: WaMessage) => void>()
  const edits = new Set<(m: WaMessage) => void>()
  const statusCbs = new Set<(s: StatusInfo) => void>()
  const boundClients = new WeakSet<BridgeClient>()

  function recompute(): void {
    const next = deriveStatus({ ...raw, page: viewState.pageState, pageError: viewState.pageError ?? viewState.injectError })
    if (next.status === current.status && next.detail === current.detail) return
    current = next
    log(`连接状态：${next.status}${next.detail ? `（${next.detail}）` : ''}`)
    for (const cb of statusCbs) cb(next)
  }

  function client(): BridgeClient {
    const c = viewState.client
    if (!c) throw new ConnectionError('NOT_CONNECTED', 'WhatsApp 视图未创建')
    return c
  }

  function assertConnected(): void {
    if (current.status === 'connected') return
    if (current.status === 'banned') throw new ConnectionError('BANNED', '账号被封禁')
    if (current.status === 'unavailable') throw new ConnectionError('UNAVAILABLE', current.detail ?? '连接不可用')
    throw new ConnectionError('NOT_CONNECTED', `未连接（${current.status}）`)
  }

  async function refresh(): Promise<BridgeStatus | null> {
    const c = viewState.client
    if (!c || !raw.wppReady) return null
    try {
      const s = bridgeStatusSchema.parse(await c.request('status', {}, 15_000))
      lastStatus = s
      raw.missing = s.missing
      raw.authenticated = s.authenticated
      raw.streamMode = s.streamMode
      raw.streamInfo = s.streamInfo
      recompute()
      return s
    } catch (error) {
      log('读取页面桥状态失败', error)
      return null
    }
  }

  function bind(c: BridgeClient): void {
    if (boundClients.has(c)) return
    boundClients.add(c)
    c.on('message', (data) => {
      const parsed = messageSchema.safeParse(data)
      if (!parsed.success) return log('收到格式不对的消息事件', parsed.error)
      for (const cb of parsed.data.direction === 'in' ? incoming : outgoing) cb(parsed.data)
    })
    c.on('edit', (data) => {
      const parsed = messageSchema.safeParse(data)
      if (!parsed.success) return log('收到格式不对的编辑事件', parsed.error)
      for (const cb of edits) cb(parsed.data)
    })
    c.on('stream', (data) => {
      const s = streamSchema.safeParse(data)
      if (!s.success) return
      raw.streamMode = s.data.mode
      raw.streamInfo = s.data.info
      raw.authenticated = s.data.authenticated
      recompute()
    })
    c.on('error', (data) => log(`页面桥错误：${JSON.stringify(data)}`))
  }

  const hooks: ViewHooks = {
    onPageChange() {
      if (viewState.pageState !== 'loaded') {
        Object.assign(raw, { wppReady: false, missing: null, authenticated: null, streamMode: null, streamInfo: null })
        lastStatus = null
      }
      recompute()
    },
    onReady(c) {
      bind(c)
      raw.wppReady = true
      // 启动自检：检查要用的 WPP 函数和事件是否都在
      void refresh().then((s) => {
        if (s && s.missing.length > 0) log(`启动自检发现缺少：${s.missing.join('、')}`)
      })
    }
  }

  async function send(method: 'sendText' | 'sendImage', params: Record<string, unknown>, what: string): Promise<{ id: string; at: number }> {
    assertConnected()
    const startedAt = clock.now()
    // 日志只写文件信息和发送结果，不写号码和内容
    const note = (text: string): void => log(`[发送] ${what} · 用时 ${((clock.now() - startedAt) / 1000).toFixed(1)} 秒 · ${text}`)
    let result: unknown
    try {
      result = await client().request(method, params, SEND_TIMEOUT_MS)
    } catch (error) {
      // 调用已经发出，无法确定是否发出：交给发件箱先核对聊天记录再决定是否重试
      const why = error instanceof BridgeError && error.timedOut ? '超时' : error instanceof Error ? error.message : String(error)
      note(`没有拿到结果：${why}`)
      throw new ConnectionError('POSSIBLY_SENT', `发送结果不确定：${why}`)
    }
    const r = sendResultSchema.parse(result)
    if ('error' in r) note('号码未注册')
    if ('error' in r) throw new ConnectionError('NOT_REGISTERED', '号码未注册 WhatsApp')
    const verdict = judgeSend(r)
    note(`${verdict === 'ok' ? '已发出' : `${verdict.code}（${verdict.message}）`} · ack=${r.ack} result=${r.result ?? '无'} 上传=${r.mediaStage ?? '无'} · ${(r.trace ?? []).join(' → ')}`)
    if (verdict !== 'ok') throw new ConnectionError(verdict.code, verdict.message, r.id || null)
    return { id: r.id, at: clock.now() }
  }

  const subscribe = <T>(set: Set<(v: T) => void>, cb: (v: T) => void) => {
    set.add(cb)
    return () => void set.delete(cb)
  }

  return {
    hooks,
    refresh,
    lastBridgeStatus: () => lastStatus,
    status: () => current,
    sendText: (phone, text) => send('sendText', { phone: normalizePhone(phone), text }, '文字'),
    async sendImage(phone, filePath, caption) {
      const mimetype = IMAGE_TYPES[extname(filePath).toLowerCase()]
      if (!mimetype) throw new ConnectionError('SEND_FAILED', `不支持的图片格式：${extname(filePath)}`)
      const info = await stat(filePath)
      if (info.size > MAX_IMAGE_BYTES) throw new ConnectionError('SEND_FAILED', '图片超过 16MB')
      const bytes = await readFile(filePath)
      const real = sniffImage(bytes)
      const what = `图片 ${basename(filePath)}（${Math.round(info.size / 1024)} KB，按 ${mimetype} 发，文件头 ${real ?? '认不出'}，目录 ${dirname(filePath)}）`
      const base64 = bytes.toString('base64')
      return send('sendImage', { phone: normalizePhone(phone), base64, mimetype, filename: basename(filePath), caption: caption ?? '' }, what)
    },
    async getMessages(phone, limit) {
      assertConnected()
      const list = await client().request('getMessages', { phone: normalizePhone(phone), limit }, 60_000)
      return z.array(messageSchema).parse(list).sort((a, b) => a.at - b.at)
    },
    async checkNumber(phone) {
      assertConnected()
      return z.enum(['registered', 'not_registered']).parse(await client().request('checkNumber', { phone: normalizePhone(phone) }))
    },
    async downloadMedia(messageId, maxBytes): Promise<MediaDownload> {
      assertConnected()
      let res: unknown
      try {
        res = await client().request('downloadMedia', { id: messageId, maxBytes }, 120_000)
      } catch (error) {
        return { ok: false, reason: 'failed', message: error instanceof Error ? error.message : String(error) }
      }
      const r = mediaResultSchema.parse(res)
      if ('error' in r) return { ok: false, reason: r.error, message: r.message ?? (r.error === 'too_large' ? '图片太大' : '下载失败'), size: r.size }
      return { ok: true, bytes: new Uint8Array(Buffer.from(r.base64, 'base64')), mimetype: r.mimetype }
    },
    async resolvePhone(chatId) {
      assertConnected()
      return z.string().regex(/^\d+$/).nullable().parse(await client().request('resolvePhone', { chatId }))
    },
    onIncoming: (cb) => subscribe(incoming, cb),
    onOutgoing: (cb) => subscribe(outgoing, cb),
    onEdited: (cb) => subscribe(edits, cb),
    onStatus: (cb) => subscribe(statusCbs, cb)
  }
}
