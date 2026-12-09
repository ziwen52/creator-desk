/**
 * 发送器：每次 tick 最多处理一条任务。
 * 顺序：急停 / 连接 → 启动后先核对「发送中」的任务（崩溃恢复）→ 等人工确认的任务 → 过期任务取消
 * → 取下一条到时间的任务 → 实时检查（对方回复过、黑名单、人工接管、历史数据）→ 安全阀 → 发送。
 * 全应用只有这里调用连接层的发送函数。
 */
import type { Clock } from '../clock'
import { ConnectionError, type Connection, type WaMessage } from '../connection'
import { getCreator, getCreatorByPhone, updateCreators } from '../creators'
import type { Db } from '../db'
import { lastIncomingAt, recordSent } from '../messages'
import { checkSend, emergencyStop, evaluateHealth, recordSend, type IsRefused } from '../safety'
import { imagePath } from '../templates'
import { matchSentParts, partsOf } from './parts'
import { cancelTask, getTask, nextDue, pendingBefore, tasksWithStatus, updateTask, type OutboxTask } from './store'

export const EXPIRE_AFTER_MS = 72 * 60 * 60_000
export const MAX_ATTEMPTS = 3
const RETRY_DELAY_MS = 5 * 60_000
const VERIFY_LIMIT = 50
/** 核对聊天记录时，往前多看一点（手机时间和电脑时间可能有偏差） */
const VERIFY_SLACK_MS = 2 * 60_000

export interface Notice {
  level: 'info' | 'warning' | 'error'
  title: string
  body: string
}

export type TickOutcome =
  | 'busy'
  | 'stopped'
  | 'not_connected'
  | 'recovered'
  | 'awaiting_manual'
  | 'idle'
  | 'waiting'
  | 'sent'
  | 'presented'
  | 'cancelled'
  | 'failed'
  | 'retry'
  | 'uncertain'

export interface TickResult {
  outcome: TickOutcome
  taskId?: number
  reason?: string
  retryAt?: number | null
}

export interface SenderOptions {
  db: Db
  clock: Clock
  connection: Connection
  /** 话术图片所在目录 */
  imagesDir: string
  random?: () => number
  notify?: (n: Notice) => void
  /** 人工确认模式：打开对话、填好内容，等我按发送 */
  presentManual?: (task: OutboxTask) => Promise<void>
  onChange?: () => void
  expireAfterMs?: number
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export function createSender(opts: SenderOptions) {
  const { db, clock, connection } = opts
  const random = opts.random ?? Math.random
  const notify = (n: Notice): void => opts.notify?.(n)
  const changed = (): void => opts.onChange?.()
  let busy = false
  let recovered = false
  let awaitingManual: number | null = null

  const isRefused: IsRefused = (phone) => {
    const c = getCreatorByPhone(db, phone)
    return c !== null && (c.blacklisted || c.stage === '不感兴趣')
  }

  function afterRecord(change: 'throttled' | 'recovered' | null): void {
    if (change === 'throttled') {
      notify({ level: 'warning', title: '安全阀：每日上限已减半', body: '近 50 条新建联的失败率或拒绝率异常，请检查号码质量和开场白。' })
    } else if (change === 'recovered') notify({ level: 'info', title: '安全阀：每日上限已恢复', body: '近 50 条新建联的失败率和拒绝率已回到正常范围。' })
  }

  function markSent(task: OutboxTask, messages: { id: string; at: number; type: string; text: string; mediaFileName: string | null }[]): void {
    for (const m of messages) {
      recordSent(db, clock, {
        result: { id: m.id, at: m.at },
        phone: task.phone,
        text: m.text,
        type: m.type,
        mediaFileName: m.mediaFileName,
        templateId: task.templateId,
        outboxTaskId: task.id
      })
    }
    updateTask(db, clock, task.id, { status: 'sent', sentAt: clock.now(), partsSent: partsOf(task).length, reason: null, nextTryAt: null })
    if (task.kind === 'open' && task.creatorId !== null) {
      const c = getCreator(db, task.creatorId)
      if (c && c.stage === '未联系') updateCreators(db, clock, [c.id], { stage: '已建联' })
    }
    afterRecord(recordSend(db, clock, { phone: task.phone, kind: task.kind, auto: task.mode === 'auto', outcome: 'sent', isRefused }, random))
  }

  function fail(task: OutboxTask, reason: string, countAsFailure: boolean): TickResult {
    updateTask(db, clock, task.id, { status: 'failed', reason, nextTryAt: null })
    if (countAsFailure) {
      afterRecord(recordSend(db, clock, { phone: task.phone, kind: task.kind, auto: task.mode === 'auto', outcome: 'failed', isRefused }, random))
    }
    return { outcome: 'failed', taskId: task.id, reason }
  }

  function cancel(task: OutboxTask, reason: string): TickResult {
    cancelTask(db, clock, task.id, reason)
    return { outcome: 'cancelled', taskId: task.id, reason }
  }

  /** 核对一条「发送中」的任务是否已经发出：发出了就标成已发，没发完就重新排队（从没发的部分继续）。 */
  async function verify(task: OutboxTask): Promise<'sent' | 'requeued'> {
    const since = (task.sendingAt ?? task.createdAt) - VERIFY_SLACK_MS
    const history = await connection.getMessages(task.phone, VERIFY_LIMIT)
    const outgoing = history.filter((m) => m.direction === 'out' && m.at >= since)
    const parts = partsOf(task)
    const found = matchSentParts(parts, outgoing)
    if (found.length >= parts.length) {
      markSent(task, found)
      return 'sent'
    }
    updateTask(db, clock, task.id, {
      status: 'pending',
      partsSent: Math.max(task.partsSent, found.length),
      reason: '核对聊天记录：还没发出，已重新排队',
      nextTryAt: null
    })
    return 'requeued'
  }

  /** 启动后（或发送结果不确定后）核对所有「发送中」的任务。需要已连接。 */
  async function recover(): Promise<{ sent: number; requeued: number }> {
    const result = { sent: 0, requeued: 0 }
    for (const task of tasksWithStatus(db, 'sending')) {
      if (task.id === awaitingManual) continue
      result[(await verify(task)) === 'sent' ? 'sent' : 'requeued']++
    }
    recovered = true
    if (result.sent + result.requeued > 0) changed()
    return result
  }

  function expire(): number {
    const ms = opts.expireAfterMs ?? EXPIRE_AFTER_MS
    const old = pendingBefore(db, clock.now() - ms)
    for (const t of old) cancelTask(db, clock, t.id, `过期未发：计划时间已超过 ${Math.round(ms / 3_600_000)} 小时，不再补发`)
    if (old.length > 0) {
      notify({ level: 'warning', title: `发件箱：${old.length} 条任务过期未发`, body: `计划时间超过 ${Math.round(ms / 3_600_000)} 小时，已改为已取消，不会补发。` })
      changed()
    }
    return old.length
  }

  /** 实时检查；不满足返回取消原因。连接出问题时抛错（任务留在待发）。 */
  async function liveCheck(task: OutboxTask): Promise<string | null> {
    const creator = task.creatorId !== null ? getCreator(db, task.creatorId) : getCreatorByPhone(db, task.phone)
    if (creator?.blacklisted) return '达人在黑名单里'
    if (creator?.fromHistory) return '来自历史数据的达人，M3 流程引擎上线、确认后才自动发消息'
    if (creator?.takeoverUntil && creator.takeoverUntil > clock.now()) return '人工接管中'
    const local = lastIncomingAt(db, task.phone)
    if (local !== null && local > task.createdAt) return '对方在这条任务创建之后发过消息'
    const recent = await connection.getMessages(task.phone, 20)
    if (recent.some((m) => m.direction === 'in' && m.at > task.createdAt)) return '对方在这条任务创建之后发过消息'
    return null
  }

  async function sendParts(task: OutboxTask): Promise<TickResult> {
    const parts = partsOf(task)
    try {
      for (let i = task.partsSent; i < parts.length; i++) {
        const part = parts[i]!
        if (part.type === 'text') {
          const r = await connection.sendText(task.phone, part.text)
          recordSent(db, clock, { result: r, phone: task.phone, text: part.text, templateId: task.templateId, outboxTaskId: task.id })
        } else {
          const r = await connection.sendImage(task.phone, imagePath(opts.imagesDir, part.name), part.caption || undefined)
          recordSent(db, clock, {
            result: r,
            phone: task.phone,
            text: part.caption,
            type: 'image',
            mediaFileName: part.name,
            templateId: task.templateId,
            outboxTaskId: task.id
          })
        }
        updateTask(db, clock, task.id, { partsSent: i + 1 })
      }
    } catch (error) {
      return sendError(getTask(db, task.id)!, error)
    }
    markSent(getTask(db, task.id)!, [])
    return { outcome: 'sent', taskId: task.id }
  }

  function sendError(task: OutboxTask, error: unknown): TickResult {
    const code = error instanceof ConnectionError ? error.code : 'SEND_FAILED'
    const reason = errText(error)
    if (code === 'POSSIBLY_SENT') {
      // 留在「发送中」，下一次 tick 先核对聊天记录再决定
      recovered = false
      updateTask(db, clock, task.id, { reason: `发送结果不确定，待核对：${reason}` })
      return { outcome: 'uncertain', taskId: task.id, reason }
    }
    if (code === 'NOT_REGISTERED' || code === 'INVALID_PHONE') return fail(task, reason, true)
    if (code === 'BANNED') {
      emergencyStop(db, clock, 'WhatsApp 账号被封禁')
      updateTask(db, clock, task.id, { status: 'pending', reason: '账号被封禁，已急停' })
      notify({ level: 'error', title: '已急停：WhatsApp 账号被封禁', body: '发件箱已停止发送。' })
      return { outcome: 'stopped', taskId: task.id, reason }
    }
    if (task.attempts >= MAX_ATTEMPTS) return fail(task, `尝试 ${task.attempts} 次仍失败：${reason}`, false)
    updateTask(db, clock, task.id, { status: 'pending', reason: `第 ${task.attempts} 次发送失败，稍后重试：${reason}`, nextTryAt: clock.now() + RETRY_DELAY_MS * task.attempts })
    return { outcome: 'retry', taskId: task.id, reason }
  }

  async function processOne(): Promise<TickResult> {
    const status = connection.status().status
    if (status === 'banned') {
      emergencyStop(db, clock, 'WhatsApp 账号被封禁')
      return { outcome: 'stopped', reason: 'WhatsApp 账号被封禁' }
    }
    if (status !== 'connected') return { outcome: 'not_connected', reason: '连接不正常' }
    if (!recovered) {
      await recover()
      return { outcome: 'recovered' }
    }
    if (awaitingManual !== null) {
      const t = getTask(db, awaitingManual)
      if (t?.status === 'sending') return { outcome: 'awaiting_manual', taskId: t.id }
      awaitingManual = null
    }
    expire()
    const task = nextDue(db, clock.now())
    if (!task) return { outcome: 'idle' }
    const why = await liveCheck(task)
    if (why) return cancel(task, why)
    const gate = checkSend(db, clock, { phone: task.phone, auto: task.mode === 'auto', isRefused })
    if (!gate.ok) {
      if (gate.gate === 'per_creator') updateTask(db, clock, task.id, { nextTryAt: gate.retryAt, reason: gate.reason })
      return { outcome: gate.gate === 'stopped' ? 'stopped' : 'waiting', taskId: task.id, reason: gate.reason, retryAt: gate.retryAt }
    }
    if (task.kind === 'open' && task.partsSent === 0 && (await connection.checkNumber(task.phone)) === 'not_registered') {
      return fail(task, '号码未注册 WhatsApp', true)
    }
    updateTask(db, clock, task.id, { status: 'sending', attempts: task.attempts + 1, sendingAt: clock.now(), reason: null })
    const sending = getTask(db, task.id)!
    if (task.mode === 'manual') {
      awaitingManual = task.id
      try {
        await opts.presentManual?.(sending)
      } catch (error) {
        awaitingManual = null
        updateTask(db, clock, task.id, { status: 'pending', reason: `打开对话失败：${errText(error)}`, nextTryAt: clock.now() + RETRY_DELAY_MS })
        return { outcome: 'retry', taskId: task.id, reason: errText(error) }
      }
      return { outcome: 'presented', taskId: task.id }
    }
    return sendParts(sending)
  }

  /** 人工确认模式：我在 WhatsApp 里按了发送（收到自己发出的消息事件，或我在界面上点了「已发送」）。 */
  function completeManual(msg: WaMessage | null): boolean {
    if (awaitingManual === null) return false
    const task = getTask(db, awaitingManual)
    if (!task || task.status !== 'sending') {
      awaitingManual = null
      return false
    }
    if (msg && (msg.phone !== task.phone || msg.at < (task.sendingAt ?? 0) - VERIFY_SLACK_MS)) return false
    awaitingManual = null
    markSent(task, msg ? [msg] : [])
    changed()
    return true
  }

  return {
    async tick(): Promise<TickResult> {
      if (busy) return { outcome: 'busy' }
      busy = true
      try {
        const r = await processOne()
        if (r.outcome !== 'idle' && r.outcome !== 'busy' && r.outcome !== 'not_connected') changed()
        return r
      } catch (error) {
        return { outcome: 'not_connected', reason: errText(error) }
      } finally {
        busy = false
      }
    },
    recover,
    completeManual,
    awaitingManual: () => awaitingManual,
    /** 放弃等待中的人工确认任务（我没发）：取消 */
    abandonManual(reason = '人工确认时取消'): boolean {
      if (awaitingManual === null) return false
      const id = awaitingManual
      awaitingManual = null
      const ok = cancelTask(db, clock, id, reason)
      changed()
      return ok
    },
    /** 失败率 / 拒绝率重新判断（达人被标为不感兴趣后调用） */
    reevaluate: () => afterRecord(evaluateHealth(db, clock, isRefused)),
    isRefused
  }
}

export type Sender = ReturnType<typeof createSender>
