/**
 * AI 服务：把四种触发排成每位达人一份「待调用」，到点调用一次。
 * - 新消息：等对方停下 mergeWaitSec 秒（期间再来消息重新计时）再调用；调用期间来新消息 → 结果作废、重新调用；
 * - 同一时刻同一达人只发一条：回复和阶段通知同时出现时合并成一次调用；
 * - 影子档：跟进 / 阶段通知照 M3 的方式走，AI 只写记录；
 * - 我手动发消息（人工参与）：这位达人的旧草稿和在途的调用作废（不重来）；暂停 AI：完全不调用；
 * - 发件箱发出前再查一次（总开关、暂停、人工参与），我确认过的草稿除外；发出后应用草稿里勾选的建议。
 * - 看图：图片下载完识别一次（vision.ts）；新消息里有还没识别完的图片时，回复最多等 VISION_WAIT_MS，超时按「暂时看不到」继续。
 * 流程（flow）通过 AiHooks 调进来；flow 不依赖 ai。
 */
import type { EventBus } from '../events'
import { getCreator, getCreatorByPhone, type Creator } from '../creators'
import { creatorKey, type AiHooks, type FlowContext, type IncomingMessage, type ScheduledStep, type StageNotice } from '../flow'
import type { AdapterRouter } from './adapters'
import type { OutboxTask } from '../outbox'
import { expireDrafts, onTaskSent, reclaimNotices, settleQueued, voidDrafts } from './drafts'
import { executeJob, isEngaged, skipReason, type Current, type JobInput, type RunEnd } from './runner'
import { getAiSettings, stageAllowed, tierFor } from './settings'
import { pruneRuns, refUsed, runForRef } from './store'
import { imagesAwaitingVision, listMessages, pruneMedia, type StoredMessage } from '../messages'
import { unansweredIncoming } from './bar'
import { createVisionService, VISION_WAIT_MS, type VisionDeps } from './vision'
import { instruct, regenerate } from './instruct'
import type { InstructInput, InstructResult } from './model'

/** 实时消息之外，补抓到的消息只有这么新才触发回复 */
export const CATCHUP_REPLY_WINDOW_MS = 6 * 3_600_000
const DAY_MS = 86_400_000

interface Job extends JobInput {
  dueAt: number
  version: number
  running: boolean
  /** 不再需要（我手动回复了）：在途的调用结果作废、不重来 */
  cancel: string | null
}

export interface AiService {
  hooks: AiHooks
  /** messages 入库后、flow 处理完之后调用 */
  onIncoming(msg: IncomingMessage, capturedBy: 'live' | 'catchup' | 'send'): void
  /** 对方编辑了一条消息：当作一次新动作（旧草稿作废、按编辑后的内容重新生成） */
  onEdited(msg: StoredMessage, capturedBy: 'live' | 'catchup' | 'send'): void
  /** 到点的调用；返回本次跑完的结果（测试用） */
  tick(): Promise<RunEnd[]>
  /** 有没有在等的调用（测试 / 界面用） */
  pending(creatorId: number): { dueAt: number; running: boolean } | null
  /** 「重新生成」（草稿已过时或没有草稿时）：对方还没回复的消息里没处理过的，马上排一次调用 */
  refresh(creatorId: number): number
  /** 删除达人前清掉内存里的待调用 */
  forget(creatorId: number): void
  /** 发件箱发出任务后：应用草稿里勾选的建议 */
  onSent(task: OutboxTask): void
  /** 发件箱发送前：AI 的自动任务在总开关关了、暂停 AI、人工参与时不发（返回取消原因） */
  checkBeforeSend(task: OutboxTask): string | null
  /** 一张图片下载完成：识别一次（测试可以 await） */
  onMediaReady(msg: StoredMessage): Promise<void>
  /** 当前设置下有没有能看图的适配器 */
  visionAvailable(): Promise<boolean>
  /** 「让 AI 写」：我的临时指令 */
  instruct(input: InstructInput): Promise<InstructResult>
  /** 重新生成一条草稿 */
  regenerate(runId: number): Promise<InstructResult>
}

export interface AiServiceOptions {
  ctx: FlowContext
  router: AdapterRouter
  random?: () => number
  /** 看图：适配器、缩图工具、图片目录。不传就不识别图片（全部按「暂时看不到」） */
  vision?: Omit<VisionDeps, 'ctx'>
}

export function createAiService(o: AiServiceOptions): AiService {
  const { ctx } = o
  const { db, clock } = ctx
  const random = o.random ?? ctx.random
  const jobs = new Map<number, Job>()
  let lastPrune = 0
  const vision = o.vision ? createVisionService({ ctx, ...o.vision }) : null
  const nonce = (): string => Array.from({ length: 4 }, () => Math.floor(random() * 0x10000).toString(16).padStart(4, '0')).join('')

  const jobFor = (creatorId: number): Job => {
    let j = jobs.get(creatorId)
    if (!j) {
      j = { creatorId, replyRefs: [], replyAt: null, followup: null, notices: [], dueAt: clock.now(), version: 0, running: false, cancel: null }
      jobs.set(creatorId, j)
    }
    return j
  }

  const enabled = (): boolean => getAiSettings(db).enabled

  /** 新消息里有图片还在下载或识别：入库后 VISION_WAIT_MS 内先不调用 */
  const waitingForVision = (j: Job, now: number): boolean => {
    const ids = j.replyRefs.filter((r) => r.startsWith('msg:')).map((r) => r.slice(4))
    return imagesAwaitingVision(db, ids).some((m) => now - m.createdAt < VISION_WAIT_MS)
  }

  /** 影子档：只记录 AI 会怎么写，流程照 M3 走 */
  const shadowRun = (c: Creator, input: Omit<JobInput, 'creatorId' | 'forceShadow'>): void => {
    const job: JobInput = { creatorId: c.id, forceShadow: true, ...input }
    void executeJob({ ctx, router: o.router, nonce }, job, () => ({ ok: true })).catch((e: unknown) => console.warn('[ai] 影子调用出错：', e instanceof Error ? e.message : String(e)))
  }

  const hooks: AiHooks = {
    scheduled(c, step: ScheduledStep) {
      const s = getAiSettings(db)
      if (!s.enabled || c.aiPaused || !stageAllowed(s, c.stage, step.kind)) return false
      if (refUsed(db, step.key)) {
        const r = runForRef(db, step.key)
        // 影子档记录过的这一轮由 M3 处理
        return r?.tier !== 'shadow'
      }
      const followup = { key: step.key, kind: step.kind, round: step.round, label: step.label, missing: step.missing }
      if (tierFor(s, step.kind, c.stage) === 'shadow') {
        shadowRun(c, { replyRefs: [], replyAt: null, followup, notices: [] })
        return false
      }
      const j = jobFor(c.id)
      if (j.followup?.key === step.key) return true
      j.followup = followup
      j.version++
      if (!j.replyRefs.length) j.dueAt = clock.now()
      return true
    },
    stageNotice(c, n: StageNotice) {
      const s = getAiSettings(db)
      if (!s.enabled || !stageAllowed(s, c.stage, 'stage_notice')) return false
      if (skipReason(s, c, 'stage_notice', clock.now())) return false
      if (refUsed(db, n.key)) return true
      const notice = { key: n.key, event: n.event, detail: n.detail }
      if (tierFor(s, 'stage_notice', c.stage) === 'shadow') {
        shadowRun(c, { replyRefs: [], replyAt: null, followup: null, notices: [notice] })
        return false
      }
      const j = jobFor(c.id)
      if (j.notices.some((x) => x.key === n.key)) return true
      j.notices.push(notice)
      j.version++
      // 有正在等合并的新消息：一起发，不提前
      if (!j.replyRefs.length) j.dueAt = clock.now()
      return true
    },
    stepState(key) {
      const r = runForRef(db, key)
      if (!r || r.tier === 'shadow') return null
      if (r.status === 'running' || r.outcome === 'draft') return { state: 'pending' }
      if (r.outcome === 'queued') return null
      return { state: 'closed', at: r.decidedAt ?? r.updatedAt }
    },
    onManualSend(creatorId) {
      // 我手动回复了：旧草稿作废（建议一起作废），在途的调用结果不用、也不重来
      const voided = voidDrafts(ctx, creatorId, '我手动回复了，草稿作废')
      const j = jobs.get(creatorId)
      if (j?.running) {
        j.cancel = '我手动回复了'
        j.version++
      } else if (j) jobs.delete(creatorId)
      if (voided.length) ctx.onChange?.()
    }
  }

  /** 对方的一个新动作（新消息或编辑）：旧草稿作废，等合并时间后调用一次 */
  const queueReply = (c: Creator, ref: string, at: number, why: string): void => {
    if (refUsed(db, ref)) return
    // 在途的调用已经因为我手动回复作废了：新消息另起一份
    if (jobs.get(c.id)?.cancel) jobs.delete(c.id)
    const j = jobFor(c.id)
    if (j.replyRefs.includes(ref)) return
    // 新消息：旧草稿作废，阶段通知并入这次
    const voided = voidDrafts(ctx, c.id, why)
    for (const n of reclaimNotices(ctx, voided)) if (!j.notices.some((x) => x.key === n.key)) j.notices.push(n)
    if (voided.length) ctx.onChange?.()
    j.replyRefs.push(ref)
    j.replyAt = Math.max(j.replyAt ?? 0, at)
    // 对方回复了：这一轮跟进不再需要
    j.followup = null
    j.version++
    j.dueAt = clock.now() + getAiSettings(db).mergeWaitSec * 1000
  }

  return {
    hooks,
    onIncoming(msg, capturedBy) {
      if (msg.direction !== 'in' || !enabled()) return
      if (capturedBy === 'send') return
      if (capturedBy === 'catchup' && clock.now() - msg.at > CATCHUP_REPLY_WINDOW_MS) return
      const key = creatorKey(msg)
      const c = key === null ? null : getCreatorByPhone(db, key)
      if (!c) return
      queueReply(c, `msg:${msg.id}`, msg.at, '对方发来新消息，草稿作废并重新生成')
    },
    onEdited(m, capturedBy) {
      if (m.direction !== 'in' || !enabled() || capturedBy === 'send') return
      if (capturedBy === 'catchup' && clock.now() - (m.editedAt ?? m.sentAt) > CATCHUP_REPLY_WINDOW_MS) return
      const key = creatorKey(m)
      const c = key === null ? null : getCreatorByPhone(db, key)
      if (!c) return
      queueReply(c, `edit:${m.waId}:${m.editedAt ?? clock.now()}`, m.editedAt ?? clock.now(), '对方编辑了消息，草稿作废并按编辑后的内容重新生成')
    },
    async tick() {
      const now = clock.now()
      if (now - lastPrune > DAY_MS) {
        lastPrune = now
        const before = now - getAiSettings(db).retentionDays * DAY_MS
        pruneRuns(db, before)
        // 对方发来的图片跟 AI 记录一起到期（识别出的描述留在消息上）
        if (o.vision) pruneMedia(db, o.vision.mediaDir, before)
      }
      expireDrafts(ctx)
      settleQueued(ctx)
      if (!enabled()) {
        // 关了 AI：回到 M3（跟进 / 通知由流程下一次检查重新处理）
        jobs.clear()
        return []
      }
      const due = [...jobs.values()].filter((j) => !j.running && j.dueAt <= now && !waitingForVision(j, now))
      return Promise.all(
        due.map(async (j) => {
          if (!j.replyRefs.length && !j.followup && !j.notices.length) {
            jobs.delete(j.creatorId)
            return { kind: 'done', run: null } as RunEnd
          }
          j.running = true
          const version = j.version
          const input: JobInput = { creatorId: j.creatorId, replyRefs: [...j.replyRefs], replyAt: j.replyAt, followup: j.followup, notices: [...j.notices] }
          const current = (): Current => {
            if (j.cancel) return { ok: false, retry: false, reason: j.cancel }
            if (getCreator(db, j.creatorId) === null) return { ok: false, retry: false, reason: '达人已删除' }
            if (jobs.get(j.creatorId) !== j || j.version !== version) return { ok: false, retry: true, reason: '调用期间有新消息，作废重来' }
            return { ok: true }
          }
          const mine = (): boolean => jobs.get(j.creatorId) === j
          try {
            const end = await executeJob({ ctx, router: o.router, nonce }, input, current)
            if (j.cancel || (end.kind === 'done' && j.version === version)) {
              if (mine()) jobs.delete(j.creatorId)
            } else if (end.kind === 'done') {
              // 调用期间加进来的（来不及作废的情况）：去掉已经处理的部分
              j.replyRefs = j.replyRefs.filter((r) => !input.replyRefs.includes(r))
              j.notices = j.notices.filter((n) => !input.notices.some((x) => x.key === n.key))
              if (j.followup && input.followup?.key === j.followup.key) j.followup = null
            }
            return end
          } catch (e) {
            if (mine()) jobs.delete(j.creatorId)
            console.warn('[ai] 调用出错：', e instanceof Error ? e.message : String(e))
            return { kind: 'done', run: null } as RunEnd
          } finally {
            j.running = false
          }
        })
      )
    },
    pending(creatorId) {
      const j = jobs.get(creatorId)
      return j ? { dueAt: j.dueAt, running: j.running } : null
    },
    refresh(creatorId) {
      if (!enabled()) throw new Error('AI 总开关关着')
      const c = getCreator(db, creatorId)
      if (!c) throw new Error('达人不存在')
      const fresh = unansweredIncoming(listMessages(db, c.phone, 50))
      let n = 0
      for (const m of fresh) {
        const ref = m.editedAt ? `edit:${m.waId}:${m.editedAt}` : `msg:${m.waId}`
        if (refUsed(db, ref)) continue
        queueReply(c, ref, m.editedAt ?? m.sentAt, '我点了重新生成，草稿作废')
        n++
      }
      if (n === 0) throw new Error('最新的消息已经处理过了；要换个说法可以用「让 AI 写」')
      jobFor(c.id).dueAt = clock.now()
      ctx.onChange?.()
      return n
    },
    forget(creatorId) {
      jobs.delete(creatorId)
    },
    onSent(task) {
      onTaskSent(ctx, task)
    },
    checkBeforeSend(task) {
      if (task.source !== 'AI' || task.meta?.approved === true) return null
      if (!getAiSettings(db).enabled) return 'AI 总开关已关闭，在途的 AI 任务取消'
      const c = task.creatorId === null ? null : getCreator(db, task.creatorId)
      if (c?.aiPaused) return 'AI 已暂停，在途的 AI 任务取消'
      if (c && isEngaged(c, clock.now())) return '人工参与中：AI 不自动发，在途的 AI 任务取消'
      return null
    },
    async onMediaReady(msg) {
      if (vision) await vision.recognize(msg)
    },
    async visionAvailable() {
      return vision ? vision.available() : false
    },
    instruct(input) {
      return instruct({ ctx, router: o.router, nonce }, input)
    },
    regenerate(runId) {
      return regenerate({ ctx, router: o.router, nonce }, runId)
    }
  }
}

const errText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** AI 订阅下层事件（在流程引擎之后订阅）；出错只记日志，不影响消息入库和发送 */
export function subscribeAi(events: EventBus, service: AiService): () => void {
  const offs = [
    events.on('message.stored', ({ msg, capturedBy }) => {
      try {
        service.onIncoming(msg, capturedBy)
      } catch (error) {
        console.warn('[ai] 处理新消息出错：', errText(error))
      }
    }),
    events.on('message.edited', ({ msg, capturedBy }) => {
      try {
        service.onEdited(msg, capturedBy)
      } catch (error) {
        console.warn('[ai] 处理编辑消息出错：', errText(error))
      }
    }),
    events.on('media.ready', ({ msg }) => {
      service.onMediaReady(msg).catch((error: unknown) => console.warn('[ai] 看图出错：', errText(error)))
    }),
    events.on('outbox.sent', ({ task }) => {
      try {
        service.onSent(task)
      } catch (error) {
        console.warn('[ai] 应用草稿建议出错：', errText(error))
      }
    })
  ]
  return () => offs.forEach((off) => off())
}
