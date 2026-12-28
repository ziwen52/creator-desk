/**
 * AI 服务：把四种触发排成每位达人一份「待调用」，到点调用一次。
 * - 新消息：等对方停下 mergeWaitSec 秒（期间再来消息重新计时）再调用；调用期间来新消息 → 结果作废、重新调用；
 * - 同一时刻同一达人只发一条：回复和阶段通知同时出现时合并成一次调用；
 * - 影子档：跟进 / 阶段通知照 M3 的方式走，AI 只写记录；
 * - 我手动发消息（人工参与）：只作废针对我发送之前的草稿和在途调用；对方之后的新消息照常生成草稿（0.7.2）；暂停 AI：完全不调用；
 * - 每次状态变化（来了新动作、开始生成、生成完、作废）都调用 onState，界面靠它更新，不用定时刷新；
 * - 发件箱发出前再查一次（总开关、暂停、人工参与），我确认过的草稿除外；发出后应用草稿里勾选的建议。
 * - 看图：图片下载完识别一次（vision.ts）；新消息里有还没识别完的图片时，回复最多等 VISION_WAIT_MS，超时按「暂时看不到」继续。
 * 流程（flow）通过 AiHooks 调进来；flow 不依赖 ai。
 */
import { getCreator, getCreatorByPhone, type Creator } from '../creators'
import { creatorKey, type AiHooks, type ScheduledStep, type StageNotice } from '../flow'
import { stageIs } from '../stages'
import { expireDrafts, onTaskSent, reclaimNotices, settleQueued, voidDrafts } from './drafts'
import { executeJob, isEngaged, skipReason, type Current, type JobInput, type RunEnd } from './runner'
import { getAiSettings, stageAllowed, tierFor } from './settings'
import { refAfter, replyRef } from './triggers'
import { settleAiSuggestions } from './stale'
import { moveRuns, getRun, pruneRuns, refUsed, releaseRefs, runForRef } from './store'
import { imagesAwaitingVision, listMessages, pruneMedia } from '../messages'
import { unansweredIncoming } from './bar'
import { createVisionService, VISION_WAIT_MS } from './vision'
import { instruct, regenerate } from './instruct'
import type { InstructResult } from './model'
import type { AiService, AiServiceOptions } from './service-types'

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

export type { AiService, AiServiceOptions }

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

  /** 正在「让 AI 写」或「重新生成」的达人（不经过 jobs，也要显示「正在生成」） */
  const writing = new Map<number, number>()
  const state = (creatorId: number): void => o.onState?.(creatorId)
  const whileWriting = async <T>(creatorId: number, run: () => Promise<T>): Promise<T> => {
    writing.set(creatorId, (writing.get(creatorId) ?? 0) + 1)
    state(creatorId)
    try {
      return await run()
    } finally {
      const n = (writing.get(creatorId) ?? 1) - 1
      if (n > 0) writing.set(creatorId, n)
      else writing.delete(creatorId)
      state(creatorId)
    }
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
    void executeJob({ ctx, router: o.router, nonce }, job, () => ({ ok: true }))
      .catch((e: unknown) => console.warn('[ai] 影子调用出错：', e instanceof Error ? e.message : String(e)))
      .finally(() => state(c.id))
  }

  const hooks: AiHooks = {
    onMerge(fromId, toId) {
      moveRuns(db, fromId, toId)
    },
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
    onManualSend(creatorId, sent) {
      // 我手动回复了：针对这之前的草稿作废（建议一起作废），在途的调用结果不用、也不重来。
      // 判断人工参与要等 20 秒，这期间对方可能又来了消息：针对这些新消息的草稿、等待和在途的调用都留着
      const voided = voidDrafts(ctx, creatorId, '我手动回复了，草稿作废', sent)
      const j = jobs.get(creatorId)
      const fresh = j ? j.replyRefs.filter((r) => refAfter(db, r, sent)) : []
      if (j && fresh.length) {
        if (!j.running) j.replyRefs = fresh
      } else if (j?.running) {
        j.cancel = '我手动回复了'
        j.version++
      } else if (j) jobs.delete(creatorId)
      if (voided.length) ctx.onChange?.()
      state(creatorId)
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
    j.maxDraft = false
    j.dueAt = clock.now() + getAiSettings(db).mergeWaitSec * 1000
    state(c.id)
  }

  /** AI 总开关关着：不生成，但上一轮的草稿已经过时，照样作废 */
  const voidStale = (c: Creator, why: string): void => {
    if (voidDrafts(ctx, c.id, why).length) ctx.onChange?.()
    state(c.id)
  }

  return {
    hooks,
    onIncoming(msg, capturedBy) {
      if (msg.direction !== 'in' || capturedBy === 'send') return
      if (capturedBy === 'catchup' && clock.now() - msg.at > CATCHUP_REPLY_WINDOW_MS) return
      const key = creatorKey(msg)
      const c = key === null ? null : getCreatorByPhone(db, key)
      if (!c) return
      if (!enabled()) return voidStale(c, '对方发来新消息，草稿作废')
      queueReply(c, `msg:${msg.id}`, msg.at, '对方发来新消息，草稿作废并重新生成')
    },
    onEdited(m, capturedBy) {
      if (m.direction !== 'in' || capturedBy === 'send') return
      if (capturedBy === 'catchup' && clock.now() - (m.editedAt ?? m.sentAt) > CATCHUP_REPLY_WINDOW_MS) return
      const key = creatorKey(m)
      const c = key === null ? null : getCreatorByPhone(db, key)
      if (!c) return
      if (!enabled()) return voidStale(c, '对方编辑了消息，草稿作废')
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
          const input: JobInput = { creatorId: j.creatorId, replyRefs: [...j.replyRefs], replyAt: j.replyAt, followup: j.followup, notices: [...j.notices], maxDraft: j.maxDraft }
          state(j.creatorId)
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
            state(j.creatorId)
          }
        })
      )
    },
    pending(creatorId) {
      if (writing.has(creatorId)) return { dueAt: clock.now(), running: true }
      const j = jobs.get(creatorId)
      return j && !j.cancel ? { dueAt: j.dueAt, running: j.running } : null
    },
    refresh(creatorId) {
      if (!enabled()) throw new Error('AI 总开关关着')
      const c = getCreator(db, creatorId)
      if (!c) throw new Error('达人不存在')
      const skip = skipReason(getAiSettings(db), c, 'reply', clock.now())
      if (skip) throw new Error(`现在不能生成：${skip}`)
      if (jobs.get(c.id)?.running && !jobs.get(c.id)?.cancel) throw new Error('正在生成，请稍等')
      const messages = listMessages(db, c.phone, 50)
      if (messages.length === 0) throw new Error('还没有聊天记录，可以用「让 AI 写」')
      const fresh = unansweredIncoming(messages)
      const now = clock.now()
      const refs = fresh.length ? fresh.map(replyRef) : [`gen:${now}`]
      // 处理过的消息：放回触发编号，重新处理一次
      releaseRefs(db, refs)
      const waiting = jobs.get(c.id)
      if (waiting && !waiting.cancel) waiting.replyRefs = []
      for (const [i, ref] of refs.entries()) queueReply(c, ref, fresh[i] ? (fresh[i].editedAt ?? fresh[i].sentAt) : now, '我点了重新生成，草稿作废')
      const j = jobFor(c.id)
      j.maxDraft = true
      j.dueAt = now
      ctx.onChange?.()
      state(c.id)
    },
    forget(creatorId) {
      jobs.delete(creatorId)
    },
    onSent(task) {
      onTaskSent(ctx, task)
    },
    onCreatorChanged(creatorId) {
      if (settleAiSuggestions(ctx, creatorId) > 0) state(creatorId)
    },
    checkBeforeSend(task) {
      if (task.source !== 'AI' || task.meta?.approved === true) return null
      if (!getAiSettings(db).enabled) return 'AI 总开关已关闭，在途的 AI 任务取消'
      const c = task.creatorId === null ? null : getCreator(db, task.creatorId)
      if (c?.aiPaused) return 'AI 已暂停，在途的 AI 任务取消'
      if (c && stageIs(c.stage, 'aiDraftOnly')) return `「${c.stage}」只写草稿，在途的 AI 任务取消`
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
      return whileWriting(input.creatorId, () => instruct({ ctx, router: o.router, nonce }, input))
    },
    regenerate(runId) {
      const run = getRun(db, runId)
      const again = (): Promise<InstructResult> => regenerate({ ctx, router: o.router, nonce }, runId)
      return run ? whileWriting(run.creatorId, again) : again()
    }
  }
}
