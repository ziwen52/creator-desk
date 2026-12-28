/**
 * 发送器：每次 tick 最多处理一条任务。
 * 顺序：急停 / 连接 → 启动后先核对「发送中」的任务（崩溃恢复）→ 过期任务取消 → 提醒我确认「人工确认」的任务（不占住后面的）
 * → 取下一条到时间的任务 → 实时检查（对方回复过、黑名单、人工参与、历史数据、AI 发送前检查）→ 安全阀 → 发送。
 * 全应用只有这里调用连接层的发送函数。
 */
import { ConnectionError } from '../connection'
import { getCreator, getCreatorByPhone, updateCreators } from '../creators'
import { STAGE, stageIs, stagesWhere } from '../stages'
import { lastIncomingAt, recordSent } from '../messages'
import { checkSend, emergencyStop, evaluateHealth, getSafetyConfig, recordSend, type IsRefused } from '../safety'
import { imagePath } from '../templates'
import { isPartial, matchUnsent, partLabel, partsSentCount, type PartState } from './parts'
import { getOutboxSettings } from './settings'
import { awaitingConfirm, cancelTask, confirmedAt, getTask, isExplicitKey, nextDue, noteWaiting, pendingBefore, releaseDeferred, tasksWithStatus, updateTask, type OutboxTask } from './store'
import type { Notice, SenderOptions, TickResult } from './types'

export type { Notice, SenderOptions, TickOutcome, TickResult } from './types'

export const EXPIRE_AFTER_MS = 72 * 60 * 60_000
/** 对方在这么久以内发过消息，我方发出的（非主动）消息按「回复」的较短间隔发 */
export const REPLY_WINDOW_MS = 24 * 3_600_000
/** 主动消息：开场白、跟进、阶段提醒、再次联系（始终用随机间隔） */
const PROACTIVE_PREFIXES = ['open:', 'follow:', 'remind:', 'recontact:'] as const

/** 这条任务按「回复」的节奏发：不是主动消息，并且对方最近 24 小时内发过消息 */
export function isReplyTask(task: Pick<OutboxTask, 'key'>, lastIncoming: number | null, now: number): boolean {
  if (PROACTIVE_PREFIXES.some((p) => task.key.startsWith(p))) return false
  return lastIncoming !== null && now - lastIncoming <= REPLY_WINDOW_MS
}
export const MAX_ATTEMPTS = 3
const RETRY_DELAY_MS = 5 * 60_000
/** 这些阶段一律不发（黑名单只放骗子，明确拒绝、不符合要求靠阶段拦住） */
export const NEVER_SEND_STAGES: ReadonlySet<string> = new Set(stagesWhere('neverSend'))
const VERIFY_LIMIT = 50
/** WhatsApp 给了消息 ID、但还没确认「已发出」（图片还在上传、网络慢）时，最多等这么久；期间不重发，免得对方收到两份 */
export const UNCONFIRMED_WAIT_MS = 3 * 60_000
/** 核对聊天记录时，往前多看一点（手机时间和电脑时间可能有偏差） */
const VERIFY_SLACK_MS = 2 * 60_000

/** 号码未注册的失败原因（导入时最常见的原因是美国号码缺了国家区号 1） */
export const NOT_REGISTERED_REASON = '号码未注册 WhatsApp（如果是美国号码，可能缺了 +1，可以在「达人」页点「检查号码格式」）'

const fmtLocal = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export function createSender(opts: SenderOptions) {
  const { db, clock, connection } = opts
  const random = opts.random ?? Math.random
  const notify = (n: Notice): void => opts.notify?.(n)
  const changed = (): void => opts.onChange?.()
  let busy = false
  let recovered = false
  /** 已经提醒过我确认的任务 */
  const askedConfirm = new Set<number>()

  const isRefused: IsRefused = (phone) => {
    const c = getCreatorByPhone(db, phone)
    return c !== null && (c.blacklisted || stageIs(c.stage, 'refusal'))
  }

  function afterRecord(change: 'throttled' | 'recovered' | null): void {
    if (change === 'throttled') {
      const unlimited = getSafetyConfig(db).dailyUnlimited
      notify({ level: 'warning', title: unlimited ? '安全阀：新建联异常' : '安全阀：每日上限已减半', body: `近 50 条新建联的失败率或拒绝率异常，请检查号码质量和开场白。${unlimited ? '你设了每日不限，没有自动减半。' : ''}` })
    } else if (change === 'recovered') notify({ level: 'info', title: getSafetyConfig(db).dailyUnlimited ? '安全阀：新建联已恢复正常' : '安全阀：每日上限已恢复', body: '近 50 条新建联的失败率和拒绝率已回到正常范围。' })
  }

  /** 一部分发出了（拿到了 WhatsApp 消息 ID）：记进消息记录和任务的分部分状态 */
  function recordPart(task: OutboxTask, parts: PartState[], i: number, m: { id: string; at: number }): PartState[] {
    const p = parts[i]!
    recordSent(db, clock, {
      result: { id: m.id, at: m.at },
      phone: task.phone,
      text: p.text,
      type: p.type === 'image' ? 'image' : 'chat',
      mediaFileName: p.name,
      templateId: task.templateId,
      outboxTaskId: task.id
    })
    const next = parts.map((x, j) => (j === i ? { ...x, status: 'sent' as const, waId: m.id, reason: null } : x))
    updateTask(db, clock, task.id, { parts: next, partsSent: partsSentCount(next) })
    return next
  }

  /** 每部分都拿到了 WhatsApp 的「已发出」确认：任务记为已发 */
  function markSent(task: OutboxTask): void {
    updateTask(db, clock, task.id, { status: 'sent', sentAt: clock.now(), reason: null, nextTryAt: null })
    if (task.kind === 'open' && task.creatorId !== null) {
      const c = getCreator(db, task.creatorId)
      if (c && c.stage === STAGE.uncontacted) updateCreators(db, clock, [c.id], { stage: STAGE.connected })
    }
    afterRecord(recordSend(db, clock, { phone: task.phone, kind: task.kind, auto: task.mode === 'auto', outcome: 'sent', isRefused }, random))
    opts.onSent?.(getTask(db, task.id)!)
  }

  function fail(task: OutboxTask, reasonInput: string, countAsFailure: boolean): TickResult {
    const latest = getTask(db, task.id) ?? task
    const reason = isPartial(latest.parts) ? `部分失败：${reasonInput}（已发出的部分不会重发，点「重新发送」只补发没发出的）` : reasonInput
    updateTask(db, clock, task.id, { status: 'failed', reason, nextTryAt: null })
    if (countAsFailure) {
      afterRecord(recordSend(db, clock, { phone: task.phone, kind: task.kind, auto: task.mode === 'auto', outcome: 'failed', isRefused }, random))
    }
    return { outcome: 'failed', taskId: task.id, reason }
  }

  function failNotRegistered(task: OutboxTask): TickResult {
    const r = fail(task, NOT_REGISTERED_REASON, true)
    opts.onNotRegistered?.(getTask(db, task.id)!)
    return r
  }

  function cancel(task: OutboxTask, reason: string): TickResult {
    cancelTask(db, clock, task.id, reason)
    return { outcome: 'cancelled', taskId: task.id, reason }
  }

  /**
   * 核对一条「发送中」的任务是否已经发出：只认 WhatsApp 确认过（ack ≥ 1）的消息——没发出去的图片也会留在聊天里
   * （红色感叹号或时钟），以前把它当成已发。都发出了就标成已发；已经有消息 ID、WhatsApp 还没确认的先等着，不重发；
   * 确定没发完的重新排队（只发没发出的部分），试满次数还不行就标成失败，写明原因。
   */
  async function verify(task: OutboxTask): Promise<'sent' | 'requeued' | 'waiting' | 'failed'> {
    const since = (task.sendingAt ?? task.createdAt) - VERIFY_SLACK_MS
    const history = await connection.getMessages(task.phone, VERIFY_LIMIT)
    const known = new Set([...task.parts.map((p) => p.waId), ...task.parts.flatMap((p) => p.attempts ?? [])].filter(Boolean))
    const outgoing = history.filter((m) => m.direction === 'out' && m.at >= since && !known.has(m.id))
    let parts = task.parts
    // 上次发送留下的消息：后来确认发出了就算已发，还在上传 / 排队的先等
    let inFlight = false
    for (const [i, p] of task.parts.entries()) {
      if (p.status === 'sent') continue
      const mine = history.filter((m) => (p.attempts ?? []).includes(m.id))
      const ok = mine.find((m) => (m.ack ?? 0) >= 1)
      if (ok) parts = recordPart(task, parts, i, ok)
      else if (mine.some((m) => (m.ack ?? 0) === 0)) inFlight = true
    }
    // 发送超时、没拿到消息 ID：聊天里有一条同类型、还没确认的消息，也当作还在路上
    const waitingType = parts.find((p) => p.status !== 'sent')?.type === 'image' ? 'image' : 'chat'
    if (!inFlight && matchUnsent(parts, outgoing).length === 0) inFlight = outgoing.some((m) => m.ack === 0 && m.type === waitingType)
    if (inFlight && clock.now() - (task.sendingAt ?? task.createdAt) < UNCONFIRMED_WAIT_MS) return 'waiting'
    if (!inFlight) for (const { index, msg } of matchUnsent(parts, outgoing)) parts = recordPart(task, parts, index, msg)
    if (parts.every((p) => p.status === 'sent')) {
      markSent(getTask(db, task.id)!)
      return 'sent'
    }
    const last = task.reason ? `；${task.reason.replace(/^发送结果不确定，待核对：/, '')}` : ''
    if (inFlight) {
      // 等了很久还没确认：不自动重发（网络恢复后 WhatsApp 可能还会把它发出去），交给我决定
      fail(getTask(db, task.id)!, `WhatsApp 一直没有确认「已发出」${last}。请先看一下对话里这条消息的状态，再决定要不要补发`, false)
      return 'failed'
    }
    if (task.attempts >= MAX_ATTEMPTS) {
      fail(getTask(db, task.id)!, `尝试 ${task.attempts} 次仍没有发出${last}`, false)
      return 'failed'
    }
    updateTask(db, clock, task.id, { status: 'pending', reason: `核对聊天记录：还有没发出的部分，已重新排队（只发没发出的）${last}`, nextTryAt: null })
    return 'requeued'
  }

  /** 启动后（或发送结果不确定后）核对所有「发送中」的任务。需要已连接。 */
  async function recover(): Promise<{ sent: number; requeued: number; waiting: number }> {
    const result = { sent: 0, requeued: 0, waiting: 0 }
    let failed = 0
    for (const task of tasksWithStatus(db, 'sending')) {
      const r = await verify(task)
      if (r === 'failed') failed++
      else result[r]++
    }
    // 还有在等确认的：下一次 tick 再核对
    recovered = result.waiting === 0
    if (result.sent + result.requeued + failed > 0) changed()
    return result
  }

  function expire(): number {
    const ms = opts.expireAfterMs ?? getOutboxSettings(db).expireHours * 3_600_000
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
    if (creator?.phonePending) return '号码待解析（只有 LID），换算出手机号后才能发送'
    // confirmedEnd：我亲自写的指令消息，弹窗确认过要发给明确拒绝的达人
    if (creator && NEVER_SEND_STAGES.has(creator.stage) && !(task.meta?.confirmedEnd === true && stageIs(creator.stage, 'refusal'))) return `达人阶段是「${creator.stage}」，不再发消息`
    if (creator?.fromHistory && !isExplicitKey(task.key)) return '来自历史数据的达人，「纳入自动流程」后才自动发消息'
    // 人工参与：我点了发送的（草稿、产品图、选素材）照常发，其他自动任务不发
    if (creator?.takeoverUntil && creator.takeoverUntil > clock.now() && !isExplicitKey(task.key) && task.meta?.approved !== true) return '人工参与中：只发我确认过的消息'
    const extra = opts.preSendCheck?.(task) ?? null
    if (extra) return extra
    // 「人工确认」的按我点确认的时间算：我是看着当时的对话点的
    const since = confirmedAt(task) ?? task.createdAt
    const local = lastIncomingAt(db, task.phone)
    if (local !== null && local > since) return '对方在这条任务创建之后发过消息'
    const recent = await connection.getMessages(task.phone, 20)
    if (recent.some((m) => m.direction === 'in' && m.at > since)) return '对方在这条任务创建之后发过消息'
    return null
  }

  /** 一部分一部分发：每部分拿到消息 ID 才算发出；失败时停下，只把这一部分标成失败 */
  async function sendParts(task: OutboxTask): Promise<TickResult> {
    let parts = task.parts
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!
      if (part.status === 'sent') continue
      // 先记下开始发送的时间：发送失败时 WhatsApp 也会为本地那条消息触发「自己发出的消息」事件，靠它认出是本应用发的
      parts = parts.map((x, j) => (j === i ? { ...x, triedAt: clock.now() } : x))
      updateTask(db, clock, task.id, { parts })
      try {
        const r =
          part.type === 'text'
            ? await connection.sendText(task.phone, part.text)
            : await connection.sendImage(task.phone, imagePath(opts.imagesDir, part.name ?? ''))
        if (!r.id) throw new ConnectionError('POSSIBLY_SENT', '没有拿到 WhatsApp 消息 ID')
        parts = recordPart(task, parts, i, r)
      } catch (error) {
        const code = error instanceof ConnectionError ? error.code : 'SEND_FAILED'
        const label = partLabel(parts, i)
        const waId = error instanceof ConnectionError ? error.waId : null
        const attempts = (p: PartState): string[] => (waId ? [...(p.attempts ?? []), waId] : (p.attempts ?? []))
        const next = parts.map((x, j) => (j !== i ? x : code !== 'POSSIBLY_SENT' ? { ...x, status: 'failed' as const, reason: errText(error), attempts: attempts(x) } : { ...x, attempts: attempts(x) }))
        updateTask(db, clock, task.id, { parts: next })
        return sendError(getTask(db, task.id)!, error, parts.length > 1 ? label : null)
      }
    }
    markSent(getTask(db, task.id)!)
    return { outcome: 'sent', taskId: task.id }
  }

  function sendError(task: OutboxTask, error: unknown, partName: string | null = null): TickResult {
    const code = error instanceof ConnectionError ? error.code : 'SEND_FAILED'
    const reason = partName ? `${partName}：${errText(error)}` : errText(error)
    if (code === 'POSSIBLY_SENT') {
      // 留在「发送中」，下一次 tick 先核对聊天记录再决定
      recovered = false
      updateTask(db, clock, task.id, { reason: `发送结果不确定，待核对：${reason}` })
      return { outcome: 'uncertain', taskId: task.id, reason }
    }
    if (code === 'NOT_REGISTERED') return failNotRegistered(task)
    if (code === 'INVALID_PHONE') return fail(task, reason, true)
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
      const r = await recover()
      return r.waiting > 0 ? { outcome: 'uncertain', reason: '等 WhatsApp 确认上一条已发出' } : { outcome: 'recovered' }
    }
    expire()
    for (const t of awaitingConfirm(db, clock.now())) {
      if (askedConfirm.has(t.id)) continue
      askedConfirm.add(t.id)
      opts.onNeedConfirm?.(t)
      changed()
    }
    if (getSafetyConfig(db).perCreatorUnlimited) releaseDeferred(db, clock)
    const task = nextDue(db, clock.now())
    if (!task) return { outcome: 'idle' }
    const why = await liveCheck(task)
    if (why) return cancel(task, why)
    const gate = checkSend(db, clock, { phone: task.phone, auto: task.mode === 'auto', isRefused, reply: isReplyTask(task, lastIncomingAt(db, task.phone), clock.now()) })
    if (!gate.ok) {
      if (gate.gate === 'per_creator') updateTask(db, clock, task.id, { nextTryAt: gate.retryAt, reason: gate.reason })
      // 间隔只等几秒到一两分钟，不用写；其他的写明原因和什么时候能发
      else if (gate.gate !== 'interval') noteWaiting(db, clock, `还没发：${gate.reason}${gate.retryAt ? `，${fmtLocal(gate.retryAt)} 后自动发` : '，恢复发送后自动发'}`)
      return { outcome: gate.gate === 'stopped' ? 'stopped' : 'waiting', taskId: task.id, reason: gate.reason, retryAt: gate.retryAt }
    }
    if (task.kind === 'open' && task.partsSent === 0 && (await connection.checkNumber(task.phone)) === 'not_registered') {
      return failNotRegistered(task)
    }
    updateTask(db, clock, task.id, { status: 'sending', attempts: task.attempts + 1, sendingAt: clock.now(), reason: null })
    const sending = getTask(db, task.id)!
    return sendParts(sending)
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
    /** 失败率 / 拒绝率重新判断（达人被标为暂不感兴趣 / 明确拒绝后调用） */
    reevaluate: () => afterRecord(evaluateHealth(db, clock, isRefused)),
    isRefused
  }
}

export type Sender = ReturnType<typeof createSender>
